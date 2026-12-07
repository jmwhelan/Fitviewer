#define main media_program_main
#include "media.c"
#undef main
#include <assert.h>
#include <stdlib.h>
int main(void) {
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
