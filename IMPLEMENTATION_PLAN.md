# FITCAMX for BMW MGU — Implementation plan

## 1. Objective and current state
Create `fitcamx-mgu`, a native iDrive 7 application distributed through MGU Store. The owner has a rooted 2020 BMW X3, working MGU Store, working RideTube playback, working FITCAMX HTTP API and RTSP on an external client, and successful MGU Wi-Fi association with the camera. These are user-reported tests, not automated results. The owner supplied a 2026-12-02 photo showing FITCAMX live video rendered inside Fit Viewer on the MGU. Recorded-file playback still fails; sustained live operation, recording continuity, recovery and actual hardware-decoder selection remain unverified.

MVP covers Wi-Fi association, camera status, live preview, and browsing and playing recordings. During feature validation, all Fit Viewer features operate independently of gear, speed, and the Passenger viewing setting. Later work includes front/rear selection, emergency filtering, thumbnails, and USB export. No recording deletion, firmware updates, or replacement of OEM camera functions.

### Navigation and camera settings

Fit Viewer 0.4.0 uses a renderer-drawn vertical left menu with Live, Recordings and Settings. Put diagnostics, camera information, Wi-Fi and the local test clip under Settings. Persist editable HTTP API, recording base, live RTSP override and RTSP fallback addresses in private app data. Blank optional values retain automatic discovery and same-camera defaults. Validate addresses in both app and helper, preserve bounded read-only requests and same-camera connection restrictions, and stop active playback when settings change. Changing addresses does not imply support for a different camera protocol or codec. Validate UI interactions and address persistence on the host, then require owner-approved parked vehicle acceptance.

### Temporary development policy

Remove Fit Viewer's Park and zero-speed requirements from the iDrive app and its helpers during feature validation. Live preview, recording browsing and playback, the local test clip, camera diagnostics, and explicit Wi-Fi actions must work with any reported gear or speed and with missing, stale, or unavailable vehicle readings. Vehicle signals can still be displayed for diagnostics. Each feature continues to use its normal prerequisites, such as a camera connection and available storage.

Keep iDrive's own display and foreground controls, Fit Viewer's playback lifecycle and authenticated helper connections, and the camera recording safeguards. Visibility loss, renderer loss, and helper disconnect still stop playback. Wi-Fi changes still require the user's action and preserve the existing wireless projection and recovery checks.

Once camera connectivity, diagnostics, local playback, live preview, and recording browsing and playback are verified end to end, review which functions should require Park and zero speed. Plan the restored checks as a separate change. That follow-up will define when to fail closed and whether to retain the existing session-only Passenger viewing option.

## 2. Mac mini setup
Install Xcode command line tools if absent (`xcode-select --install`), Git, a code editor, Docker Desktop or a compatible Docker engine, and FFmpeg/ffprobe for host-side diagnostics. Homebrew is optional; if already installed, `brew install git ffmpeg` is sufficient for those two tools. Install Codex using current official instructions at https://developers.openai.com/codex/ and authenticate interactively; do not store credentials in this repo.

```sh
uname -m
sw_vers
git --version
docker version
ffprobe -version
mkdir -p ~/Developer/fitcamx-development/references
cd ~/Developer/fitcamx-development/references
git clone https://github.com/JustAnotherPU/ridetube.git
git clone https://github.com/rweijnen/fitcamxtra.git
git clone https://github.com/lemoyneiv/fitcamx-gen5w.git
git clone https://github.com/robertnisipeanu/mgu-store.git
cd ..
git clone references/ridetube fitcamx-mgu
cd fitcamx-mgu
git remote rename origin upstream-local
git remote add upstream https://github.com/JustAnotherPU/ridetube.git
```

Copy `AGENTS.md` and this file into `~/Developer/fitcamx-development/fitcamx-mgu/`. If upstream already has an AGENTS.md, preserve it separately and merge relevant instructions rather than silently overwrite. Run Codex from the project root. Reference repos are siblings, not vendored dependencies; grant read access if sandbox requires it. Create a private GitHub fork or new remote only when owner requests it (verify licensing before any distribution). Do not push automatically.

### Apple Silicon and target ABI
Mac architecture is unknown. The MGU target is reported x86-64 Linux, not macOS. On arm64 Mac, use `linux/amd64` Docker emulation for upstream x86-64 build images; on Intel Mac, the same target can run natively. Example smoke test:

