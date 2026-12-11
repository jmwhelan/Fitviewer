#define _GNU_SOURCE
#include <unistd.h>
static ssize_t pressure_write(int fd, const void *data, size_t length);
#define FV_OUTPUT_WRITE pressure_write
#define main media_program_main
#include "media.c"
#undef main
#include <assert.h>
#include <stdlib.h>
#include <sys/wait.h>
static int injected_error, short_write, pressure_calls;
struct output *pressure_output;
static ssize_t pressure_write(int fd, const void *data, size_t length) {
    pressure_calls++;
    if (short_write) { short_write=0; return write(fd,data,length>7?7:length); }
    if (injected_error && (!pressure_output || !pressure_output->window.released)) { errno=injected_error; return -1; }
    return write(fd,data,length);
}
static void cancel_pressure(int sig) { (void)sig; stopping=1; }
static void feedback(uint64_t offset) {
    uint8_t b[16]; AV_WL64(b,offset); AV_WL64(b+8,window_now());
    int fd=open("consumer.part",O_CREAT|O_TRUNC|O_WRONLY,0600);
    assert(fd>=0 && write(fd,b,16)==16); close(fd);
    assert(!rename("consumer.part","consumer.bin"));
}
static void test_pressure(void) {
    char dir[]="/tmp/fitviewer-pressure-XXXXXX";
    assert(mkdtemp(dir) && !chdir(dir));
    int fd=open("video",O_CREAT|O_RDWR,0600); assert(fd>=0);
    uint8_t block[4096]; memset(block,0x5a,sizeof(block));
    for(int i=0;i<512;i++) assert(write(fd,block,sizeof(block))==sizeof(block));
    struct output out={.video=fd,.offset=2*1024*1024};
    feedback(0);
    /* A short write precedes quota exhaustion. Only its remaining suffix may
     * be retried after delayed, authenticated consumer feedback. */
    short_write=1; injected_error=EDQUOT; pressure_calls=0;
    pid_t child=fork(); assert(child>=0);
    if(!child) { usleep(150000); feedback(1024*1024); _exit(0); }
    /* The injection stops refusing writes once real hole punching succeeds. */
    int64_t began=window_now();
    pressure_output=&out;
    const uint8_t payload[]="partial write stays exact";
    assert(!write_output(&out,fd,payload,sizeof(payload)));
    assert(window_now()-began>=100 && pressure_calls==3);
    int status; assert(waitpid(child,&status,0)==child && WIFEXITED(status) && !WEXITSTATUS(status));
    uint8_t actual[sizeof(payload)];
    assert(pread(fd,actual,sizeof(actual),out.offset)==sizeof(actual));
    assert(!memcmp(payload,actual,sizeof(payload)));
    uint8_t byte=0; assert(pread(fd,&byte,1,0)==1 && byte==0);
    assert(pread(fd,&byte,1,1024*1024)==1 && byte==0x5a);
    pressure_output=NULL; injected_error=EIO; pressure_calls=0;
    assert(write_output(&out,fd,payload,sizeof(payload))==-1 && errno==EIO && pressure_calls==1);
    /* No reclaimable data: preserve ENOSPC after the bounded wait. */
    injected_error=ENOSPC; feedback(out.window.released); began=window_now();
    assert(write_output(&out,fd,payload,sizeof(payload))==-1 && errno==ENOSPC);
    assert(window_now()-began>=4900 && window_now()-began<6500);
    injected_error=EDQUOT; signal(SIGALRM,cancel_pressure); ualarm(150000,0); began=window_now();
    assert(write_output(&out,fd,payload,sizeof(payload))==-1 && errno==EDQUOT);
    assert(window_now()-began<1000); stopping=0; injected_error=0;
    close(fd); unlink("video"); unlink("consumer.bin");
    assert(!chdir("/") && !rmdir(dir));
    puts("Injected EDQUOT after partial write: delayed real reclamation preserves suffix and retained bytes; EIO, bounded ENOSPC and cancellation passed");
}
static void test_guards(void) {
    uint8_t byte=0;
    AVPacket p={0}; p.flags=AV_PKT_FLAG_KEY; p.data=&byte; p.size=1; p.pts=0;
    struct output out={.video=-1,.index=-1,.have_base=1,.time_base={1,1000},.frame_rate={60,1}};
    p.pts=INT64_C(10000000000001); assert(append(&out,&p)==40);
    p.pts=610001; assert(append(&out,&p)==41);
    p.pts=-1001; assert(append(&out,&p)==42);
    p.pts=0; p.size=0; assert(append(&out,&p)==43);
    p.size=MAX_FRAME+1; assert(append(&out,&p)==44);
    p.size=1; out.count=MAX_FRAMES; assert(append(&out,&p)==45);
    out.count=0; out.offset=MAX_BYTES; assert(append(&out,&p)==46);
    assert(!input_guard(MAX_BYTES));
    assert(input_guard(MAX_BYTES+1)==47);
    assert(append_failure(-3,ENOSPC)==48);
    assert(append_failure(-3,EDQUOT)==49);
    assert(append_failure(-3,EIO)==50);
    assert(append_failure(-2,ENOSPC)==51);
    for(int i=40;i<=46;i++) assert(append_failure(i,EIO)==i);
    puts("Distinct timestamp, duration, backwards, packet, frame, output, disk/quota/I/O and cache guard codes passed");
}
int main(void) {
    test_guards();
    test_pressure();
    char dir[]="/tmp/fitviewer-diag-XXXXXX";
    assert(mkdtemp(dir) && !chdir(dir));
    int previous=open("media-diagnostic.json",O_CREAT|O_WRONLY,0600);
    assert(previous>=0 && write(previous,"{\"detail\":\"started\"}",20)==20); close(previous);
    diagnostic_fd=open("media-diagnostic.json.part",O_CREAT|O_EXCL|O_WRONLY,0600);
    unsigned char block[4096]={0};
    assert(diagnostic_fd>=0 && write(diagnostic_fd,block,sizeof(block))==sizeof(block));
    int filler=open("filler",O_CREAT|O_WRONLY,0600); assert(filler>=0);
    while(write(filler,block,sizeof(block))==sizeof(block)) {}
    assert(errno==ENOSPC);
    int late=open("late-error-file",O_CREAT|O_WRONLY,0600); assert(late>=0);
    assert(write(late,block,1)==-1 && errno==ENOSPC); close(late);
    media_diagnostic("local_io",NULL);
    close(diagnostic_fd); close(filler);
    int readback=open("media-diagnostic.json",O_RDONLY); assert(readback>=0);
    char json[256]={0}; assert(read(readback,json,sizeof(json)-1)>0);close(readback);
    assert(strstr(json,"local_io") && !strstr(json,"started"));
    assert(!unlink("filler") && !unlink("late-error-file") && !unlink("media-diagnostic.json"));
    assert(!chdir("/") && !rmdir(dir));
    puts("Full Linux tmpfs: a late diagnostic write fails ENOSPC; reserved diagnostic preserves local_io instead of stale started");
}
