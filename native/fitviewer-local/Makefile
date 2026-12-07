FFMPEG_VERSION := 7.1.5
FFMPEG_SHA256 := de668509caf9e35e3cd162473441fdb29538c6d96ed080292b3cf9e6fc5d558f
SOURCE := build/ffmpeg-$(FFMPEG_VERSION).tar.xz
FFMPEG := build/ffmpeg-$(FFMPEG_VERSION)
IMAGE = ytdec-build:$(shell cksum < ../ytdec/docker/Dockerfile | cut -d' ' -f1)
LIBS := $(FFMPEG)/libavformat/libavformat.a $(FFMPEG)/libavcodec/libavcodec.a $(FFMPEG)/libavutil/libavutil.a

.PHONY: target libraries libraries-in-docker target-in-docker
target libraries: $(FFMPEG)/configure
	docker image inspect $(IMAGE) >/dev/null 2>&1 || docker build -q --platform linux/amd64 -t $(IMAGE) ../ytdec/docker
	docker run --rm --platform linux/amd64 --network none --user "$$(id -u):$$(id -g)" \
		-v "$(CURDIR):/w" -v "$(CURDIR)/../ytdec:/ytdec:ro" -w /w $(IMAGE) make -j4 $@-in-docker

$(SOURCE):
	mkdir -p build
	curl -fL https://ffmpeg.org/releases/ffmpeg-$(FFMPEG_VERSION).tar.xz -o $@.download
	echo "$(FFMPEG_SHA256)  $@.download" | shasum -a 256 -c
	mv $@.download $@

$(FFMPEG)/configure: $(SOURCE)
	echo "$(FFMPEG_SHA256)  $(SOURCE)" | shasum -a 256 -c
	tar -xJf $(SOURCE) -C build
	touch $@

$(FFMPEG)/.configured: $(FFMPEG)/configure Makefile
	cd $(FFMPEG) && ./configure --disable-everything --disable-autodetect --disable-doc --disable-programs \
		--disable-x86asm --disable-debug --disable-avdevice --disable-avfilter --disable-swscale \
		--disable-swresample --disable-postproc --enable-small --enable-network \
		--enable-protocol=file,http,tcp,rtp,udp --enable-demuxer=mov,mpegts,rtsp,rtp,sdp \
		--enable-parser=h264 --enable-decoder=h264 --enable-bsf=h264_mp4toannexb,extract_extradata
	touch $@

libraries-in-docker: $(FFMPEG)/.configured
	$(MAKE) -C $(FFMPEG) $(patsubst $(FFMPEG)/%,%,$(LIBS))

target-in-docker: libraries-in-docker
	gcc -std=c11 -Wall -Wextra -Werror -O2 -I$(FFMPEG) -Wl,--dynamic-linker=/lib/ld-linux-x86-64.so.2 \
		-o build/fitviewer-media media.c $(LIBS) -pthread -lm
	python3 /ytdec/tools/abi.py check build/fitviewer-media /ytdec/abi/libvsomeip3.so.3.symbols

.PHONY: test-window
test-window:
	docker run --rm --platform linux/amd64 --network none --read-only --tmpfs /tmp:rw,exec,size=512m \
		-v "$(CURDIR):/w:ro" -w /w $(IMAGE) sh -c 'gcc -std=c11 -Wall -Wextra -Werror -O2 test_cache_window.c -o /tmp/test-window && /tmp/test-window'

.PHONY: test-diagnostic
test-diagnostic:
	docker run --rm --platform linux/amd64 --network none --read-only --tmpfs /tmp:rw,exec,size=8m \
		-v "$(CURDIR):/w:ro" -v "$(CURDIR)/../ytdec:/ytdec:ro" -w /w $(IMAGE) sh -c 'gcc -std=c11 -Wall -Wextra -Werror -O2 -I$(FFMPEG) -o /tmp/test-diagnostic test_media_diagnostic.c $(LIBS) -pthread -lm && /tmp/test-diagnostic'
