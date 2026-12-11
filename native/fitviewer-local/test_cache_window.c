#define _GNU_SOURCE
#include <assert.h>
#include <signal.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include "cache_window.h"
static volatile sig_atomic_t cancelled;
static void cancel(int sig) { (void)sig; cancelled = 1; }
static void feedback(uint64_t offset, int64_t stamp) {
    unsigned char b[16];
    for (int i=0;i<8;i++) { b[i]=offset>>(8*i); b[i+8]=(uint64_t)stamp>>(8*i); }
    int f=open("consumer.part", O_WRONLY|O_CREAT|O_TRUNC,0600);
    assert(f>=0 && write(f,b,16)==16); close(f);
    assert(!rename("consumer.part","consumer.bin"));
}
int main(void) {
    char d[]="/tmp/fitviewer-window-XXXXXX";
    assert(mkdtemp(d) && !chdir(d));
    int f=open("video",O_CREAT|O_RDWR,0600); assert(f>=0);
    const uint32_t chunk=1024*1024;
    unsigned char *b=malloc(chunk); assert(b); memset(b,0x5a,chunk);
    struct cache_window w={0};
    uint64_t written=0;
    for(int i=0;i<384;i++) {
        uint64_t consumed=written>8*chunk ? written-8*chunk : 0;
        feedback(consumed,window_now());
        assert(!window_room(&w,f,written,chunk,&cancelled));
        assert(write(f,b,chunk)==chunk); written+=chunk;
        struct stat st; assert(!fstat(f,&st));
        assert((uint64_t)st.st_blocks*512<=9*chunk);
        unsigned char byte=0;
        assert(pread(f,&byte,1,written-1)==1 && byte==0x5a);
        if(w.released) { assert(pread(f,&byte,1,0)==1 && byte==0); }
        assert(pread(f,&byte,1,consumed)==1 && byte==0x5a);
    }
    assert(written>FV_WINDOW_BYTES && w.released>0);
    /* Fresh consumer advancement releases backpressure without data loss. */
    feedback(w.released,window_now());
    pid_t child=fork(); assert(child>=0);
    if (!child) { usleep(250000); feedback(w.released+2*chunk,window_now()); _exit(0); }
    int64_t resumed=window_now();
    assert(!window_room(&w,f,w.released+FV_WINDOW_BYTES,chunk,&cancelled));
    assert(window_now()-resumed>=200);
    int status; assert(waitpid(child,&status,0)==child && WIFEXITED(status) && WEXITSTATUS(status)==0);
    /* Unsupported reclamation retains the bounded accumulation fallback. */
    struct cache_window unsupported={0}; unsupported.unsupported=1;
    feedback(0,window_now());
    assert(!window_room(&unsupported,f,chunk,chunk,&cancelled));
    assert(window_room(&unsupported,f,FV_WINDOW_BYTES,chunk,&cancelled)==-1);
    /* Reject feedback beyond the published stream, stale feedback at capacity,
     * and symlinks. None can punch unconsumed bytes. */
    feedback(written+1,window_now());
    assert(window_room(&w,f,written,chunk,&cancelled)==-1);
    feedback(w.released,window_now()-6000);
    assert(window_room(&w,f,w.released+FV_WINDOW_BYTES,chunk,&cancelled)==-1);
    assert(!unlink("consumer.bin") && !symlink("video","consumer.bin"));
    assert(window_room(&w,f,w.released+FV_WINDOW_BYTES,chunk,&cancelled)==-1);
    assert(!unlink("consumer.bin"));
    feedback(w.released,window_now());
    /* A paused consumer retains fresh feedback but frees nothing: producer
     * blocks without dropping data, then responds promptly to cancellation. */
    signal(SIGALRM,cancel); alarm(1);
    int64_t began=window_now();
    assert(window_room(&w,f,w.released+FV_WINDOW_BYTES,chunk,&cancelled)==-2);
    assert(window_now()-began>=900 && window_now()-began<2500);
    cancelled=0; w.began=window_now()-610001;
    assert(window_room(&w,f,written,chunk,&cancelled)==-2);
    close(f); free(b); unlink("video"); unlink("consumer.bin");
    assert(!chdir("/") && !rmdir(d));
    puts("384 MiB lifetime / <=9 MiB resident with 8 MiB retained; retained bytes, stale/invalid/symlink feedback, pause backpressure, cancellation and session expiry passed");
}
