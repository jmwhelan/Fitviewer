#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#include "../ytdec/src/fitviewer_limits.h"
#include <libavcodec/bsf.h>
#include <libavformat/avformat.h>
/* Private API, pinned to FFmpeg 7.1.5 by the reproducible build. */
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-parameter"
#include <libavformat/rtsp.h>
#pragma GCC diagnostic pop
#include <libavutil/intreadwrite.h>
#include <libavutil/time.h>

#include "cache_window.h"
#define MAX_BYTES FV_TRANSFER_BYTES
#define MAX_FRAME (4 * 1024 * 1024)
#define MAX_FRAMES 36000
#define MAX_PTS 610000
/* Fixed diagnostic exit codes, preserved by the existing public schema. */
enum { GUARD_STAMP_RANGE=40, GUARD_DURATION, GUARD_BACKWARDS, GUARD_EMPTY,
       GUARD_PACKET, GUARD_FRAMES, GUARD_OUTPUT, GUARD_INPUT,
       GUARD_DISK_FULL, GUARD_DISK_QUOTA, GUARD_WRITE, GUARD_CACHE };

/* The linked RTSP client can follow server redirects and track URLs. Enforce
 * the camera address at the actual connect, including those requests. */
static int network_allowed;
static struct in_addr camera_address;
static uint64_t input_bytes;
static int diagnostic_fd = -1;
static volatile sig_atomic_t stopping;

static void stop(int signo)
{
    (void)signo;
    stopping = 1;
}

int connect(int fd, const struct sockaddr *addr, socklen_t len)
{
    if (!network_allowed || len < sizeof(struct sockaddr_in) ||
        addr->sa_family != AF_INET ||
        ((const struct sockaddr_in *)addr)->sin_addr.s_addr != camera_address.s_addr) {
        errno = EACCES;
        return -1;
    }
    return syscall(SYS_connect, fd, addr, len);
}

struct output {
    int video, index, paced;
    struct cache_window window;
    uint32_t count;
    uint64_t offset;
    int64_t base;
    int have_base;
    AVRational time_base;
    AVRational frame_rate;
};

static int write_all(int fd, const uint8_t *data, size_t length)
{
    while (length) {
        ssize_t n = write(fd, data, length);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return -1;
        data += n;
        length -= n;
    }
    return 0;
}

/* Retry only storage-pressure writes, retaining the exact unwritten suffix.
 * Reclamation uses published decoder feedback, never a speculative read head.
 * A quota smaller than retained decoder data still fails within five seconds. */
#ifndef FV_OUTPUT_WRITE
#define FV_OUTPUT_WRITE write
#endif
static int write_output(struct output *out, int fd, const uint8_t *data, size_t length)
{
    int64_t until = 0;
    while (length) {
        ssize_t n = FV_OUTPUT_WRITE(fd, data, length);
        if (n < 0 && errno == EINTR) continue;
        if (n > 0) { data += n; length -= n; continue; }
        int error = n == 0 ? EIO : errno;
        if (error != EDQUOT && error != ENOSPC) { errno = error; return -1; }
        if (!until) until = window_now() + 5000;
        uint64_t released = out->window.released;
        do {
            if (stopping || window_now() >= until ||
                window_room(&out->window, out->video, out->offset, 0, &stopping)) {
                errno = error;
                return -1;
            }
            if (out->window.released > released) break;
            av_usleep(20000);
        } while (1);
    }
    return 0;
}

static int64_t startup_began;
static void startup(const char *phase)
{
    fprintf(stderr, "{\"event\":\"media_startup\",\"phase\":\"%s\",\"elapsedMs\":%lld}\n",
            phase, (long long)((av_gettime_relative() - startup_began) / 1000));
}

