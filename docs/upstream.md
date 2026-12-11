# Fit Viewer upstream audit

Audited on 2026-11-29 for the read-only FITCAMX client and later ID7 video work. The checkout and test evidence is in [STATUS.md](STATUS.md).

## Pinned sources

| Source | Revision | Use |
| --- | --- | --- |
| [RideTube](https://github.com/JustAnotherPU/ridetube/tree/3aa3667ee1e3d3543cb69e4885b1dc6fd28632b2) | `3aa3667ee1e3d3543cb69e4885b1dc6fd28632b2` | App kit, decoder, lifecycle and packaging baseline |
| [FitCamXtra](https://github.com/rweijnen/fitcamxtra/tree/a8663b038a7f802d80f95b986bd6b86171d05260) | `a8663b038a7f802d80f95b986bd6b86171d05260` | Camera responses and media path reference |
| [FitCamX Gen5W](https://github.com/lemoyneiv/fitcamx-gen5w/tree/450d22c683806e4c5adcc78c9bd1a96448949c81) | `450d22c683806e4c5adcc78c9bd1a96448949c81` | Protocol and recovery reference |
| [MGU Store](https://github.com/robertnisipeanu/mgu-store/tree/5a4d953a057a1646b26b79e5b5e2a5114a5d8660) | `5a4d953a057a1646b26b79e5b5e2a5114a5d8660` | Renderer, deployment and networking contracts |

The sibling checkout names under `~/Development` are `ridetube-upstream`, `fitcamxtra`, `fitcamx-gen5w` and `mgu-store`. Track reuse in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## App lifecycle and safety

- RideTube's `apps/jap_ridetube/app.json` declares its ID7 UI and subscribed signals. `apps/jap_ridetube/main.js` starts the strict `kit/runtime/parked.js` watcher. Its video sync checks player mode, screen visibility, focus when available and the movement gate. It updates on visibility/focus changes and every 250 ms, tells the service whether video is wanted, and attaches or drops the renderer resource as appropriate.
- The watcher reads `Vehicle2.statusCarSpeed2`, polls every two seconds, and in strict mode denies absent or older-than-five-second data. The code ignores the 65535 sentinel, so a previous sample can still count until it expires. Its movement threshold is above 3 km/h. RideTube also has an optional driving-video override. Strict mode alone is insufficient evidence for Fit Viewer's parked-only requirement.
- Fit Viewer should keep both clip browsing and video disabled until an authoritative parked signal is verified. Tests should cover unknown, stale and invalid states, focus/visibility loss, renderer and service disconnect, and shutdown. Require the service to stop the decoder when eligibility or the controlling connection is lost, and require the UI to drop the renderer resource. The pinned host test only exercises upstream behavior.

Sources: RideTube `kit/runtime/parked.js`, `kit/tools/test_parked.js`, `apps/jap_ridetube/main.js` and `apps/jap_ridetube/yt.js`.

## Decoder and renderer

The RideTube decoder uses hardware Intel Media SDK over VA-API. The source selects AVC or a VP9 plugin; no HEVC path is present. The target build uses the pinned Ubuntu 18.04 AMD64 Docker base with GCC 7.5/glibc 2.27. It links against symbol stubs for the unit's Media SDK, VA and VA-DRM libraries and checks imports and ABI in the target recipe. The runtime libraries, decoder capability and GPU on the owner's MGU still need verification.

- **Input.** The decoder takes a directory with `index.bin` and `video.h264` or `video.h264.part`. H.264 uses Annex-B access units, with SPS/PPS inserted before IDRs by RideTube's preparer. VP9 uses raw frames under the same file convention and a VP9 codec tag. The index reader refreshes appended records in decode order. The partial input can grow. End of input requires reaching the last indexed frame and the final video filename. A stalled partial file is a buffer wait.
- **MGYI v1.** The little-endian 32-byte header holds `MGYI` at byte 0, u16 version 1 at 4, u16 width, height, fps numerator and denominator at 6, 8, 10 and 12, u32 published record count at 16, and a four-byte codec field at 20 (all-zero for AVC, `VP9 ` for VP9). The remaining bytes are padding. Each 17-byte record is u32 PTS in milliseconds, u64 access-unit file offset, u32 size in bytes and u8 key flag. The producer publishes the count after writing media and records. Generate these files locally and bound counts, offsets and sizes before decoding camera-derived input.
- **Clock and shutdown.** The decoder accepts `clock <elapsed_ms> <mono_ms>`, `pause`, `resume`, `seek <ms>`, `video 0/1` and `quit` on stdin. It emits JSON lines for readiness, stats, EOF and errors. The clock anchor uses the Linux monotonic clock. RideTube's clock is tied to its own audio player; a silent local-clip proof needs an independent monotonic anchor.
- **MGVF v1.** RideTube writes three packed I420 slots after a 64-byte header. Header u32 words 0–9 are magic, version, width, height, sequence, slot, slot count, color matrix, range and format. The writer uses BT.709 limited range and format 0. A slot is Y, U, V with row strides W, W/2, W/2 and size W×H×3/2. The producer fills the next slot, then publishes slot and sequence with release stores. The renderer permits 1–4 slots, even dimensions 16–2048, and a per-app budget counted as W×H×3 bytes per video up to 12 MiB. Those are output bounds, not a guarantee of input codec or resolution support.
- **Attachment.** The app sends VIDEO (message 13) for an ID and file path, draws op 19 with the same ID, and detaches using DROP_VIDEO (message 14). The renderer expects a regular file under `/dev/shm/mgu-video-<name>` and accepts the app UID, root or `nobody` as owner. The suffix allows letters, digits, hyphens, underscores and dots, up to 64 characters, with no leading dot. The app must maintain its renderer connection and reattach after a size change or reconnection. Use a distinct suffix for Fit Viewer.

Sources: RideTube `native/ytdec/{README.md,Makefile,docker/Dockerfile,src/index.cpp,src/player.cpp,src/decoder_msdk.cpp,src/mgvf.cpp}`, `native/jap-ridetube-d/ytfetch.py`, `kit/runtime/renderd.js`; MGU Store `native/mgu-render/PROTOCOL.md`.

## Service, packaging and Wi-Fi

- RideTube UI and the primary daemon target the unit's Node 8 runtime. The `jap-node22` tool supports the thumbnail helper; it is not a demonstrated requirement for Fit Viewer's read-only client. RideTube app-to-daemon IPC is newline-delimited JSON over `/run/jap-ridetube-d/ctl.sock`. Its primary service runs as root for the BMW MediaPlayer integration. That dependency is specific to RideTube. Fit Viewer should check what can run under an app-scoped UID and fail closed if the intended IPC permissions cannot be established.
- The Store uses globally unique app IDs and `mguHmi: ["ID7"]` for scoped support. Its separate native tool artifact is built from `component.json` via `deploy/hu artifact` and can contain systemd units. The app and tool are catalog entries with size/SHA-256 checks and explicit dependencies. The Store supports removal and rollback of eligible packages. Verify Fit Viewer cleanup and rollback against its own IDs, units, storage, socket and frame file. RideTube is a source of packaging examples; do not inherit its dependency list wholesale.
- The Store documents UID-scoped uplink routing and filtering. Wi-Fi association is therefore insufficient to establish application-context camera reachability. Start with the owner's manual association workflow and measure requests from Fit Viewer's intended UID/service context at Gate B.
- Fit Viewer 0.3.1 uses MGU Uplink's documented root-only control socket and public status file through an app-scoped helper. The helper authenticates Fit Viewer's UID, checks fresh Park evidence and forwards only a Wi-Fi join for a previously saved name. It tracks the previous network in memory and rechecks the current network before a return. Pairing stores the dashcam's network name in Fit Viewer data, and MGU Store manages credentials. Sources are `native/mgu-uplink/ctl.go`, `wifi.go` and `README.md` in the pinned Store checkout. [MGU Uplink requests](https://github.com/robertnisipeanu/mgu-store/blob/5a4d953a057a1646b26b79e5b5e2a5114a5d8660/native/mgu-uplink/README.md#requests)
- Full RideTube app packaging uses `kit/tools/build.py jap_ridetube`, its local proprietary SDK donor, the service's `build.sh` with `MGU_STORE` set, and `tools/release.py` to stage a catalog. Review Store SDK stripping and inspect package contents before any Fit Viewer distribution.

Sources: RideTube `native/jap-ridetube-d/{README.md,build.sh,component.json,systemd/jap-ridetube-d.service}`, `apps/jap_ridetube/yt.js` and `tools/release.py`; MGU Store `docs/PUBLISHING.md`, `deploy/README.md` and `native/mgu-uplink/README.md`.

## Read-only camera protocol

The sources describe Novatek-style `GET /?custom=1&cmd=<id>` on the configured camera host. The owner-reported address is `192.168.1.254`. All response shapes below are reference evidence until reproduced on this camera.

| Command | Source evidence | Fit Viewer handling |
| --- | --- | --- |
| `3504` | Gen5W documents it as a hardware/firmware query. Its probe checks for a Novatek-shaped response and does not establish a stable version-field schema. | Start with a bounded identity probe. Populate only recognized fields and record a sanitized real sample before finalizing the parser. |
| `3012` | FitCamXtra observed a model string in this response and separates model from any explicit firmware field. | Read-only fallback after a protocol rejection of `3504`. Fit Viewer expects an explicit firmware field before reporting a version. |
| `3014` | FitCamXtra documents alternating `Cmd` and `Status` elements. Here `Status` is that setting's value. | Use a dedicated snapshot parser if needed. Omit from the first camera-info and metadata slice unless needed by an acceptance check. |
| `3015` | FitCamXtra observed a whole-card response with `ALLFile` wrappers and `File` records containing `NAME`, `FPATH`, `SIZE`, `TIME`, `TIMECODE` and `ATTR`. Gen5W reports directory variants including `CARDV`, `Movie` and `EMR`. | Treat it as a listing, distinguish empty from invalid XML, and keep event/channel, duration and time-zone information unknown unless verified. Prefer `TIME`; the reference does not establish `TIMECODE` as Unix time. |
| `2019` | Gen5W's fixture uses `MovieLiveViewLink`. FitCamXtra's code also checks `url`, `string`, or `value`, and documents `/xxx.mov` when no URL is reported. | Query first and validate the same-camera RTSP address. If a bounded reply omits the URL or cannot be parsed, the camera rejects the command, or HTTP returns 404, 405 or 501, send a read-only `DESCRIBE` to the known same-camera `/xxx.mov` path. An invalid advertised address, redirect or failed HTTP connection ends the check. |

FitCamXtra documents mapping a DOS-style path such as `A:\Novatek\MOVIE\clip.MP4` to `/Novatek/MOVIE/clip.MP4` by dropping the drive and converting separators. The owner's reported `CARDV` records still need sample-based confirmation before enabling downloads. Preserve path case, reject traversal and absolute URLs, encode each segment, and refuse cross-host redirects. Use bounded XML with no external entities, timeouts and cancellation. A listing can be large, so test both valid large and oversized responses.

Gen5W reports recording pauses on some preview paths. FitCamXtra reported H.265 live playback on its unit even when `2015` was refused. These results leave both recording continuity and codec compatibility open for the owner's camera. Keep preview control `2015`, channel switching `3028`, keepalive `3016` and recording control `2001` outside the first client. Prove the local clip pipeline before live RTSP.

After the local clip rendered on the BMW, Fit Viewer 0.2.2 added the `2019` query and a bounded RTSP `DESCRIBE` request. FitCamXtra's `FitCamXtra/Platform/RTSPClient.swift` uses `DESCRIBE` before `SETUP` and `PLAY` to read SDP video payload mappings. Fit Viewer stops after the description and reports recognized codecs from advertised video payloads. The owner camera can advertise a format without delivering video or proving recording continuity. [RTSP DESCRIBE specification](https://www.rfc-editor.org/rfc/rfc2326.html#section-10.2)

Sources: FitCamXtra `docs/{FIRMWARE_API,GUESSWORK}.md`, `FitCamXtra/Core/Camera/{CameraCommand,CameraClient}.swift` and `FitCamXtra/Core/Files/FileListParser.swift`; Gen5W `AGENT_GUIDE.md`, `app/src/fitcamx/app/{WifiBridge,CameraClient,ClipItem,XmlListParser}.java` and `tests/FitcamUnitTests.java`.


## 0.4.0 sidebar and native address editing

Inspected the pinned Store's `apps/robertn_store/src/{store_drawn.js,store_ui.js,speller.js}`, `package/rhmiData/uiDescriptions/ID7/application.xml`, manifest and README/license. The Store draws its navigation through the renderer rather than a special sidebar RHMI widget. Fit Viewer independently draws its sidebar on its existing kit's single MAIN canvas; `kit/runtime/display.js` supports one renderer-owned canvas and routes `Recorder.target` hit regions through touch and rotary focus. Logical page visibility is translated to retain playback/list cancellation on navigation. Native diagnostic states remain separate. No new renderer registration, OEM state or input-gate changes are required.

The reused GPL Store speller opens use case `02076b22-d19b-4aef-9e8c-0d7305d8b88c` via the existing SDK factory. Notify input is parameter 102, confirmation is 105, and the title is parameter 4. Existing kit platform proxies already include UseCaseInstance, UseCaseProvider and UseCaseRegistry. The local controller calls no undocumented vehicle API. Source reuse and copyright are recorded in THIRD_PARTY_NOTICES.md. Its actual editor behavior on this BMW remains a manual acceptance check.


## 0.4.2 diagnostic USB copy

The pinned Store's `native/mgu-updater/js/sources.js` implements `mountPoints`/`usbSources`, decoding `/proc/mounts` octal escapes and discovering direct children under `/media`. `native/mgu-updater/js/updater.js:scanUsb` uses `/media` as the default root. Fit Viewer's new exporter independently parses `/proc/self/mountinfo` for that same location, adds filesystem/block-device checks and verifies the opened directory's device before writing. This is a new, narrowly scoped Fit Viewer socket service, not a claim that the Store offers a public log-write API. It accepts only a detected drive ID and a bounded report; no arbitrary source/destination path or shell command is exposed.

`fitviewer-logs@.service` follows the existing approved socket-activation/Python packaging pattern. It authenticates against MainApp's UID registry before reading input. Its only capability is read-only `CAP_DAC_READ_SEARCH` for that registry; `ProtectSystem=strict` restricts writable system paths to `/media`, with private temporary storage and an eight-second runtime bound. It adds no mount/format or permission-changing capability. Normal root-owned writable media is required; other ownership can return a permission error. The actual head-unit mount and systemd behavior need owner-operated validation.


## 0.4.4 recording HTTP request lifecycle

Reviewed pinned Gen5W `app/src/fitcamx/app/UsbDownloader.java` and `TsHeaderSniffer.java` as protocol-only references: recording-related GETs explicitly use HTTP `Connection: close`. Fit Viewer now sends that standard header on its own read-only recording GET. No Gen5W implementation code, camera recording-control commands or license-restricted player code was incorporated. Python's bounded chunk reader, cancellation and existing disk/network limits remain Fit Viewer code. This is a compatibility adjustment, not evidence that keep-alive caused the owner's observed failure.


### 0.4.5 controller reference audit

Re-inspected MGU Store at 5a4d953a057a1646b26b79e5b5e2a5114a5d8660: apps/robertn_store/src/store_drawn.js (frontCcu, _ccu, _dial) and src/store.js (_setupController). GPL-3.0-or-later notices remain preserved. The reference uses read-only FrontCCU instance 1 statusRotaryEncoderState when embedded without the renderer controller gate. Fit Viewer implements its own fallback using public kit ctx.focus/onPageFocus and signal subscriptions, numerical/named push enums, 16-bit counter wrap and sequence deduplication. It does not grab the OEM input gate; north/west navigation remains with native HMI. kit/runtime/display.js confirms canvas ownership does not imply a controller gate.


### 0.4.6 USB discovery comparison

Re-inspected pinned MGU Store native/mgu-updater/js/sources.js mountPoints/usbSources and updater.conf: Store discovers direct children of /media without source-name or filesystem-driver assumptions. Fit Viewer's independent Python implementation keeps that location boundary and verifies a real block source under /dev. It no longer assumes sd* naming or mountinfo filesystem-root /. No upstream code or new dependency was copied.


### Progressive HTTP and RTSP keepalive, 0.4.8

Inspected the already pinned FFmpeg 7.1.5 sources (`libavformat/http.c`, `rtspdec.c`, `rtsp.h`). HTTP supports byte-range access and bounded short read-ahead, enabling native demuxing directly from a validated same-camera recording URL. Same-camera connect enforcement remains active for redirects/track URLs; remote recording protocols are restricted to http/tcp and formats to mov/mpegts. New http support uses the existing LGPL static libraries, with no additional dependency or copied Gen5W implementation. The Python full-download function remains for its existing regression fixtures but is no longer called by recording playback.

RTSP `rtsp_read_packet` schedules OPTIONS or GET_PARAMETER at half RTSPState.timeout. Its fallback timeout is 60 seconds. Fit Viewer caps values above 10 seconds after open and before probing, preserving shorter advertised values. This uses the private structure from the exact pinned build headers; re-audit before any FFmpeg upgrade. Synthetic tests verify periodic OPTIONS beyond 15 seconds without an advertised timeout. The owner's actual timeout metadata and root cause remain unverified.


### Explicit camera view switching, 0.4.9

Re-inspected pinned Gen5W 450d22c683806e4c5adcc78c9bd1a96448949c81 CameraClient.java constants VIEW_FRONT=0, VIEW_REAR=1, VIEW_DUAL=2 and prepareAndStartLiveView's 3028 fast path. This is a protocol reference only; no AGPL implementation was copied. The owner has now explicitly requested view switching, extending the initial read-only command scope to that single parameter-validated command. Fit Viewer checks active recording before/after and requires explicit acknowledgment; it does not copy the reference's movie-mode/recording-stop/preview-control fallback. Mapping and recording preservation on the actual camera are still manual acceptance requirements.


## BimmerVision USB comparison (2026-12-10)

Read-only source inspection pinned Hexphase/BimmerVision at f7e390bbb3c290fd5a1edcef2fcd361e7b0a17ec: recorder/files/usb.js, recorder/units/bimmervision-recorder.service, recorder/files/bootstrap.js and apps/diagnostics/collector/files/usb.js. Its discovery calls ensureWritable, verifies physical USB sysfs ancestry and invokes a bounded /bin/mount remount,rw on supported read-only volumes. Its recorder unit does not set User, ProtectSystem or a capability bounding set. Fit Viewer previously only accepted already-writable mounts; its helper is filesystem-sandboxed with explicit /media access. The comparison establishes a concrete behavior difference, not the actual mount state on the owner's car. Current repository license is BimmerVision Personal Use License, with exceptions for previously MIT-distributed code; no code or binaries were copied. Fit Viewer's independent implementation remounts only the selected drive during explicit export and preserves existing export bounds. Source: https://github.com/Hexphase/BimmerVision/tree/f7e390bbb3c290fd5a1edcef2fcd361e7b0a17ec .


## Reporting uses MGU uplink DNS (2026-12-11)

Reviewed Store revision 5a4d953a057a1646b26b79e5b5e2a5114a5d8660 native/mgu-uplink/README.md lease contract and native/mgu-updater/js/fetch.js lookupVia/leaseDns implementation, plus RideTube native/jap-ridetube-d/thumb.js. The uplink intentionally leaves the OEM default resolver unchanged; apps resolve through lease dns[]. Fit Viewer already declares mguInternet=true, but report-client.js used the system lookup. Independent app-local report-network.js now reads the bounded no-follow app-private uplink.json lease and uses a per-request Node dns.Resolver with those IPv4 servers. It neither mutates resolver/routing/Wi-Fi state nor weakens HTTPS host/certificate/date verification. Missing/invalid leases fail closed; timeout/cancel tears down the resolver. No upstream code or original kit was modified.