```sh
docker run --rm --platform linux/amd64 ubuntu:18.04 uname -m
```

Use upstream's pinned Dockerfile/toolchain where possible (reported Ubuntu 18.04/GCC 7.5/glibc 2.27; verify). Do not use macOS-built native binaries on MGU. Check artifacts with `file`, Linux `readelf -h -d --version-info`, and upstream ABI tools inside the build container; verify actual MGU ABI and library availability before deploying. Hardware Intel Media SDK/GPU tests require the vehicle; Docker emulation only validates compilation and non-GPU logic. If the old image cannot build, document the failure; do not silently switch to newer glibc.

## 3. Source audit (Gate A)
Read the pinned upstream READMEs, licenses, manifests, build scripts, decoder source and service implementation. Produce `docs/upstream.md` containing commit SHAs, source paths and findings for:
- Application launch, lifecycle, parked-state checks and renderer ownership.
- Decoder input format (reported Annex-B `video.h264` and `index.bin`), exact binary index schema, whether growing files are supported, clock and EOF behavior, codec support, maximum supported dimensions, initialization and recovery.
- MGVF header/layout, shared-memory naming, synchronization, I420 strides and renderer attachment contract.
- Service IPC, permissions, dependency names, platform ABI, packaging and uninstall behavior.
- Camera HTTP commands and response schema, RTSP URL retrieval, file URL conversion, preview/recording interactions, keepalive and camera-switch semantics.
- Licenses and reuse decisions. Gen5W is reference-only until licensing is explicitly resolved.

Acceptance: documented source-backed interface map; build commands and test strategy; no invented API schemas. Do not copy restricted proprietary code.

## 4. Architecture

```text
FITCAMX Wi-Fi (manual MGU Store connection initially)
  HTTP/XML -> camera client -> app daemon -> native UI
  RTSP/RTP -> bounded receiver/demux -> compressed access units
  HTTP clip -> download/demux -------> compressed access units
                                       |
                           RideTube-derived decoder
                                       |
                           MGVF / shared memory
                                       |
                                  mgu-render
                                       |
                           Fit Viewer UI surface
```

The daemon owns network sessions and decoder lifecycle. UI sends typed requests through a minimal local IPC interface. The camera client is independent of the MGU platform. During feature validation, keep playback session checks independent of vehicle signals and use the existing renderer and platform display controls for every session.

Proposed conceptual layout (adapt to actual upstream tree):

```text
AGENTS.md
IMPLEMENTATION_PLAN.md
docs/{upstream.md,STATUS.md,protocol.md,testing.md,installation.md}
apps/<unique-fitcamx-id>/
native/<unique-fitcamx-daemon>/
native/<unique-fitcamx-decoder>/
lib/camera/
tests/{fixtures,mock-camera,unit,integration}/
THIRD_PARTY_NOTICES.md
```

## 5. Phase 1 — Independent application and camera SDK (v0.1)
Retain existing build tooling and proven runtime. Establish baseline build before changing code. Rename application, package, service, IPC, renderer registration, cache, logs and shared-memory resources deliberately; ensure original RideTube remains intact. Remove or disable YouTube acquisition, authentication, search, audio routing and unrelated dependencies incrementally, without breaking the playback baseline. Preserve upstream licenses and renderer integration.

Implement a read-only client using existing runtime-compatible HTTP and XML libraries. Candidate commands from prior research (verify against sources and camera):

| ID | Candidate function | Policy |
|---|---|---|
| 3504 | Firmware information | Read-only test |
| 3014 | Settings retrieval | Read-only test |
| 3015 | File list | Read-only test |
| 2019 | Stream URL | Read-only test |
| 3016 | Keepalive | Verify semantics first |
| 2015 | Preview control | Verify mapping and recording impact before use |
| 3028 | Camera selection | Verify mapping before use |
| 2001 | Recording control | Excluded from MVP |