static int append(struct output *out, const AVPacket *packet)
{
    int key = !!(packet->flags & AV_PKT_FLAG_KEY);
    if (!out->count && !key) return 0;
    int64_t stamp = packet->pts == AV_NOPTS_VALUE ? packet->dts : packet->pts;
    int64_t elapsed = av_rescale_q(out->count, av_inv_q(out->frame_rate), (AVRational){1, 1000});
    if (stamp != AV_NOPTS_VALUE) {
        int64_t at = av_rescale_q(stamp, out->time_base, (AVRational){1, 1000});
        if (at < -INT64_C(10000000000000) || at > INT64_C(10000000000000)) return GUARD_STAMP_RANGE;
        if (!out->have_base) {
            out->base = at - elapsed;
            out->have_base = 1;
        }
        elapsed = at - out->base;
    }
    if (elapsed > MAX_PTS) return GUARD_DURATION;
    if (elapsed < -1000) return GUARD_BACKWARDS;
    if (packet->size <= 0) return GUARD_EMPTY;
    if (packet->size > MAX_FRAME) return GUARD_PACKET;
    if (out->count >= MAX_FRAMES) return GUARD_FRAMES;
    if (out->offset + packet->size > MAX_BYTES) return GUARD_OUTPUT;
    if ((out->paced && window_pace(&out->window, out->video, out->offset, elapsed > 0 ? (uint32_t)elapsed : 0, &stopping)) ||
        window_room(&out->window, out->video, out->offset, packet->size, &stopping)) return -2;
    uint8_t record[17] = {0}, count[4];
    AV_WL32(record, elapsed > 0 ? elapsed : 0);
    AV_WL64(record + 4, out->offset);
    AV_WL32(record + 12, packet->size);
    record[16] = key;
    AV_WL32(count, out->count + 1);
    if (write_output(out, out->video, packet->data, packet->size) ||
        write_output(out, out->index, record, sizeof(record)) ||
        pwrite(out->index, count, sizeof(count), 16) != sizeof(count))
        return -3;
    out->offset += packet->size;
    out->count++;
    return 0;
}

static int input_guard(int64_t bytes)
{
    return bytes > (int64_t)MAX_BYTES ? GUARD_INPUT : 0;
}

static int append_failure(int code, int error)
{
    return code > 0 ? code : code == -2 ? GUARD_CACHE :
        error == ENOSPC ? GUARD_DISK_FULL : error == EDQUOT ? GUARD_DISK_QUOTA : GUARD_WRITE;
}

static int expired(void *opaque)
{
    return stopping || av_gettime_relative() >= *(int64_t *)opaque;
}

/* Fixed-schema diagnostics only: never FFmpeg text, URLs or clip names. */
static struct output *diagnostic_output;
static void media_diagnostic(const char *detail, const AVCodecParameters *codec)
{
    const char *name = !codec ? "unknown" : codec->codec_id == AV_CODEC_ID_H264 ? "h264" :
        codec->codec_id == AV_CODEC_ID_HEVC ? "hevc" : "other";
    struct stat video_info;
    uint64_t resident = diagnostic_output && diagnostic_output->video >= 0 &&
        !fstat(diagnostic_output->video, &video_info) ? (uint64_t)video_info.st_blocks * 512 : 0;
    char json[384];
    int length = snprintf(json, sizeof(json),
        "{\"stage\":\"prepare\",\"detail\":\"%s\",\"codec\":\"%s\",\"width\":%d,\"height\":%d,\"bytes\":%llu,\"bufferedBytes\":%llu,\"releasedBytes\":%llu}\n",
        detail, name, codec ? codec->width : 0, codec ? codec->height : 0, (unsigned long long)input_bytes,
        (unsigned long long)resident,
        (unsigned long long)(diagnostic_output ? diagnostic_output->window.released : 0));
    if (length <= 0 || (size_t)length >= sizeof(json)) return;
    /* Reserve this block before media writes: an ENOSPC/EDQUOT failure
     * must not erase its own explanation by needing another allocation. */
    int fd = diagnostic_fd;
    if (fd < 0) return;
    int ok = pwrite(fd, json, (size_t)length, 0) == length && ftruncate(fd, length) == 0;
    if (ok) (void)rename("media-diagnostic.json.part", "media-diagnostic.json");
}

