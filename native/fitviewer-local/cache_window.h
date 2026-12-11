/* FitViewer private sequential-playback cache. MGYI offsets remain absolute.
 * Only decoder-confirmed, block-aligned prefixes may become sparse holes. */
#ifndef FITVIEWER_CACHE_WINDOW_H
#define FITVIEWER_CACHE_WINDOW_H
#include <time.h>
#include <signal.h>
#include <linux/falloc.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <sys/syscall.h>
#include <fcntl.h>
#include <stdint.h>
#include <unistd.h>
#include <errno.h>
#ifndef FV_WINDOW_BYTES
#define FV_WINDOW_BYTES (UINT64_C(256) * 1024 * 1024)
#endif
#define FV_TRANSFER_BYTES (UINT64_C(2) * 1024 * 1024 * 1024)
struct cache_window {
    uint64_t released, feedback_offset, feedback_stamp, presented_ms;
    int have_playhead;
    int64_t began;
    int unsupported, have_feedback;
};
static int64_t window_now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (int64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}
static uint64_t window_le64(const unsigned char *p) {
    uint64_t n = 0;
    for (int i = 7; i >= 0; --i) n = (n << 8) | p[i];
    return n;
}
/* 0 room available; -1 invalid feedback, unavailable reclamation or stalled
 * consumer; -2 cancellation/session expiry. No unconsumed data is removed. */
static int window_room(struct cache_window *w, int video, uint64_t written,
                       uint32_t incoming, volatile sig_atomic_t *cancel) {
    if (!w->began) w->began = window_now();
    for (;;) {
        int64_t now = window_now();
        if (*cancel || now - w->began >= 610000) return -2;
        unsigned char b[24];
        struct stat st;
        int fd = open("consumer.bin", O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        int fresh = 0;
        uint64_t offset = 0;
        if (fd >= 0) {
            int locked = flock(fd, LOCK_SH | LOCK_NB);
            int lock_error = errno;
            if (!locked && !fstat(fd, &st) && S_ISREG(st.st_mode) && st.st_uid == getuid() &&
                st.st_nlink == 1 && (st.st_size == 16 || st.st_size == 24) && read(fd, b, st.st_size) == st.st_size) {
                offset = window_le64(b);
                uint64_t stamp = window_le64(b + 8);
                fresh = stamp <= (uint64_t)now && (uint64_t)now - stamp <= 5000;
                if (offset > written || offset < w->released) { close(fd); return -1; }
                if (st.st_size == 24) {
                    uint64_t presented = window_le64(b + 16);
                    if (presented > 610000 || (w->have_playhead && presented < w->presented_ms)) { close(fd); return -1; }
                    w->presented_ms = presented; w->have_playhead = 1;
                }
                w->feedback_offset = offset; w->feedback_stamp = stamp; w->have_feedback = 1;
            } else if (locked && (lock_error == EWOULDBLOCK || lock_error == EAGAIN) && w->have_feedback) {
                /* A writer's brief lock does not invalidate the last complete
                 * feedback. Its original five-second deadline still applies. */
                offset = w->feedback_offset;
                fresh = w->feedback_stamp <= (uint64_t)now && (uint64_t)now - w->feedback_stamp <= 5000;
            }
            close(fd);
        }
        /* 1 MiB aligned reclamation bounds filesystem metadata and never
         * touches the retained keyframe (round down, not up). */
        uint64_t release = offset & ~UINT64_C(1048575);
        if (fresh && release > w->released && !w->unsupported) {
            if (syscall(SYS_fallocate, video, FALLOC_FL_KEEP_SIZE | FALLOC_FL_PUNCH_HOLE,
                        (off_t)w->released, (off_t)(release - w->released))) {
                if (errno == ENOSYS || errno == EOPNOTSUPP || errno == EINVAL) w->unsupported = 1;
                else return -1;
            } else w->released = release;
        }
        if (written - w->released + incoming <= FV_WINDOW_BYTES) return 0;
        if (!fresh || w->unsupported) return -1;
        struct timespec delay = {0, 20000000};
        nanosleep(&delay, NULL);
    }
}
/* Two-second read-ahead follows presented frames, including pause/startup. */
static int window_pace(struct cache_window *w, int video, uint64_t written,
                       uint32_t pts, volatile sig_atomic_t *cancel) {
    for (;;) {
        int status = window_room(w, video, written, 0, cancel);
        if (status) return status;
        if (!w->have_playhead || pts <= w->presented_ms + 2000) return 0;
        struct timespec delay = {0, 20000000};
        nanosleep(&delay, NULL);
    }
}
#endif