Base URL `http://192.168.1.254/?custom=1&cmd=...`. Use configurable address, explicit deadlines and bounded XML parsing. Normalize recording metadata without assuming A/B suffix meanings or fixed duration. Observed paths include `A:\CARDV\Movie\` and `A:\CARDV\EMR\`; validate URL mapping from source, reject path traversal and cross-host redirects. Camera timestamps may be inaccurate; do not automatically change its clock.

Mock fixtures: successful firmware response, normal/emergency list, empty list, malformed/truncated XML, oversized response, nonzero status, timeout, disconnect, invalid path, stale request, invalid stream URL. Use sanitized real samples if owner provides them.

### Gate B — first vehicle test (owner-operated)
Install independently packaged minimal app only after review. With MGU Store connected to the camera, the owner may run these read-only commands via existing authorized MGU SSH access:

```sh
ip addr
ip route
curl --max-time 10 'http://192.168.1.254/?custom=1&cmd=3504'
curl --max-time 10 'http://192.168.1.254/?custom=1&cmd=2019'
```

If curl is unavailable, use the app's HTTP client; do not install random utilities on the MGU. Repeat HTTP request through actual app/service context. Acceptance: app shows valid camera info, times out gracefully when disconnected, original RideTube and OEM UI remain functional, uninstall removes only own files. Record actual device outputs with secrets redacted.

## 6. Phase 2 — Local clip decoder proof (v0.2 foundation)
On Mac connected to camera Wi-Fi, close other preview clients and use the actual RTSP URL from command 2019. Verify normal recording remains active before, during, and after testing.

```sh
ffprobe -v error -rtsp_transport tcp -select_streams v:0 -show_streams 'rtsp://192.168.1.254/xxx.mov'
```

Replace the example endpoint with the returned URL if different. Record codec, profile, width, height, frame rate and transport. Capture a short test clip only if preview is safe and recording preserved:

```sh
ffmpeg -rtsp_transport tcp -i 'rtsp://192.168.1.254/xxx.mov' -t 10 -map 0:v:0 -an -c:v copy sample.mp4
```

If remux fails, inspect actual codec/container; do not blindly transcode. Use a non-sensitive local sample. Reuse upstream preparation logic to create exact decoder input/index; do not fabricate index format. First demonstrate local sample playback through uniquely named decoder/shared memory and existing renderer, without needing camera network at runtime. Test start, stop, pause, repeat, visibility loss and behavior with unavailable vehicle signals. Verify logs distinguish hardware vs software decoding; do not infer GPU use merely because video appears.

Gate C: owner confirms actual video rendering, normal OEM functionality, no conflict with RideTube, no orphan decoder/service, and normal resource usage. If source clip is HEVC or unsupported, investigate decoder support or camera substream; do not promise 4K playback. A transcoded host sample can isolate rendering but does not prove native camera codec support.

## 7. Phase 3 — Live RTSP (v0.2)
Evaluate two implementation paths after source audit:
- Fast prototype: if upstream decoder truly supports growing H.264/index files, adapt acquisition to write complete indexed access units atomically and feed its clock. Use strict disk limits and short bounded sessions; never allow unbounded accumulation. Treat as temporary.
- Preferred production: streaming input abstraction using bounded memory, RTSP over TCP initially, existing compatible demux library or a carefully tested RTP implementation. Reuse upstream Intel decoder and MGVF writer. Avoid adding full FFmpeg solely for rendering; a small demux dependency may be justified after ABI/license review.

Handle SDP codec configuration, SPS/PPS, RTP packetization/fragmentation, access-unit boundaries, timestamps, keyframe recovery, reconnect, resolution changes and backpressure. For H.264 test single NAL, STAP-A and FU-A where used; verify actual transport and payload rather than assume. Use monotonic timing and a bounded jitter buffer; don't tie live mode to YouTube audio clock. Reset decoder on discontinuity as required by its API. No fake playback controls on live mode.

Suggested initial targets (not guarantees): camera-native low-resolution stream, 15–30 fps, under 1 second steady-state latency, bounded queues, no growing memory/disk use. Measure actual latency, CPU per core and total, RSS, dropped frames, decode mode and reconnect time. Compare against RideTube baseline on same device. Limit to one active decoder. Back off reconnect attempts and stop playback when visibility or renderer access is lost.

Gate D requires a live stream visible for 10 minutes, five start and stop cycles, Wi-Fi interruption and recovery, continuous recording, and normal OEM operation. Verify behavior with nonzero speed and non-Park gear in simulation. Conduct the owner-operated video smoke test with the vehicle stationary.

## 8. Phase 4 — Recordings (v0.3)
Show paginated normal/emergency clips, date/time, size and camera label when confirmed. Use read-only download URL from source audit. Prefer bounded local cache first; support range streaming only if camera supports it. Check content length, free space and cancellation, clean temporary files. Reuse verified decoder preparation and playback pipeline. Add seek, pause, resume and thumbnails incrementally. Test actual recording codec separately from live stream; high-resolution or HEVC playback may need additional support. USB export later: explicit destination and user action, safe filenames, no overwrites by default, handle unplug/full disk. No deletion or formatting.

Gate E: browse real SD card, play supported clips, graceful unsupported-format handling, cancel downloads, emergency list works, no camera recording loss, all temporary files cleaned.

## 9. Phase 5 — Connectivity and release (v0.4–v1.0)
Keep manual MGU Store Wi-Fi as default until robust. Inspect mgu-uplink public interfaces; do not guess DBus/IPC or modify global networking. Investigate whether FITCAMX association and wireless CarPlay can coexist on actual hardware; do not assume separate bands imply concurrent operation. If not, design an explicit opt-in handover with prior state snapshot, bounded timeout, restore on exit/crash/ignition and manual fallback. Avoid changing default route or DNS unless required and approved. Camera station mode is optional research only.

Package using actual upstream MGU Store manifests/release tools. Pin compatible renderer and runtime dependencies. No BMW proprietary libraries in public artifacts. Provide install/update/uninstall docs and corresponding source/notices. Test install alongside RideTube, update, rollback, failed dependency, ignition cycle, loss of Wi-Fi, renderer contention, low storage and failed camera requests. No automatic deployment or public release without owner approval.

## 10. Testing matrix and tracking

| Test | Host/mock | Cross-build | Owner MGU |
|---|---|---|---|
| HTTP/XML parsing, path validation, timeouts | Required | Optional | Required smoke |
| RTSP parser, timestamp wrap, reconnect | Required | Required | Required |
| Decoder ABI and package contents | Limited | Required | Required |
| GPU decode and renderer | Not provable | Not provable | Required |
| Feature access with any gear or speed and missing or stale readings | Required for app and helpers | Package check | Stationary UI smoke test |
| Playback stops on visibility, renderer, or connection loss | Required | Package check | Required |
| Restored Park and zero-speed checks | Deferred until after feature validation | Deferred | Deferred |
| Recording continuity | Not provable | N/A | Required |
| RideTube coexistence, CarPlay recovery | Simulated where possible | N/A | Required |
| Install/update/uninstall | Manifest checks | Required | Required |

Track milestones A–E in `docs/STATUS.md` as NOT STARTED / IN PROGRESS / HOST PASS / DEVICE PASS / BLOCKED. Include commit, command, output summary, hardware/software version and owner confirmation. Do not mark device tests passed based on earlier unrelated tests.

## 11. First Codex session prompt

> Read AGENTS.md and IMPLEMENTATION_PLAN.md. Inspect the existing RideTube checkout and sibling reference repositories. Pin and document their commit SHAs, licenses, build instructions, native decoder and renderer interfaces, parked-state logic and FITCAMX read-only protocol. Check Mac architecture and Docker availability. Produce docs/upstream.md and docs/STATUS.md, then establish the baseline build if possible. Create the independent app identity and implement the read-only camera SDK with host tests. Do not change the vehicle, install packages on it, publish releases or copy AGPL/proprietary code. Stop at Gate B and provide exact owner-operated verification steps, test results and blockers. If a required tool or dependency is missing, document it rather than guessing.

## 12. Open decisions
- Actual Mac architecture, MGU software/ABI and installed RideTube revision.
- Camera firmware and live/recorded codecs; actual stream URL and file URL schema.
- Decoder live input strategy and compatible demux dependency.
- Vehicle-state policy and authoritative signals when the checks are restored.
- Whether preview interrupts recording and whether CarPlay can coexist.
- Final public app name, package IDs, licensing and distribution remote.

All estimates and implementation choices here are proposed engineering guidance, not audited source facts. Resolve them using pinned upstream source and real device evidence.


## Optional per-error GitHub reporting — proposed

See [the implementation plan](docs/issue-reporting-plan.md) for log-row selection, preview/explicit approval, a Cloudflare Worker/D1 service, repository-restricted GitHub App authentication, owner-approved device enrollment, bounded offline reports, duplicate reconciliation and rollout gates. This is a proposed optional reporting feature; it does not make cloud/internet necessary for camera viewing and has not been implemented or deployed.