int main(int argc, char **argv)
{
    if ((argc != 4 && argc != 5) || (strcmp(argv[1], "recording") && strcmp(argv[1], "live"))) return 2;
    startup_began = av_gettime_relative();
    int live = !strcmp(argv[1], "live");
    int remote = argc == 5;
    if ((live && !remote) || (remote && inet_pton(AF_INET, argv[4], &camera_address) != 1)) return 2;
    if (chdir(argv[3])) return 2;
    diagnostic_fd = open("media-diagnostic.json.part", O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
    if (diagnostic_fd >= 0) {
        uint8_t reserve[4096] = {0};
        if (write_all(diagnostic_fd, reserve, sizeof(reserve))) {
            close(diagnostic_fd); diagnostic_fd = -1;
            (void)unlink("media-diagnostic.json.part");
        }
    }
    signal(SIGTERM, stop);
    network_allowed = remote;
    struct stat source_info;
    if (!live && stat(argv[2], &source_info) == 0 && source_info.st_size > 0) input_bytes = (uint64_t)source_info.st_size;
    av_log_set_level(AV_LOG_QUIET);
    av_max_alloc(32 * 1024 * 1024);
    int result = 2, stream;
    const char *failure = "initialization";
    AVCodecParameters *codec = NULL;
    const int64_t read_wait = remote && !live ? 10000000 : 5000000;
    int64_t deadline = av_gettime_relative() + (remote && !live ? 30000000 : 12000000);
    AVFormatContext *input = avformat_alloc_context();
    AVBSFContext *filter = NULL;
    AVPacket *packet = av_packet_alloc();
    AVDictionary *options = NULL;
    struct output out = {.video = -1, .index = -1, .paced = !live};
    diagnostic_output = &out;
    const AVBitStreamFilter *annexb = av_bsf_get_by_name("h264_mp4toannexb");
    if (!input || !packet || !annexb) goto done;
    input->max_streams = 8;
    input->probesize = 1024 * 1024;
    input->max_analyze_duration = 3000000;
    input->interrupt_callback = (AVIOInterruptCB){expired, &deadline};
    av_dict_set(&options, "protocol_whitelist", live ? "tcp,rtp" : remote ? "http,tcp" : "file", 0);
    av_dict_set(&options, "format_whitelist", live ? "rtsp" : "mov,mpegts", 0);
    if (live) av_dict_set(&options, "rtsp_transport", "tcp", 0);
    if (remote && !live) {
        av_dict_set(&options, "rw_timeout", "10000000", 0);
        av_dict_set(&options, "multiple_requests", "0", 0);
        av_dict_set(&options, "short_seek_size", "1048576", 0);
    }
    failure = "container_open";
    if (avformat_open_input(&input, argv[2], live ? av_find_input_format("rtsp") : NULL, &options) < 0) goto done;
    startup("container_opened");
    if (live) {
        /* Some cameras omit Session timeout. FFmpeg then defaults to 60 s
         * and sends its first keepalive after 30 s. Preserve a shorter
         * advertised timeout; otherwise keep this read-only session alive
         * at least every five seconds, using FFmpeg's negotiated method. */
        RTSPState *rt = input->priv_data;
        if (rt->timeout > 10) rt->timeout = 10;
    }
    stream = av_find_best_stream(input, AVMEDIA_TYPE_VIDEO, -1, -1, NULL, 0);
    if (stream >= 0 && input->streams[stream]->codecpar->codec_id != AV_CODEC_ID_NONE &&
        input->streams[stream]->codecpar->codec_id != AV_CODEC_ID_H264) {
        codec = input->streams[stream]->codecpar;
        failure = "unsupported_video"; result = 3; goto done;
    }
    failure = "stream_info";
    if (avformat_find_stream_info(input, NULL) < 0) goto done;
    startup("stream_probed");
    failure = "no_video";
    if ((stream = av_find_best_stream(input, AVMEDIA_TYPE_VIDEO, -1, -1, NULL, 0)) < 0) goto done;
    AVStream *track = input->streams[stream];
    codec = track->codecpar;
    if (codec->codec_id != AV_CODEC_ID_H264 || !fitviewer_source_size(codec->width, codec->height) ||
        (codec->format != AV_PIX_FMT_NONE && codec->format != AV_PIX_FMT_YUV420P && codec->format != AV_PIX_FMT_YUVJ420P)) {
        failure = "unsupported_video";
        result = 3;
        goto done;
    }
    out.time_base = track->time_base;
    AVRational rate = av_guess_frame_rate(input, track, NULL);
    if (rate.num <= 0 || rate.den <= 0) rate = (AVRational){30, 1};
    av_reduce(&rate.num, &rate.den, rate.num, rate.den, 65535);
    if (av_q2d(rate) > 60.0 || av_q2d(rate) < 1.0) {
        failure = "unsupported_video";
        result = 3;
        goto done;
    }
    out.frame_rate = rate;
    failure = "bitstream_filter";
    if (av_bsf_alloc(annexb, &filter) < 0 || avcodec_parameters_copy(filter->par_in, codec) < 0)
        goto done;
    filter->time_base_in = track->time_base;
    if (av_bsf_init(filter) < 0) goto done;
    uint8_t header[32] = {'M', 'G', 'Y', 'I', 1};
    AV_WL16(header + 6, codec->width);
    AV_WL16(header + 8, codec->height);
    AV_WL16(header + 10, rate.num);
    AV_WL16(header + 12, rate.den);
    out.video = open("video.h264.part", O_CREAT | O_EXCL | O_WRONLY, 0600);
    out.index = open("index.bin", O_CREAT | O_EXCL | O_WRONLY, 0600);
    failure = "local_io";
    if (out.video < 0 || out.index < 0 || write_all(out.index, header, sizeof(header))) goto done;
    int64_t began = av_gettime_relative();
    int status = AVERROR(EINVAL);
    failure = "packet_read";
    while (!stopping && (status = av_read_frame(input, packet)) >= 0) {
        if (remote && input->pb && input_guard(input->pb->bytes_read)) {
            failure = "invalid_length"; result = GUARD_INPUT; goto done;
        }
        if (packet->stream_index == stream) {
            deadline = av_gettime_relative() + read_wait;
            if (av_bsf_send_packet(filter, packet) < 0) goto done;
            while ((status = av_bsf_receive_packet(filter, packet)) >= 0) {
                int appended = append(&out, packet);
                if (appended) {
                    result = append_failure(appended, errno);
                    failure = result <= GUARD_DISK_QUOTA ? "size_or_space" : "local_io";
                    goto done;
                }
                if (out.count == 1) startup("first_packet");
                if (out.count == 12) startup("buffer_ready");
                av_packet_unref(packet);
                /* Keep SD-card reads close to playback instead of downloading
                 * the entire clip before rendering. The decoder tails .part. */
                if (remote && !live) {
                    int64_t due = began + av_rescale_q(out.count, av_inv_q(out.frame_rate), (AVRational){1, 1000000}) - 2000000;
                    while (!stopping && av_gettime_relative() < due) av_usleep(10000);
                    deadline = av_gettime_relative() + read_wait;
                }
            }
            if (status != AVERROR(EAGAIN)) goto done;
        }
        av_packet_unref(packet);
    }
    if (!stopping && !live && status == AVERROR_EOF && out.count && rename("video.h264.part", "video.h264") == 0)
        result = 0;

done:
    if (result) media_diagnostic(failure, codec);
    if (diagnostic_fd >= 0) close(diagnostic_fd);
    if (!result) (void)unlink("media-diagnostic.json.part");
    if (out.video >= 0) close(out.video);
    if (out.index >= 0) close(out.index);
    av_packet_free(&packet);
    av_bsf_free(&filter);
    av_dict_free(&options);
    avformat_close_input(&input);
    return result;
}
