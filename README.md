# Fit Viewer

**Work in progress — experimental software for rooted BMW iDrive 7 (MGU) head units.**

Fit Viewer connects the head unit directly to a FITCAMX dashcam over Wi-Fi to show live video, browse SD-card recordings, and play supported clips. It installs through [MGU Store](https://github.com/robertnisipeanu/mgu-store) as its own app and playback helper. A phone, cloud account, and internet connection are not required during normal camera use.

This project adapts the proven [RideTube](https://github.com/JustAnotherPU/ridetube) application kit and video-decoder infrastructure. It is unofficial and is not affiliated with BMW, FITCAMX, or their manufacturers.

> **Development status:** the owner has demonstrated live video on a 2020 BMW X3 G01 with iDrive 7. Sustained Live operation, SD-card playback, and the new view-switching controls still require vehicle acceptance. Host tests and simulated-camera tests do not establish real-head-unit compatibility.
>
> **Use only while safely parked. Current feature-validation builds do not enforce Fit Viewer's Park/zero-speed checks.** The Passenger viewing setting is not an effective substitute for those checks during this validation phase. iDrive display restrictions and app visibility/lifecycle controls remain in place. Restoring authoritative vehicle-state gating is outstanding work before a general-use release.

![Fit Viewer Live controls](docs/media/fitviewer-live.png)

*Host-rendered UI preview with a placeholder video surface, not a photograph of vehicle playback.*

## Current features

- **Live:** H.264 RTSP video over TCP, with explicit Play and Stop controls.
- **Camera views:** a View button below Stop cycles Front → Rear → Dual. Successful switching reconnects an active preview; a stopped preview stays stopped. The firmware-specific mapping remains to be verified on the vehicle.
- **Recordings:** read-only SD-card listing and progressive HTTP playback for supported recordings. The decoder can start while the prepared video is still growing; playback does not require a complete original-file download first.
- **Settings:** editable camera HTTP API, recording base, live RTSP override, and fallback addresses. Same-camera validation rejects credentials in URLs, traversal, and cross-camera destinations.
- **Diagnostics:** bounded private event logs, an in-app viewer, and a manual sanitized USB text export. Selecting a drive for export attempts to make a verified read-only USB drive writable before saving.
- **Error reporting (0.4.12, experimental):** select an error, review its public issue preview, and explicitly save/send it. From 0.4.22, no enrollment, account or sign-in is required. GitHub credentials stay server-side; ordinary camera use remains offline-capable.
- **Wi-Fi:** manual connection first, plus explicit saved-network switching/recovery through the existing MGU Store integration. Fit Viewer does not collect or store Wi-Fi passwords.
- **Navigation:** touch targets and a rotary-controller fallback. Actual controller behavior remains a vehicle test item.
- **Local test clip:** a synthetic offline sample for separating decoder/rendering issues from camera connectivity.

The independent package IDs are `fitviewer_dashcam` (app) and `fitviewer-local` (helper). Fit Viewer uses its own service sockets, cache, and shared-memory video path; it does not replace the RideTube installation.

Version 0.4.15 adds breathing room below the header on Live, Recordings and Settings. Recordings shows separate date/time and filename columns, with Refresh/Previous/Next in a vertical strip beside the list. The validated list is cached privately (up to 5,000 entries / 2 MiB) across restarts, shown immediately after local loading, and refreshed from the camera in the background. Failed refreshes retain a marked cached list; changed HTTP/recording-base addresses use a different cache key. Cached entries can become stale if the SD card changes. Selecting a row still starts playback automatically. No footage is cached by this list feature, and names/paths are not added to diagnostic reports.

Version 0.4.16 sorts fresh and cached recordings newest first using the camera timestamp, with filename timestamp fallback; undated entries follow in stable order. Recording-list reads retry transient connection/timeouts up to three times (10 seconds per attempt, short backoff; about 31 seconds maximum by default). Leaving the tab cancels the request/retries. Recording playback permits slower reads (30-second initialization bound and 10-second ongoing read deadlines); Live deadlines and recording safeguards are unchanged. A reserved diagnostic block preserves the final error even if media storage fills. These changes do not establish the cause or resolution of the owner's latest on-car playback failure.

Version 0.4.17 identifies individual playback guards on the player/log screen. Fixed native `workerExit` codes 40–52 distinguish timestamp range, duration, backwards timestamps, empty/oversized packets, frame count, output/input transfer budgets, full storage, disk quota, local write/cache failures and initial free-space refusal. Codes remain in the private diagnostic JSON and public report previews without changing their schemas. USB text exports include the code legend. Existing limits are unchanged; this is diagnostic instrumentation, not a fix for the owner's recording stop. See the [guard table](docs/vehicle-test-plan.md#precise-playback-guard-diagnostics-with-fit-viewer-0417).

Version 0.4.18 addresses the confirmed disk-quota failure by reclaiming consumed video earlier and retrying storage-pressure writes for up to five seconds when the decoder frees more data. It preserves partial writes and the retained keyframe history. Fixed startup timing records in the helper journal separate container opening, stream probing, initial buffering and decoder readiness. The actual car quota and two-second startup target still require measurement; see the [manual acceptance steps](docs/vehicle-test-plan.md#quota-recovery-and-startup-measurement-with-0418).

Version 0.4.20 fixes issue-reporting DNS resolution to use the MGU internet uplink's lease. Enrollment failures now show specific connection/DNS/timeout/TLS/service-response messages and retain sanitized classifications in exported logs. Actual enrollment on the owner's MGU remains a manual test.

Version 0.4.21 fixes repeated allocation of playback cache feedback files under storage pressure. Feedback is reserved before preparation and updated with reader/writer locking. Genuine decoder exits/signals and feedback I/O failures are now distinguished in player messages and exported diagnostics. The owner's exact prior decoder failure remains unconfirmed until a vehicle retest.

## What is verified, and what is not

| Area | Current evidence / limitation |
| --- | --- |
| Vehicle | Owner-reported testing on a rooted 2020 BMW X3 xDrive30i (G01), iDrive 7; other vehicles and firmware are unverified. |
| Live display | Video has rendered on the owner's MGU. Live has also stopped after approximately 15 seconds. |
| Live keepalive | Version 0.4.8 added five-second RTSP keepalives. An 18-second simulated session passed; the actual camera fix is unconfirmed. |
| Camera views | Version 0.4.9 implements the documented `3028` command and active-recording checks before/after switching. Fit Viewer on-car acceptance is pending. |
| SD-card playback | Owner confirmed a brief picture on 0.4.12. Version 0.4.13 fixes rejection of valid progress after readiness. Version 0.4.14 removes the 256 MiB lifetime cutoff using a bounded consumed-data cache. Sustained MGU playback, filesystem reclamation and actual camera byte-range behavior remain unverified; packet-read failures remain under investigation. |
| Owner recording evidence | A vehicle photo identified a 2560×1440 recording blocked by the old input cap. Version 0.4.11 accepts that H.264 source size; actual MGU hardware playback remains unverified. |
| Video formats | 8-bit 4:2:0 H.264 input up to 2560×1440, 1–60 fps, scaled by the existing GPU VPP path into a 640×360 renderer surface. H.265/HEVC, 10-bit input and larger frames are unsupported. Hardware/profile compatibility still requires vehicle acceptance. Recording containers: MP4, MOV, MPEG-TS. |
| Storage/session limits | Video payload cache stays within a 256 MiB window by reclaiming decoder-consumed data while retaining recent clean keyframes for pause/resume. Lifetime input reads and prepared output are each capped at 2 GiB; sessions still end after approximately ten minutes. Requires Linux filesystem hole-punch support; without it, playback remains bounded and stops when the cache fills. Whole-clip seeking/replay from the reclaimed file is unsupported; select the clip again to restart. |
| Recording preservation | Live requires fresh active-recording confirmation. View switching checks it before/after. No recording-stop fallback is implemented; continuity still needs camera-specific verification. |
| USB export | A readable installation drive can still be mounted read-only. Fit Viewer refuses unwritable drives and does not remount them. |
| Hardware decoding | Uses the RideTube-derived Intel Media SDK decoder. Actual hardware-decoder support and resource behavior at 1440p on this vehicle remain unverified. Fit Viewer bounds SPS dimensions and estimated decode-surface plane storage; incompatible/no-output decodes stop with an error. |
| Wi-Fi / CarPlay | Manual association works according to owner reports. Automatic coexistence and recovery across vehicles are not established. |

Do not rely on Fit Viewer to configure the dashcam, preserve footage, or establish that the camera is recording correctly. Verify recording on the camera before, during, and after testing. Stop using the app if recording, OEM functions, resource usage, or head-unit stability degrades.

## Requirements

- A compatible **rooted iDrive 7 MGU** with MGU Store already installed. This repository does not provide rooting, firmware flashing, vehicle coding, or OEM camera modifications.
- The Store's renderer and platform prerequisites: `mgu-render` 0.6.11 or newer, `mgu-deploy` 0.7.0, and `mgu-python` 1.0.2, as declared in the packages.
- A FITCAMX camera reachable from the head unit over Wi-Fi and exposing the supported HTTP/XML and RTSP protocol. Support is not guaranteed for every FITCAMX chipset or firmware.
- Sufficient temporary storage and a supported H.264 stream/recording.

## Add Fit Viewer as an MGU Store source

In MGU Store's source settings, add **`jmwhelan/Fitviewer`** (or `https://github.com/jmwhelan/Fitviewer`) and select **Releases**. The dedicated [`catalog` release](https://github.com/jmwhelan/Fitviewer/releases/tag/catalog) lists both the app and its native helper, with dependencies, ID7 compatibility, sizes, and SHA-256 hashes. Adding this source exposes experimental 0.4.17 builds; it does not make them a stable release or install them without your action.

For an HTTPS catalog source, use:

```text
https://github.com/jmwhelan/Fitviewer/releases/download/catalog/catalog.json
```

Developers can instead select **branch `main`**. Its root [`mgu-repo.json`](mgu-repo.json) builds the app offline on the head unit with Node 8/Python 3.12 and installs the committed prebuilt helper. No compiler, npm download, or proprietary SDK in the repository is needed. Installation downloads still need connectivity. Do not select **Tags** for `v0.4.9`: that earlier tag predates the Store repository manifest. Prereleases alone are skipped by normal Store release discovery, which is why the separate catalog is provided.

Use one source/channel for an installation, rather than installing duplicate copies from several origins. Fit Viewer currently requires its original app ID for helper authentication; a branch build deliberately refuses an automatically renamed duplicate. See [MGU Store deployment](docs/mgu-store-deployment.md) for publishing, validation, and regeneration instructions.

## Download and install

Use the matching app/helper files from the [0.4.17 prerelease](https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.17), or check [all releases](https://github.com/jmwhelan/Fitviewer/releases).

1. Review the known limitations above and the [vehicle test plan](docs/vehicle-test-plan.md). Installation is a manual owner decision; test parked with safe power conditions.
2. Download `fitviewer-usb-0.4.17.zip` and extract it to the root of a USB drive already supported by MGU Store. Preserve this layout:

   ```text
   mgu-repo/
     fitviewer/
       catalog.json
       fitviewer_dashcam@0.4.17.tgz
       fitviewer-local@0.4.17.tgz
   ```

3. Open **MGU Store → USB** and install/update **both Fit Viewer and Fit Viewer local playback** to the same version. A pending helper update may complete after the next normal head-unit start; follow the Store's own prompts.
4. Connect the MGU to the camera Wi-Fi manually using the existing Store networking interface. Do not disconnect unrelated networks or change routes as an automatic troubleshooting step.
5. Open Fit Viewer. Start with Settings camera information and the local test clip, then test Live and an older completed recording.

If downloading individual assets, keep `catalog.json` and both `.tgz` files together. The catalog contains sizes and SHA-256 hashes; do not mix artifacts from different releases. Do not copy helper binaries into system directories manually.

Uninstall through MGU Store using the separate Fit Viewer components. This project does not authorize modifying OEM services or the original RideTube app.

## Basic use

### Live

Select **Live → Play**. Fit Viewer discovers the RTSP endpoint, checks that H.264 is advertised, confirms camera recording, and starts its local decoder. Stop terminates the preview and hides the video surface.

The **View** button cycles Front, Rear, Dual, then Front again. The first request selects Front because the initial camera layout is unknown. Recording must be confirmed before and after the change. Unsupported commands, uncertain responses, or inactive recording leave playback stopped. Switching performs no recording-stop, movie-mode, or preview-control fallback.

### Recordings

Opening Recordings automatically reads the SD-card listing. Select an older completed clip to start playback immediately; Refresh remains available for retrying or updating the list. Playback reads it directly over HTTP and prepares temporary decoder input. Pause/resume is available for recordings. HTTP byte-range support can be necessary for MP4/MOV metadata stored at the end of the file; a camera without usable range support may fail to open progressively. A currently recording or unfinished file may also fail.

There is no recording deletion, formatting, firmware-update, or video-export feature. USB export currently exports diagnostic text only.

### Camera addresses

The default HTTP API is `http://192.168.1.254/`. Blank recording/stream overrides retain automatic discovery and same-camera defaults. The fixed RTSP fallback is `rtsp://192.168.1.254/xxx.mov`; the app tries the camera's advertised endpoint first.

Changing an address does not add support for another camera protocol or codec. Changes stop active playback. Addresses must use IPv4 and cannot contain login information, query strings, or fragments.

### Logs and troubleshooting

Open **Settings → Logs** after reproducing a failure. Record the exact message, elapsed time, app/helper versions, selected mode, and whether recording remained active. A read-only USB message means the drive is readable but cannot receive an exported log; Fit Viewer will not change its mount permissions.

Private diagnostics retain at most 200 sanitized events within a 128 KiB bound. Exports exclude camera URLs, network names, passwords, recording names/paths, and footage. Inspect any additional system logs or screenshots yourself before sharing them in an issue.

## Source layout

| Path | Purpose |
| --- | --- |
| `apps/fitviewer_dashcam/` | Fit Viewer UI, camera HTTP/XML client, settings, visibility, diagnostics, and controller handling. |
| `native/fitviewer-local/` | Authenticated playback broker, media acquisition/demuxing, Wi-Fi helper, USB log helper, and service units. |
| `native/ytdec/` | RideTube-derived decoder, index format, MGVF shared-memory output, ABI checks, and native tests. |
| `kit/` | Upstream application/runtime/build kit. |
| `tools/test_fitviewer*` | Host and isolated Linux regression fixtures. |
| `tools/fitviewer_package.py` | App/helper packaging and offline USB catalog. |
| `docs/` | Source audit, evidence/status, and manual vehicle acceptance steps. |
| `apps/jap_ridetube/`, `native/jap-ridetube-d/` | Retained upstream RideTube source/history; not the Fit Viewer app or helper. |

The original upstream introduction is preserved in [README.ridetube.md](README.ridetube.md). [README.zh-CN.md](README.zh-CN.md) is also an upstream RideTube document, not a Fit Viewer translation.

## Development and tests

The development host is macOS; native deployment binaries target **x86-64 Linux**, not macOS. Use the pinned Docker toolchain on both Intel and Apple Silicon hosts. The app must remain compatible with the MGU's Node 8 runtime; using a newer Node version on the host does not establish runtime compatibility.

Prerequisites: Git, Node/npm, Python 3, a C++ compiler, Docker with `linux/amd64` support, and FFmpeg/ffprobe with `libx264` for synthetic samples. Build downloads require internet; normal camera operation does not.

```sh
git clone https://github.com/jmwhelan/Fitviewer.git
cd Fitviewer
npm ci
npm test
python3 -B tools/test_fitviewer_broker.py
python3 -B tools/test_fitviewer_wifi.py
python3 -B tools/test_fitviewer_log_export.py
make -C native/ytdec test
```

For packaging, keep the pinned MGU Store checkout beside this repository:

```sh
git clone https://github.com/robertnisipeanu/mgu-store.git ../mgu-store
git -C ../mgu-store checkout 5a4d953a057a1646b26b79e5b5e2a5114a5d8660
make -C native/ytdec fitviewer-target
make -C native/fitviewer-local target
python3 tools/test_fitviewer_resolution.py
make -C native/fitviewer-local test-window
make -C native/fitviewer-local test-diagnostic
python3 -B tools/test_fitviewer_cache_stream.py
python3 tools/fitviewer_package.py
node tools/test_fitviewer_release.js
```

The packaging tool builds the app with `--without-sdk`; proprietary BMW SDK binaries are not supplied. On macOS, Docker must be permitted to mount the checkout and build paths. The FFmpeg recipe pins 7.1.5 and verifies its source SHA-256. Native build targets check target ABI/imports; GPU execution still needs real hardware.

Outputs go into ignored `dist/`, including the USB ZIP and `mgu-repo/fitviewer/` catalog. Local build/dependency directories are intentionally not tracked. Distributed FFmpeg source accompanies releases so the static media reader can be rebuilt/relinked with modified libraries.

See [docs/STATUS.md](docs/STATUS.md) for the pinned Node 8 commands, recorded results, and isolated Linux playback/RTSP simulations. See [docs/vehicle-test-plan.md](docs/vehicle-test-plan.md) for synthetic sample preparation and manual acceptance. Do not infer on-car success from host, cross-build, or simulated-camera tests.

## Roadmap and contributions

The immediate work is to verify sustained Live playback, progressive playback on the actual camera, view mapping, recording continuity, and touch/rotary behavior. Authoritative Park/state gating must be restored and audited before a general-use release. Further work includes recovery behavior, vehicle validation of consumed-data reclamation, and eventual video export.

Bug reports should include reproducible steps, exact sanitized errors, firmware/codec details if known, and whether the test was on a host, simulator, or real MGU. Do not post passwords, private footage, raw personal camera paths, or proprietary BMW files. Changes should include relevant error/cancellation/cleanup checks and update the evidence in `docs/STATUS.md`.

Per-error GitHub reporting now has a host-tested source implementation: public preview/consent, private saved reports, device enrollment and a Cloudflare/GitHub App backend. Version 0.4.12 enables reporting at the owner’s explicit request despite measured cold authentication CPU spikes. One live synthetic issue and duplicate/status checks passed; cold authentication reached 14 ms against the target 10 ms budget and may cause intermittent failures. From 0.4.22, the service accepts anonymous submissions under its global limits. See [live acceptance results](docs/reporting/acceptance-2026-12-04.md), [setup and remaining acceptance gates](docs/reporting/setup.md) and the [reporting implementation plan](docs/issue-reporting-plan.md).

## License and credits

Fit Viewer is **GPL-3.0-or-later**, building on RideTube by JustAnotherPU and the credited decoder/application-kit contributors. Existing copyrights remain with their respective owners. See [LICENSE](LICENSE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES), and the pinned revisions in [docs/upstream.md](docs/upstream.md).

Components retain their own licenses, including the MIT app kit and Intel API headers, LGPL FFmpeg libraries, Blue Oak XML parser, and specifically marked MPL files. FitCamX Gen5W is a protocol/workflow reference only; its AGPL implementation is not copied into Fit Viewer. Proprietary BMW SDK/player libraries are not redistributed.

When redistributing compiled builds, retain license notices and provide matching corresponding source and the build/relink material required by the applicable licenses. The repository's retained upstream code and build tools are included for attribution and reproducibility; they do not make this an official BMW or FITCAMX product.


Version 0.4.23 starts Fit Viewer’s silent playback clock inside the decoder and limits recording read-ahead to two seconds beyond displayed frames. A held/paused frame no longer lets recording reads accumulate by wall time. Failure reports now retain bounded frame counts, playback/display position and allocated cache measurements. This addresses verified held-frame/backpressure paths; the exact cause of the owner’s issue #3 and sustained hardware playback still need the parked retest.

## Anonymous error reporting

From version 0.4.22, no enrollment, pairing approval, GitHub account or sign-in is required. Open an error in **Settings → Logs**, optionally browse the public preview, then explicitly choose **Approve and send public issue** or **Approve and save for later**. Internet is needed to send or check status. Nothing uploads on startup, and reporting never changes Wi-Fi automatically.

Saved reports keep their original IDs across the upgrade. Obsolete local pairing credentials are removed. If a send has an uncertain outcome, check its saved status; do not generate another report. Issues are public in jmwhelan/Fitviewer. Strict sanitized payload validation, duplicate protection, a shared twenty-new-reports-per-day cap and forty requests/minute remain enforced. GitHub posting credentials stay on the server.


Version 0.4.24 fixes a reproduced recording playback deadlock behind issue #4: after a decode/IO delay, audio-clock catch-up could discard every buffered picture while the producer waited for a displayed frame. Silent recording/sample playback now retains late pictures and re-anchors at presentation. Live and RideTube audio-clock behavior remain unchanged. Native tests reproduce failure before the fix and verify recovery afterward; actual MGU acceptance remains separate.


Version 0.4.25 shows the connected Wi-Fi name in the left menu, refreshes that read-only status while the menu is visible, and returns successful recording-list refreshes to the newest page. Separated filename dates and equal-time ordering are handled consistently for cached and fresh lists. Issue Send/Save is available from the first preview page; browsing every page is optional and publication still requires an explicit Send.
