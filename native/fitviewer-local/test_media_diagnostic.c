#define main media_program_main
#include "media.c"
#undef main
#include <assert.h>
#include <stdlib.h>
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
