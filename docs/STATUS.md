# Fit Viewer status

Updated 2026-12-01. See [upstream.md](upstream.md) for source revisions and interface details.

| Milestone | Status | Evidence or next condition |
| --- | --- | --- |
| A — source audit and decoder baseline | HOST PASS | Four pinned references, interface map, license inventory, host tests and Docker target check recorded below. |
| B — camera HTTP from MGU app/service | IN PROGRESS | On-car install, app-context HTTP and camera model display passed with 0.1.2. Disconnect/reconnect behavior, coexistence and uninstall await [owner confirmation](gate-b.md). |
| C — local clip and renderer | RENDERING DEVICE PASS | The owner's 0.2.1 photo shows the bundled clip rendering on the BMW. Controls, exit, cleanup and coexistence are still open. |
| D — parked live preview | HOST AND SIMULATION PASS, BMW DEFERRED | 0.3.0 receives H.264 over RTSP/TCP and stops when its recording proof expires. Real preview and continuous recording are unverified. |
| E — clips from the camera | HOST AND SIMULATION PASS, BMW DEFERRED | 0.3.0 browses and plays supported H.264 recordings while parked. Real list, codec, download and playback checks are deferred. |
| In-app Wi-Fi | HOST AND SIMULATION PASS, BMW PENDING | 0.3.1 pairs the saved dashcam Wi-Fi and switches to it or back on explicit request while parked. Real handover and wireless projection coexistence remain unverified. |
| In-app passenger viewing | HOST AND SIMULATION PASS, BMW DEFERRED | 0.3.2 adds a session-only setting on iDrive for live preview, recording browsing and playback. It starts Off each time Fit Viewer opens. |
| 0.3.3 playback follow-up | HOST AND SIMULATION PASS, BMW PENDING | Owner confirmed the helper disconnected after choosing a recording. Live preview separately failed during stream discovery. |
| 0.3.4 navigation and discovery | HOST AND SIMULATION PASS, BMW PENDING | Passenger consent survives simulated iDrive screen transitions. A broader read-only fallback handles bounded unusable camera address replies. |
| 0.3.5 temporary media storage | HOST AND SIMULATION PASS, BMW PENDING | Both on-car attempts reached the helper and reported storage unavailable. Both paths pass in Linux with the old storage deliberately blocked. |

## Reproduce the baseline

Mac mini with Apple M4 Pro (arm64), macOS 27.3 and Docker Desktop engine/CLI 29.9.3. Use sibling checkout `~/Development/ridetube-upstream` at `3aa3667ee1e3d3543cb69e4885b1dc6fd28632b2`.

```sh
cd "$HOME/Development/ridetube-upstream"
git rev-parse HEAD
docker version --format '{{.Client.Version}} / {{.Server.Version}}'
docker run --rm --platform linux/amd64 ubuntu:18.04 uname -m
make -C native/ytdec test
make -C native/ytdec target
file native/ytdec/build/target/ytdec
node kit/tools/test_parked.js
git status --short
```

For a Docker mount error involving macOS's temp directory, the decoder README gives a workaround: create a directory in the home folder and set `TMPDIR` to that directory for the target command.

| Check | Result |
| --- | --- |
| Docker engine | Independently checked in the setup session, `29.9.3 / 29.9.3`. The owner reported completing the AMD64 smoke test and initial decoder build. |
| `make -C native/ytdec test` | Reran on 2026-11-29. NAL reader and fake-decoder player tests passed, including index parsing, MGVF/I420, VP9 index handling and partial-file EOF behavior. |
| `make -C native/ytdec target` | Reran on 2026-11-29. Docker invoked the target in its AMD64 image successfully and reused the existing artifact. This was an incremental check. |
| `file native/ytdec/build/target/ytdec` | Independently verified an x86-64 Linux ELF PIE with interpreter `/lib/ld-linux-x86-64.so.2`, Build ID `182fd5efddbe93f27de1556f658e00823ed94463`. |
| `node kit/tools/test_parked.js` | Passed with `parked: OK` on macOS. |
| Upstream worktree | `git status --short` produced no output after the checks. |

Full RideTube app, service package and release staging were outside this decoder check. Fit Viewer's Gate B package uses the Store's documented donor provisioning on the unit, so its host build runs without a local BMW SDK.

## Gate B host evidence

- The local `fit-viewer` branch is based on pinned RideTube. The ID7 package is `fitviewer_dashcam@0.1.0`. Its connection check runs in the app process. This phase needs neither a system service nor a renderer.
- `npm ci --ignore-scripts --no-fund` installed the pinned sax parser and reported zero known vulnerabilities at the time of the check.
- `npm test` passed on macOS with Node 24.19.0. It covers the fixed `3504` and `3015` requests, XML reply shapes, oversized/malformed replies, redirects, disconnect, timeout, cancellation, unsafe paths and stale screen updates.
- `python3 tools/fitviewer_package.py` built and inspected the offline catalog and archive. `node tools/test_fitviewer.js dist/fitviewer_dashcam/source/javascript` passed against the staged app files.
- The pinned MGU Store catalog parser accepted the staged USB catalog. A repeat build produced the same archive SHA-256, `12c1e3592d587a2c3711cc7e2119e30c759219550f9f4b2ab929e2f7026dc454`.
- The same staged-app tests passed in a network-isolated Linux AMD64 container with Node 8.16.2. The [Gate B guide](gate-b.md) has the reproducible commands and expected vehicle results.

## Gate B device evidence

The owner's photo shows the 0.1.0 app running on iDrive 7. After **Check camera**, the UI displayed “Camera unreachable. Check the Wi-Fi connection and retry.” The code maps that message to a request/response network error. The exact socket error and MGU Store Wi-Fi state at the time are unknown.

The pinned MGU Store installer registers an app UID for the uplink if its package manifest sets `mguInternet: true`. The 0.1.0 manifest lacked this declaration. The 0.1.1 archive includes the flag, verified by extracting `package/package.json`. This is the Store's per-app route for reaching the selected Wi-Fi network, including the camera's local subnet. Fit Viewer continues to request the configured camera address directly. 0.1.1 also displays allowlisted socket error codes to help interpret the next vehicle result.

The 0.1.1 host tests passed with Node 24.19.0, and the staged package tests passed with Linux AMD64 Node 8.16.2. The pinned MGU Store parser accepted the updated catalog and its recorded SHA-256 matched the archive.

The owner's follow-up photo shows “Camera replied but rejected the information request.” This screen state requires an HTTP 200 response and a parsed camera `Function` reply with nonzero `Status` on the `3504` request. App-context HTTP reachability is verified. The exact camera status and model/firmware fields are still unknown.

Version 0.1.2 tries `3012` on a camera protocol rejection of `3504`, with a single five-second budget across both requests. A reported `String` on the alternate query can populate the model. Firmware requires an explicit firmware/version field.

The 0.1.2 host and staged Linux AMD64 Node 8.16.2 tests passed, including fallback success, rejection, timeout, cancellation and the reachable-without-details screen. The pinned MGU Store parser accepted the 0.1.2 catalog and its recorded SHA-256 matched the archive.

The owner's 0.1.2 photo shows “Camera reachable” and the model label `TY675SLA307A..20240902` as displayed on iDrive. This passes the connected camera check from the installed app. No separate firmware value was shown. The photo does not identify which request supplied the string or establish the meaning of its suffix.

Remaining Gate B checks are the disconnected result, recovery after reconnecting, RideTube and normal iDrive coexistence, and removal of only the Fit Viewer app. Gate C starts with verifying a reliable parked-state interface for local clip playback.

## Local playback preparation

The [grouped vehicle test plan](vehicle-test-plan.md) gives host commands and combines the remaining owner checks where practical. The Mac prepared a 72-frame 640×360 H.264 sample using RideTube's demuxer. Upstream MGYI validation passed and FFmpeg decoded identical pixels from the original MP4 and the generated Annex-B stream. The existing decoder host suite passed, including the added generated-sample check with a fake decoder.

`make -C native/ytdec fitviewer-target target` cross-built both Linux x86-64 variants. The upstream ABI and 23 import checks passed for each. Binary string checks confirmed `/dev/shm/mgu-video-fitviewer` for Fit Viewer and `/dev/shm/mgu-video-ridetube` for the RideTube variant.

The documented gear field combines Neutral and Park, and the pinned simulator's separate selector-stage field is an unverified lead. No playback permission is inferred from either. Gate C still needs an authoritative parked-state source and owner-observed GPU/renderer behavior on the BMW.

The 0.1.3 **Vehicle signals** screen observes selector stage, gear and speed with sample age. It starts subscriptions only while shown and focused and closes them when leaving or shutting down. The package guard verified the gearbox subscription and speed read/subscribe flags without write permissions on those interfaces. Mock tests passed on the Mac and staged Linux AMD64 Node 8.16.2, including waiting/invalid data, provider loss, focus changes and cleanup. The [next parked session](vehicle-test-plan.md#next-parked-session) will establish what this BMW actually reports.

The 0.1.3 on-car photo shows “Selector stage: waiting for data,” “Gear: waiting for data,” and “Speed: 0.00 km/h (18s ago).” The photo proves the app received a speed sample, with no usable Park evidence in that session. 0.1.4 observes `DataPowerTrain2.statusGearSelectionDrive` independently and polls the existing speed getter while the screen is active. The alternate selector field and its freshness on this BMW still need verification. The photo did not provide a Gate B disconnect/reconnect result.

0.1.4 passed the Mac and staged AMD64 Node 8.16.2 tests, including alternate-feed display, polling deduplication, and suppression of reads and notifications after shutdown. The pinned Store catalog parser accepted the catalog, the archive hash matched, and the new powertrain access was verified as subscription-only.

The owner's 0.1.4 on-car photo shows “Powertrain selector: P (0s ago)” and “Speed: 0.00 km/h (1s ago).” Both original gearbox rows still show “waiting for data.” This confirms the alternate selector feed can report a distinct `P` to Fit Viewer on this BMW. The ages measure receipt by the app. One snapshot leaves recurrence and provider-loss behavior unverified, so Gate C remains open.

## Gate C 0.2.0 host evidence

- Fit Viewer requires recurring, recent `P` notifications and exact zero-speed readings from available providers before it offers the local sample. The app drops the video on missing evidence, lost focus or visibility, renderer/connection loss, or shutdown. The playback helper authenticates the app's local connection, drops privileges and limits itself to a bundled three-second silent clip. It stops the decoder when the app disconnects, confirmation expires or the session reaches its time limit.
- `npm test` passed on macOS Node 24.19.0. The same tests passed against the staged build in Linux AMD64 Node 8.16.2, including pending reads across provider loss, stale signals, and video detachment. `python3 tools/test_fitviewer_broker.py` passed three tests using a simulated decoder, including heartbeat expiry, disconnect and blanking the frame visible through a held file descriptor.
- `node kit/tools/test_runtime.js`, `node kit/tools/test_life.js` and `node kit/tools/test_parked.js` passed. The shared runtime suite skipped its packaged RideTube translation fixture, which is unrelated to Fit Viewer.
- `python3 tools/fitviewer_package.py` staged `dist/fitviewer-gate-c-usb`. FFmpeg matched decoded sample pixels. The pinned Store's catalog and artifact validators accepted both packages, and the archives matched the catalog's sizes and SHA-256 hashes. The [parked test plan](vehicle-test-plan.md) lists the build commands and USB files.
- BMW acceptance remains manual. Verify recurring Park evidence, helper startup and permission behavior, hardware rendering and screen exit while parked. Combine that session with Gate B camera recovery and coexistence. Hold live integration until the local clip plays on the BMW.

## Gate C USB retry with 0.2.1

The owner's photo shows MGU Store found the 0.2.0 catalog on USB, reported “download does not match the catalog (size or sha256),” and still listed 0.1.4 installed. The Mac's final 0.2.0 catalog matches its two archives. The app archive was rebuilt under the same 0.2.0 filename during the prior development session. Mixed build files could explain the error, and the physical USB copy was unavailable for inspection.

- 0.2.1 keeps Gate C's playback code and publishes the app and helper with new archive names in `dist/fitviewer-gate-c-usb-0.2.1.zip`. The packager refuses to replace a published USB release with different bytes under the same version.
- The pinned Store USB reader discovered the extracted ZIP on simulated USB and returned the published size and SHA-256 for both entries. A same-size modified archive failed the checksum comparison. A separate packager check refused changed bytes and preserved the published release. Two rebuilds yielded the same ZIP SHA-256. `unzip -t`, the Mac app and broker tests, and the staged Linux AMD64 Node 8.16.2 app tests passed.
- Owner verification on the BMW is pending. The 0.2.1 [parked test plan](vehicle-test-plan.md) includes the updated USB instructions.

## BMW local playback and 0.2.2 camera checks

The owner's photo after the 0.2.1 update shows the test pattern with its embedded timestamp and the **Playing local test clip** status. This demonstrates the bundled AVC input path, decoder output and renderer attachment on the BMW. The photo captures one point in playback. Full playback, pause/resume, stop, exit, behavior after signal loss, resource cleanup, decoder logs and RideTube coexistence remain unobserved on the BMW.

- **Camera checks** uses the same Park and zero-speed evidence as the local player. It queries the stream address with `2019`, validates the same-camera RTSP endpoint and requests only `DESCRIBE`. It also requests `3015` and shows the number of validated SD entries. Neither check displays or stores clip names or changes camera settings. Park or screen loss cancels requests and clears the rows.
- `npm test` passed on Mac Node 24.19.0 and against the staged 0.2.2 app in Linux AMD64 Node 8.16.2. Fake-camera tests check accepted and rejected endpoints, H.264 and H.265 announcements, truncated/oversized metadata handling, cancellation, exact request methods and the screen's Park lockout. The existing Python broker tests also passed.
- `python3 tools/fitviewer_package.py`, ZIP integrity checks, and the pinned Store USB reader verified `dist/fitviewer-gate-c-usb-0.2.2.zip`. Its playback helper is byte-identical to the 0.2.1 package.
- The next on-car evidence is the exact **Live format** and **SD recordings** output. `DESCRIBE` can describe an idle server and cannot establish either media delivery or uninterrupted recording. FITCAMX support reports that Wi-Fi use can pause recording, so a future preview still needs a controlled continuity check on this camera. [FITCAMX recording support](https://support.fitcamx.com/hc/en-us/articles/25981104923931-Why-does-it-sometimes-miss-lose-parts-of-the-video)

## 0.3.0 playback candidate

- The recording browser paginates validated SD entries and drops the listing on Park or visibility loss. The authenticated playback helper changes permanently to the Fit Viewer UID and opens the GPU with the `video` group. The decoder uses a new Fit Viewer frame path so 0.2.x rollback can keep its permissions and files.
- For recordings, the worker downloads a single selected MP4, MOV or MPEG-TS file from the camera without redirects. It checks available space and caps acquisition and the prepared video at 256 MiB each. The broker clears the frame and its temporary directory when the session ends. The stream reader supports silent H.264 up to 1920×1080 at 60 fps.
- Live preview checks the advertised codec first and uses RTSP interleaved over TCP. It waits for active recording in the camera's `3014` status, rechecks during preview and tracks freshness independently in the broker. Missing, inactive or stale confirmation shuts down preview. It performs no camera recording-control commands. Sessions are limited by fresh Park and app heartbeats, available space and time.
- `npm test`, `python3 tools/test_fitviewer_broker.py`, `make -C native/ytdec test` and the Docker native ABI checks cover the host logic and executable format. Synthetic H.264 MP4 and MPEG-TS each produced 72 valid records and matched decoded pixel hashes. An isolated simulated RTSP server verified the native TCP handshake and live index publication. The [vehicle test plan](vehicle-test-plan.md) records the deferred BMW checks.
- The staged app passed in Node 8.16.2. `python3 tools/fitviewer_package.py` built the 0.3.0 USB ZIP and the pinned Store USB reader and artifact validator accepted both archives after extraction, including their catalog hashes. The owner deferred real-camera testing, so 0.3.0 is an installation candidate with host and simulation results.

## 0.3.1 in-app Wi-Fi

- The Wi-Fi screen binds the currently connected, saved network after a successful camera identity check. The local helper requires Fit Viewer's UID and fresh Park evidence before issuing a saved-network join. It checks the current Wi-Fi before accepting a switch or return. The paired name persists in app data. The return network is held by the helper for the current head-unit session.
- `npm test`, `python3 tools/test_fitviewer_wifi.py` and `python3 tools/test_fitviewer_broker.py` passed. The tests cover explicit switch and return, stale Park evidence, third-network changes, unsupported requests, reported projection and recovery after a missing acknowledgement. The staged app suite passed under Node 8.16.2.
- An isolated Linux AMD64 Python 3.12 simulation exercised the service launch through an inherited listening descriptor, the real peer UID check and the two exact joins sent to a simulated root-only uplink. To repeat it from the project root:

  ```sh
  docker run --rm --platform linux/amd64 --network none \
    -v "$PWD/native/fitviewer-local:/code:ro" \
    -v "$PWD/tools/test_fitviewer_wifi_linux.py:/test.py:ro" \
    python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 \
    python3 /test.py
  ```

- `python3 tools/fitviewer_package.py` built `dist/fitviewer-usb-0.3.1.zip`. ZIP integrity, the pinned MGU Store USB reader, both artifact validators and both catalog hashes passed. The real BMW check is in the [vehicle test plan](vehicle-test-plan.md).

## 0.3.2 in-app passenger viewing

The BMW app grants permission only after **Enable for this session**. The app clears it on exit, relaunch, shutdown or **Turn off**. The playback helper checks and expires the permission independently. Default viewing, Wi-Fi switching and parked diagnostics still use the Park check. The viewer continues to respect iDrive and renderer visibility.

- `npm test` passed on host Node 24. The same suite passed against the packaged scripts on Docker Node 8.16.2. Simulated tests cover explicit enablement, foreground visibility, reset at reopen, playback permission changes, and cancellation of recording-list requests.
- `python3 tools/test_fitviewer_broker.py` and `python3 tools/test_fitviewer_wifi.py` passed. Simulated playback expires when renewals stop and closes if the permission changes. Passenger permission cannot satisfy the Wi-Fi helper's Park check.
- `python3 tools/fitviewer_package.py` built `dist/fitviewer-usb-0.3.2.zip`. ZIP integrity, MGU Store USB discovery, catalog byte counts and SHA-256 hashes, and both artifact validators passed on the host.
- BMW testing is deferred. The [vehicle test plan](vehicle-test-plan.md) groups the parked UI check with the remaining camera and connectivity checks.

## 0.3.3 playback and live preview follow-up

- The owner's photos showed **Live stream information unavailable** and **Local playback service disconnected**. The second occurred after choosing an SD recording, which establishes that Fit Viewer reached the listing. It leaves the exact helper failure and actual live-stream response unconfirmed.
- The 0.3.2 broker accessed camera storage before it could answer any playback request. An inaccessible app-data directory could terminate the helper at startup. The broker now opens storage only for camera media, after authorization, and returns a storage error if preparation fails. The app distinguishes a missing, inactive or inaccessible helper from an early or mid-playback disconnect.
- The camera's reported live URL is still tried first. The app now issues a bounded, read-only RTSP `DESCRIBE` to `/xxx.mov` on the same camera if the address command is rejected or returns no URL. The player shows whether the address request or RTSP format check failed and reports an advertised unsupported codec. Preview retains its recording confirmation requirement. See the [pinned protocol evidence](upstream.md#read-only-camera-protocol).
- Host Node and packaged Linux Node 8.16.2 tests passed. The playback broker and Wi-Fi host tests passed. The Linux fixture passed real peer-UID authentication, sample playback with inaccessible camera storage, and supported H.264 clip download and demux against a simulated camera with the real media job and a stand-in decoder. Generate the H.264 MP4 using the [host test steps](vehicle-test-plan.md#gate-c-host-preparation). Run from the project root:

  ```sh
  docker run --rm --platform linux/amd64 --network none --cap-add NET_ADMIN \
    -v "$PWD:/workspace:ro" \
    python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 \
    python3 /workspace/tools/test_fitviewer_playback_linux.py /workspace/native/fitviewer-local/broker.py \
    /workspace/native/fitviewer-local/build/fitviewer-media /workspace/native/fitviewer-local/build/media-tests/recording.mp4
  ```

- `python3 tools/fitviewer_package.py` built `dist/fitviewer-usb-0.3.3.zip`. ZIP integrity and the pinned MGU Store USB reader, artifact sizes, hashes, and both artifact validators passed. The [parked retest](vehicle-test-plan.md#playback-and-live-preview-with-fit-viewer-033) checks both symptoms in one session.

## 0.3.4 recording navigation and live discovery

- The owner reported the Park wait message after enabling Passenger viewing and selecting a recording. The existing controller revoked consent on an empty iDrive stack event or immediate visibility loss. The fix uses confirmed screen visibility, suspends playback immediately when hidden, and clears consent after two seconds out of the app or immediately on a new entry, explicit turn-off or shutdown. The selected recording survives brief visibility changes. The player displays active passenger permission.
- Live preview displayed the generic camera address error, which still left several possible reply types. The fixed same-camera RTSP probe now covers unrecognized bounded XML and HTTP 404, 405 and 501 in addition to the existing cases. Unsafe advertised URLs, redirects and connection errors are still rejected. Codec and recording checks still apply.
- `npm test` passed, including a simulated empty stack and visibility handoff from Passenger viewing through Recordings to the real player controller with no Park readings. It verifies the recording path in the helper request, immediate disconnect on visibility loss, reset at launch and reset on sustained exit. HTTP fixtures check malformed and unsupported replies, redirect refusal, and same-camera enforcement. The packaged Node 8.16.2 suite and the host broker and Wi-Fi suites passed.
- `python3 tools/fitviewer_package.py` generated the 0.3.4 USB bundle. The included playback helper is byte-identical to the existing 0.3.3 archive. The [parked BMW test](vehicle-test-plan.md#recording-navigation-and-live-discovery-with-fit-viewer-034) remains pending.

## 0.3.5 private temporary media storage

- Both owner photos showed **Camera video storage is unavailable**. The button layout identifies recording playback and live preview. Both calls reached the helper's shared cache preparation. Live preview had already passed stream discovery and the H.264 check. The photos do not specify whether ownership, access or another filesystem error prevented access to the old location.
- Fit Viewer provisions the fixed `/var/opt/fitviewer-local/media-cache/<app UID>` directory after authenticating the socket peer and before dropping privileges. The parent is root-owned and not listable by apps. The per-app directory is mode 0700. The service adds only `CAP_CHOWN` for this setup, and media work still runs as the unprivileged Fit Viewer UID. Normal session cleanup and existing size limits remain. The pinned MGU Store removes the tool root, including this directory, when the tool is uninstalled.
- Host app, broker and Wi-Fi tests passed. The Linux fixture above now runs both the real HTTP recording path and real RTSP media path against simulated camera feeds with the previous app-data path blocked. It verifies an unprivileged stand-in decoder receives prepared video from the new location, session media is cleaned, and a cache symlink is refused. It also verifies live preview fails closed when the mock camera cannot confirm recording.
- `python3 tools/fitviewer_package.py` built `dist/fitviewer-usb-0.3.5.zip`. The packaged Node 8 suite, ZIP integrity, Store discovery, catalog sizes and hashes, and both artifact validators passed. The [parked BMW check](vehicle-test-plan.md#temporary-video-storage-with-fit-viewer-035) is still pending.


## 0.3.6 temporary feature validation policy

Completed the interrupted implementation of plan commit `d4db41d`. The owner's latest plan and request to finish authorize this temporary exception to the older Park/passenger policy in AGENTS.md. Local playback, live preview, recording browsing/playback, camera diagnostics and explicit Wi-Fi actions no longer depend on gear, speed, vehicle-state freshness or passenger consent. The Passenger viewing screen and its session controller are removed. Vehicle signals remain available for diagnostics. Restoring eligibility checks requires the separate review described in IMPLEMENTATION_PLAN.md.

Playback still requires the visible, focused top screen, the active native renderer and the authenticated app UID. A bounded monotonic heartbeat replaces the old vehicle/passenger evidence in helper IPC; missing, future, malformed or expired leases terminate playback. Visibility/focus/renderer loss, helper disconnect and shutdown still detach video and stop the session. Recording confirmation, camera URL/path restrictions, storage quotas, least privilege, projection checks and explicit Wi-Fi join/return remain. Original RideTube and OEM services were not changed.

Validation completed on the host and in isolated Linux simulations; no BMW install or test was performed:

- `npm test`: passed on host Node 24.19.0. Updated tests exercise playback without vehicle evidence, codec refusal, pause/resume, recording pagination and selection, cancellation and late replies, explicit Wi-Fi actions, foreground/focus/top-screen eligibility, renderer loss, helper failure and shutdown.
- `python3 -B tools/test_fitviewer_broker.py`: 4 tests passed, including lifecycle subcases for absent/malformed/stale lease, silence, disconnect, non-Park/stale/unknown vehicle signals, media cleanup and recording confirmation loss.
- `python3 -B tools/test_fitviewer_wifi.py`: 5 tests passed, covering join/return without vehicle evidence, strict request fields, projection, saved networks, third-network changes, missing acknowledgements, relay rejection and peer UID refusal.
- `python3 tools/fitviewer_package.py`: generated both 0.3.6 archives and `dist/fitviewer-usb-0.3.6.zip`; synthetic sample MGYI validation and decoded pixel comparison passed. Native decoder/media binaries are unchanged from 0.3.5; no new native compile was required.
- Packaged scripts passed the full app suite on pinned Linux AMD64 Node 8.16.2 using the command below.
- The existing Linux Wi-Fi fixture passed socket activation, real peer UID authentication and exact explicit join/return. The playback fixture passed private storage provisioning/symlink refusal, real recording download and live RTSP media preparation against simulated cameras, using a stand-in decoder. The expected inaccessible-storage diagnostics are deliberate fixture cases.
- `node tools/test_fitviewer_release.js`: passed pinned Store USB discovery, catalog parsing, artifact sizes/SHA-256 and both installer archive validators. ZIP CRC integrity passed and the same validator passed against a temporary extraction of the ZIP. This host-only script loads installer definitions without invoking installer main.
- `git diff --check`: passed.

Reproduce the packaged runtime check from the project root:

```sh
docker run --rm --platform linux/amd64 --network none -v "$PWD:/w:ro" -w /w \
  node:8.16.2@sha256:850590ec023ab8579c059460f245f62f9fdd8a49eb9d5edbd2ec7fa956885ca5 \
  node tools/test_fitviewer.js dist/fitviewer_dashcam/source/javascript
```

The Linux Wi-Fi and playback Docker commands in the preceding status sections still apply with the updated fixture scripts. Expected terminal results are `Linux socket activation, peer UID, saved-network join and explicit return passed` and `Linux playback prepared recordings and live RTSP through the real media job with old storage blocked`.

Next gate: owner-approved parked BMW acceptance in [the 0.3.6 test steps](vehicle-test-plan.md#feature-validation-with-fit-viewer-036). Both app and helper must show 0.3.6 because the heartbeat protocol changed. Actual camera recording continuity, video rendering/hardware decoding, Wi-Fi recovery and OEM operation remain unverified on this version.


## 0.4.0 sidebar and editable camera addresses

The main canvas now has a vertical left menu with Live, Recordings and Settings, using camera, recordings-list and gear icons. The player defaults to Live but still waits for explicit Play. Settings groups camera addresses, Wi-Fi, camera checks/information, vehicle signals and the local test clip. Diagnostic/editor screens remain native HMI states. The existing kit owns one renderer canvas; a Fit Viewer adapter translates logical page visibility so leaving the player stops playback, leaving Recordings cancels the list, and returning from native Settings screens preserves the selected section. Native controls and the native recordings list remain available when renderer input routing is unavailable. No upstream kit, RideTube or OEM services were changed.

Camera addresses are stored atomically in mode-0600 `fitviewer-camera.json` under the app data directory. Settings exposes the HTTP API base, recording-download base, live RTSP override and RTSP fallback. Blank optional fields use the configured camera IP and discovery defaults. Validation rejects credentials, queries/fragments, traversal, encoded paths, invalid ports and cross-camera addresses. Addresses support IPv4 and plain HTTP/RTSP paths. The native HMI editor saves only confirmed text; cancellation preserves values. Invalid values and persistence failures preserve the working configuration. Changes cancel pending camera requests and stop playback. Camera protocol commands, codec limits and recording confirmation remain intact.

The authenticated helper passes the bounded configuration to its unprivileged media worker. The worker independently validates addresses and applies custom hosts/ports/path prefixes to downloads and recording-status checks. The native RTSP receiver's connect guard now accepts only the configured camera IPv4 rather than its previous fixed address; redirect/track connections to another host remain denied. The decoder is unchanged. The rebuilt media binary passed the existing target ABI check.

Audited/reused the pinned GPL MGU Store speller; source, copyright and license notes are in [upstream.md](upstream.md#040-sidebar-and-native-address-editing) and THIRD_PARTY_NOTICES.md. Native editor factory, initialization, availability, state and start waits are bounded. No proprietary player or BMW SDK code was copied.

Validation (host, cross-build and isolated simulation only):

- `npm test` passed on host Node 24.19.0 and pinned Linux AMD64 Node 8.16.2. It now runs protocol/screen regressions and `tools/test_fitviewer_ui.js`. New coverage uses the real kit Recorder, checks unique RHMI names, sidebar-to-recording playback, cancellation/late replies when changing pages, native recordings fallback, configuration persistence/reset/errors, direct RTSP override, custom HTTP API paths/fallback, confirmed/cancelled native editing and the exact camera configuration sent to playback IPC.
- `python3 -B tools/test_fitviewer_broker.py` and `python3 -B tools/test_fitviewer_wifi.py` each passed 5 tests. Configuration boundary cases include non-default IP/ports/paths and refusal of cross-camera addresses.
- `make -C native/fitviewer-local target` passed on the pinned Linux AMD64 toolchain, including `-Wall -Wextra -Werror` and the ABI validator (`build/fitviewer-media: ok`).
- The Linux playback fixture passed with a simulated camera at `192.168.8.1:8088`, API path `/api/` and recording prefix `/media/`. It exercised real HTTP recording preparation and live RTSP media preparation through the real service entry point with a stand-in decoder, plus cache provisioning/symlink refusal and recording confirmation. A first run caught the fixed native IP guard; the rebuilt receiver passed the rerun. Expected final output is `Linux configured-camera playback prepared recordings and live RTSP on custom IP, port and paths`.
- The standalone native RTSP fixture refused a different camera host and produced 71 indexed frames from its simulated TCP stream. It passed with the rebuilt binary.
- `python3 tools/fitviewer_package.py` built both 0.4.0 archives and `dist/fitviewer-usb-0.4.0.zip`; sample index validation and decoded pixel comparison passed. Both suites then passed against the final packaged scripts on Node 8.16.2.
- `node tools/test_fitviewer_release.js` passed Store USB discovery, catalog parsing, archive sizes/hashes and both installer validators. ZIP integrity and the same validator against the extracted ZIP passed. The initial, undelivered internal build is preserved under the ignored UI-preview directory; only the final bundle is offered for installation.
- Actual UI previews were generated and visually inspected for Live, Recordings and Settings. Run `mkdir -p dist/ui-preview-0.4.0` and `FITVIEWER_PREVIEW_DIR=dist/ui-preview-0.4.0 node tools/test_fitviewer_ui.js` to regenerate them from synthetic data. `git diff --check` passed.

Reproduce final packaged compatibility validation:

```sh
docker run --rm --platform linux/amd64 --network none -v "$PWD:/w:ro" -w /w \
  node:8.16.2@sha256:850590ec023ab8579c059460f245f62f9fdd8a49eb9d5edbd2ec7fa956885ca5 \
  sh -c 'node tools/test_fitviewer.js dist/fitviewer_dashcam/source/javascript && node tools/test_fitviewer_ui.js dist/fitviewer_dashcam/source/javascript'
```

The Linux playback command from 0.3.3 and the native RTSP command in the vehicle test plan use the updated fixtures and rebuilt media binary. Both use isolated Docker networking; the native RTSP fixture passes the expected camera IP to the new guarded CLI.

Next gate: [owner-approved parked 0.4.0 BMW acceptance](vehicle-test-plan.md#sidebar-and-camera-addresses-with-fit-viewer-040). Update both app and helper. No installation or vehicle configuration change was performed. Actual sidebar placement, touch/rotary navigation, editor behavior, video rendering, camera recording preservation and OEM operation remain unverified on this BMW.


## 0.4.1 playback heartbeat expiry follow-up

The owner's two BMW photos show the new sidebar and **Playback session expired. Select Play to retry.** in both selected-recording playback and Live. This confirms on-car sidebar rendering and a shared helper lease-expiry report; it does not establish when expiration occurred, a specific clock offset, camera connectivity at that moment or successful decoding.

Source inspection found that every app message carried an absolute `process.hrtime()` timestamp which the helper compared directly with Python's monotonic clock using an 800 ms window. This depends on clock origins/implementations agreeing and leaves limited scheduling tolerance. The exact on-car trigger remains unconfirmed. Version 0.4.1 removes that dependency: each socket starts a strictly increasing integer message sequence at 1, and the helper measures receipt-time expiry entirely with its own monotonic clock. The app still renews every 200 ms; 1.5 seconds without a valid message stops the session. The existing 2-second initial-message deadline, 610-second session maximum, bounded IPC, authenticated peer, recording checks, visibility/focus/renderer/disconnect shutdown and cleanup remain. Repeated, missing, noninteger, out-of-order or oversized sequence values fail closed. Deadline checks occur before processing queued messages, so an already expired session cannot be revived by a buffered heartbeat.

The helper now reports whether expiry is a heartbeat timeout, invalid protocol sequence or session time limit. The app displays distinct retry/update/session-limit messages. Both components must be 0.4.1 because the wire format changed. Native decoder and media binaries are byte-identical to 0.4.0; no native compile was needed. Camera settings and the sidebar are preserved.

Validation completed:

- `npm test` passed on host Node 24.19.0. Tests assert actual timer-generated heartbeats, strictly increasing per-socket sequences, absence of transmitted absolute timestamps, correct expiry messages, video detachment, renderer/visibility/IPC shutdown, and existing UI/protocol regressions.
- `python3 -B tools/test_fitviewer_broker.py`: 5 tests passed, including lifecycle subcases for arbitrary client clock values, 950 ms delivery delay (beyond the old 800 ms window), replay, invalid sequence values, heartbeat silence, disconnect, recording preparation and recording-confirmation loss. The longer run exposed an older host-only fixture assumption: this Mac's Python process clock origins differ. The fake camera proof is now explicitly aligned to the test broker's clock and waits for fake decoder startup before expiring. Production Linux recording confirmation is unchanged.
- `python3 -B tools/test_fitviewer_wifi.py`: 5 tests passed.
- The pinned isolated Linux playback fixture passed actual service entry/peer authentication, cache symlink refusal/private provisioning, real HTTP clip preparation and real RTSP preparation against a custom-IP simulated camera with a stand-in decoder. Expected final output remains `Linux configured-camera playback prepared recordings and live RTSP on custom IP, port and paths`.
- `python3 tools/fitviewer_package.py` built both 0.4.1 artifacts and `dist/fitviewer-usb-0.4.1.zip`; synthetic sample index and decoded-pixel validation passed.
- Both suites passed against the final staged scripts on Linux AMD64 Node 8.16.2. Reproduce with the Docker command from 0.4.0 above, using the same `dist/fitviewer_dashcam/source/javascript` staging directory after building 0.4.1.
- `node tools/test_fitviewer_release.js` passed pinned Store USB discovery, catalog parsing, sizes/hashes and both artifact validators. ZIP CRC integrity passed, and the validator passed against a temporary extraction. `git diff --check` passed.

Next gate: [owner-approved parked 0.4.1 retest](vehicle-test-plan.md#playback-heartbeat-retest-with-fit-viewer-041), starting with Settings → Local test clip, then one recording and Live with recording intact. Confirm both app and helper are 0.4.1. No on-car install/configuration change or successful on-device playback is claimed. If expiry persists, capture the new exact error text, mode and whether failure was immediate or after video appeared.


## 0.4.2 error logging and manual USB copy

Added Settings → Logs (also available under More settings), with persistent error logging On/Off, a paged recent-error viewer, an all-events filter, Clear stored logs, and manual Copy logs to USB. The Settings page's former Vehicle signals card is replaced by Logs; Vehicle signals remains under More settings. The updated Settings preview was rendered from the actual Recorder and visually inspected.

The app keeps at most 200 structured, allowlisted events in private mode-0600 `fitviewer-diagnostics.json`, bounded to 128 KiB on read. Writes are asynchronous, coalesced and atomic; heartbeat messages themselves are not logged. Playback/renderer/helper failures, heartbeat reasons, camera request failures, safe network errno/HTTP status, Wi-Fi/settings failures and selected lifecycle context are captured. Recording filenames/paths, URLs, network names, credentials, vehicle identifiers, raw exception text and footage are excluded. Logging defaults to On; Off persists and stops new event capture. Storage failures retain the session's in-memory events and show a warning. Old 0.4.1 failures are not retroactively imported from raw runtime/journal files.

The new socket-activated `fitviewer-logs` helper authenticates the app UID before reading a bounded request and independently sanitizes every exported event. It discovers existing block-backed filesystems directly under `/media`, checks device identity using held no-follow directory descriptors, and writes only uniquely named files under `FitViewer-logs`. It never takes arbitrary paths or commands, never overwrites existing log files and never deletes older USB copies. It rejects exports with insufficient space or ten existing matching files. One helper connection at a time serializes copies. Device disappearance, symlinks, permission errors and failed writes fail safely; normal write errors remove only the newly created partial file. Abrupt power/service termination can leave an unconfirmed partial copy, so the UI reports uncertainty when acknowledgement is lost.

The service has only `CAP_DAC_READ_SEARCH` for the private UID registry, no privilege to override filesystem writes or mount media. Systemd restricts system writes to `/media` and private temporary storage, AF_UNIX and eight seconds. The helper adds no mounting, permission changes, routing, OEM service changes, cloud upload or automatic export. Packaging/uninstall covers only the uniquely named helper files/units/socket; deliberate user-created USB copies remain on the drive.

Validation completed (host/simulation, not BMW USB acceptance):

- `npm test` passed on Node 24.19.0 and pinned Linux AMD64 Node 8.16.2. It now includes `tools/test_fitviewer_logs.js`: privacy filtering, bounded history, persistence/reload, disabled logging across startup, storage failures, clear/view/paging and explicit USB selection/success/failure. Playback controller tests assert captured renderer errors, helper errno and heartbeat reason.
- `python3 -B tools/test_fitviewer_log_export.py`: 8 tests passed with synthetic mount records and temporary folders. Cases cover sanitized output, unique copies/no overwrite, supported mounts, no USB/read-only/low space, quotas, replaced devices, symlink refusal, write failure/removal cleanup, invalid/oversized payloads, framing and UID rejection before reads.
- `python3 -B tools/test_fitviewer_broker.py` and `python3 -B tools/test_fitviewer_wifi.py`: 5 tests each passed. Existing playback heartbeat and Wi-Fi behavior are preserved.
- The isolated Linux log-helper fixture passed real SO_PEERCRED checks for the app and a foreign UID, a private MainApp registry owned by UID 12201, an effective capability set of only CAP_DAC_READ_SEARCH with no-new-privileges, sanitized output and removed-drive refusal. It uses synthetic mount metadata and a container directory in place of a physical USB filesystem; it does not prove MGU systemd mount behavior.
- `python3 tools/fitviewer_package.py` built the 0.4.2 app/tool archives and USB ZIP. Synthetic sample index/pixel checks passed. All three suites passed against the final packaged scripts on Node 8.16.2. Native decoder/media binaries are byte-identical to 0.4.1.
- `node tools/test_fitviewer_release.js` passed pinned Store discovery, catalog sizes/hashes and both installer validators, including the new helper files and units. ZIP CRC integrity and the validator against the extracted ZIP passed. `git diff --check` passed.

Reproduce the Linux USB-helper fixture:

```sh
docker run --rm --platform linux/amd64 --network none --cap-add DAC_READ_SEARCH \
  -v "$PWD:/workspace:ro" \
  python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 \
  python3 /workspace/tools/test_fitviewer_logs_linux.py
```

Expected: `Linux log helper passed real peer UID checks, read-only capability boundary, sanitized copy and removed-drive refusal`.

For final packaged Node 8 validation, use the pinned Node Docker image and mount/working directory from 0.4.0 above, then run all three commands in sequence: `node tools/test_fitviewer.js dist/fitviewer_dashcam/source/javascript`, `node tools/test_fitviewer_ui.js dist/fitviewer_dashcam/source/javascript`, `node tools/test_fitviewer_logs.js dist/fitviewer_dashcam/source/javascript`.

Next gate: [owner-approved parked log/USB test](vehicle-test-plan.md#error-logs-and-usb-copy-with-fit-viewer-042). Update both app and helper. Actual USB ownership, supported filesystem/mount location, systemd write access, UI readability and playback/OEM coexistence need the vehicle check. No BMW install, USB write or vehicle configuration change was performed by the agent.


## 0.4.3 recording failure diagnostics and first live-video evidence

Owner evidence: a BMW photo shows FITCAMX video inside Fit Viewer's Live pane. This confirms on-car video rendering, not hardware-decoder selection, sustained operation, uninterrupted recording, recovery or full Gate D acceptance. The next photo shows one error, `media failed [recording]`, and the owner reports a delay of several seconds. That does not establish whether HTTP download or native preparation failed. No recording fix or actual codec is inferred from the photo.

Inspection confirmed the generic event combined HTTP errors, transfer exceptions and FFmpeg preparation failures. The read-only URL transformation matches the pinned FitCamXtra path mapping (drop drive prefix, preserve path case). No speculative URL rewrites or camera write/recording-control commands were added.

The worker now writes bounded fixed-schema stage diagnostics in its private temporary directory. It distinguishes HTTP status, non-video replies, invalid sizes, empty/incomplete transfers, timeout/network failure, configuration and local I/O errors. The native media reader reports container open, stream discovery, no video, unsupported codec/resolution and packet/filter failures, with safe codec/dimension/byte metadata. Known non-H.264 codecs can be reported before stream analysis needs an unavailable decoder; unknown codec IDs still get normal probing. Existing codec and resolution limits remain. A compiler warning in the updated flow prompted explicit initialization of the packet read status; the rebuilt target passed warnings-as-errors and ABI checks.

The broker reads no more than 1024 bytes of the fixed diagnostic file, refuses symlinks/nonregular or wrong-owner files and forwards only allowlisted enums/bounded numbers. The player gives specific recording errors; the log viewer and USB reporter preserve the same safe fields. Raw FFmpeg diagnostics, camera replies, paths, URLs and footage are not logged. Temporary diagnostics are removed with existing session cleanup. Live behavior, heartbeat, Park-independent feature-validation policy and recording safeguards remain.

Validation completed:

- `npm test` passed on host Node 24.19.0 and pinned Linux AMD64 Node 8.16.2. Tests include specific HTTP/HEVC/resolution messages and persisted safe media-stage fields alongside existing UI, heartbeat and logging regressions.
- `python3 -B tools/test_fitviewer_broker.py`: 6 tests passed, including diagnostic file bounds/symlink/privacy checks and distinct download failures. HTTP fixtures explicitly simulate adequate free space so their few-byte responses do not depend on host disk capacity; production disk limits are unchanged.
- `python3 -B tools/test_fitviewer_log_export.py`: 8 tests passed; Wi-Fi regressions: 5 tests passed.
- `make -C native/fitviewer-local target` passed the pinned Linux AMD64 compiler (`-Wall -Wextra -Werror`) and target ABI check.
- The isolated Linux playback fixture passed real HTTP MP4 and MPEG-TS preparation, live RTSP, HTTP 404, text/XML instead of video, corrupt-file container-open failure and a real synthetic HEVC MP4 reported as unsupported. It asserted the distinct sanitized diagnostic detail in final IPC replies and cache cleanup after each failed case. No secret clip paths were included in replies. A stand-in decoder was used; on-car rendering is separate owner evidence.
- `python3 tools/fitviewer_package.py` built app/helper 0.4.3 and `dist/fitviewer-usb-0.4.3.zip`, with synthetic sample index/pixel checks passing. Store discovery, sizes/hashes and both archive validators passed. The media binary is rebuilt; the decoder is unchanged. An earlier undelivered internal package is retained as an ignored diagnostic draft.

Next gate: [owner-approved parked recorded-video retest](vehicle-test-plan.md#recorded-video-failure-diagnosis-with-fit-viewer-043). Update both components, retry an older completed clip and the failing clip, and capture the new exact player/log detail or USB text export. No BMW installation or configuration change was performed. The actual recording playback failure remains unresolved pending that evidence.


Final 0.4.3 verification: all three app suites passed against the packaged scripts on Linux AMD64 Node 8.16.2. ZIP CRC checks and Store validation against a temporary extraction passed. `git diff --check` passed after removing test-only trailing whitespace. Commit records the diagnostic improvement; recorded-video playback on the owner's camera remains unresolved until the new stage/detail is captured.


## 0.4.4 recording worker exit evidence and download progress

New owner photos show `media failed [recording] download/started`, earlier camera timeouts and the generic recording error; the owner confirms Live continues to play in the same session. That checkpoint proves only that the worker entered download setup and wrote its initial diagnostic. It does not identify HTTP status/bytes, a codec issue, the precise worker exit cause or global Wi-Fi failure. Recorded playback on the BMW remains unresolved.

The previous broker forwarded only the worker's last diagnostic, losing the actual exit status when it stopped without a final report. The broker now includes a bounded process exit code or signal, retains the last safe checkpoint, and uses a neutral `worker` stage if none exists. The worker catches unexpected Python Exceptions and records only an allowlisted class and fixed last-step enum. Exception messages and tracebacks are never exported. Existing expected HTTP/network/format failures retain their specific descriptions.

Recording GETs now explicitly request `Connection: close` and use available bounded chunks (`read1` when available), preserving five-second socket/90-second total deadlines, disk checks, the 256 MiB limit, no redirects and URL/path validation. This follows the reference workflow's standard HTTP header; it is not a confirmed diagnosis of the owner's fault. At most once per second the worker publishes safe byte progress; the broker checks for changes no more often than every 250 ms. The player displays MB/total and preparation state. Progress is not appended to the persisted log on every tick, so it cannot crowd out errors. Visibility, disconnect, heartbeat and recording protections are unchanged.

Both private logs and USB exports permit only enumerated step/exception values and bounded numeric bytes/total/exit/signal fields. Privacy exclusions and USB helper restrictions remain. The native decoder/media executables are byte-identical to 0.4.3; no cross-build was required.

Validation completed:

- `npm test` passed on host Node 24.19.0. All three suites also passed against the final packaged scripts on pinned Linux AMD64 Node 8.16.2. Coverage includes process-status messages, receipt of download progress without stopping playback, persistence/privacy of new fields, and prior UI/heartbeat/logging regressions.
- `python3 -B tools/test_fitviewer_broker.py`: 7 tests passed, including an unexpected AttributeError with sensitive exception text excluded, controlled worker exit 7 and SIGKILL 9 with last-checkpoint forwarding, and existing heartbeat/media cleanup cases. These reproduce the diagnostic omission; they do not establish which happened on the car.
- The isolated Linux playback fixture passed normal MP4, a deliberately slow chunked delivery, MPEG-TS, HTTP 404, corrupt/video-versus-XML replies, unsupported HEVC and live RTSP preparation with the real media binary and a stand-in decoder. It asserts recording GETs carry Connection: close, tolerates progress as informational IPC and still checks terminal diagnostics and cache cleanup.
- USB export regressions: 8 passed. Wi-Fi regressions: 5 passed.
- `python3 tools/fitviewer_package.py` built both 0.4.4 archives and the USB ZIP, including sample index/pixel checks. The initial undelivered internal draft is retained only in the ignored dist directory.
- Store discovery, catalog byte sizes/SHA-256 and both installer validators passed. ZIP CRC integrity and validation after extraction passed. Native binary comparison with 0.4.3 passed. `git diff --check` passed.

Reproduce the packaged Node check with the existing pinned Node Docker command and all three `tools/test_fitviewer*.js` suites, supplying `dist/fitviewer_dashcam/source/javascript` to each. Reproduce the Linux pipeline with the existing pinned Python Docker command, broker/media executable and synthetic recording fixture. The slow HTTP case is now included automatically and does not require a real camera.

Next gate: [owner-approved parked 0.4.4 recording retest](vehicle-test-plan.md#download-worker-and-progress-retest-with-fit-viewer-044). Both app and helper must be updated. Capture MB progress and the exact new error or exported log. No on-car install/configuration change or successful recorded-file playback is claimed.


## 0.4.5 taller Live video and rotary navigation

The live canvas now uses the available height above a 36-pixel status footer (484 pixels at the default canvas height, previously 405), preserving aspect ratio. Play/Stop are 64-pixel icon buttons; recordings also have a pause icon. Native fallback controls retain descriptive labels. Native buttons are hidden when the renderer owns the canvas, avoiding controls underneath drawn targets.

Inspected the pinned MGU Store FrontCCU fallback and public kit focus APIs. Fit Viewer previously had no FrontCCU subscription. An optional read-only statusRotaryEncoderState subscription now navigates the drawn targets through ctx.focus, with sidebar-first order and press activation. It runs only while foreground, visible and on-screen, when the renderer lacks its controller gate. First samples cannot activate controls; repeated presses are deduplicated, invalid counters and large jumps ignored, and subscriptions stop on focus/visibility loss, native menus, gate ownership or shutdown. No OEM input gate or vehicle-state changes were added. Actual rotary behavior remains an on-car acceptance gate.

Validation: npm test passed on host Node 24.19.0; all four suites passed against final packaged scripts on pinned Linux AMD64 Node 8.16.2. Controller tests simulate rotation, wrap, presses, stale callbacks, routing and lifecycle cleanup. python3 -B tools/test_fitviewer_log_export.py passed 8 tests. python3 tools/fitviewer_package.py passed sample pixel/index checks and built both 0.4.5 packages. node tools/test_fitviewer_release.js passed Store discovery, catalog hashes and installer validators. ZIP CRC and native-binary comparison passed: media/decoder executables are unchanged from 0.4.4. Preview: dist/ui-preview-0.4.5/live.png.

Reproduce packaged compatibility using the pinned Docker command documented above, running tools/test_fitviewer.js, tools/test_fitviewer_ui.js, tools/test_fitviewer_logs.js and tools/test_fitviewer_controller.js with dist/fitviewer_dashcam/source/javascript. No BMW installation was performed. Recorded-file playback remains unresolved; existing 0.4.4 diagnostics are retained. Next gate: owner-approved parked layout/controller check in vehicle-test-plan.md.


## 0.4.6 USB mount detection

Owner evidence: Copy log to USB reports no writable drive, while MGU Store sees installation files on that same drive. This establishes a Fit Viewer discovery mismatch; the actual mount source, driver and permissions are not yet captured. It does not prove the stick is writable.

Source review found three unnecessary filters beyond Store's direct /media child convention: sd*/UUID source spelling, a filesystem-driver allowlist, and mountinfo root equal to /. These exclude vendor device aliases/filesystem drivers and service-namespace bind mounts. Detection now verifies the kernel-reported source resolves to a block device under /dev, retaining the direct /media boundary, rather than guessing device or filesystem names. Bind mount roots are accepted. Both mount and superblock read-only flags are honored. No mounting, remounting, drive-permission change, privilege increase or unit change was added. Existing no-follow opens, mount-device rechecks, bounded sanitized reports, quota, exclusive file creation and removal cleanup remain.

The USB page distinguishes absent mounted media, read-only mounts, unverifiable backing devices and helper errors. No raw device paths, mount metadata or new sensitive data are exported. This addresses reproducible false negatives; the owner's exact rejection cause and successful car export remain a manual gate.

Validation completed: python3 -B tools/test_fitviewer_log_export.py passed 10 tests, including vendor driver/bind records, source block verification, superblock read-only state, privacy, quota, unplug and symlink refusal. The isolated pinned Linux helper fixture passed real peer UID/capability checks and a sanitized copy using synthetic mount metadata and a synthetic block node (no physical USB). npm test passed on host Node 24.19.0. All four suites passed against packaged scripts on pinned Linux AMD64 Node 8.16.2, including the new status messages. An initial UI test ran Refresh while MAIN was active and correctly did nothing; its setup was corrected to LOG_USB, with production behavior unchanged. python3 tools/fitviewer_package.py built both 0.4.6 components and the USB ZIP; sample index/pixels passed. node tools/test_fitviewer_release.js passed Store discovery, hashes and installer validation. ZIP CRC and unchanged native binaries were checked separately.

Reproduce with npm test, python3 -B tools/test_fitviewer_log_export.py, the pinned Linux USB-helper Docker command above, python3 tools/fitviewer_package.py and node tools/test_fitviewer_release.js. Use the packaged Node 8 command from 0.4.5. Both app and helper must be updated together. No on-car installation/configuration was performed; recording playback remains unresolved.


## 0.4.8 progressive recordings, centered controls and RTSP keepalive

Owner confirms switching camera views works on the BMW. Photos show actual live rendering, a later recording-unconfirmed event and a separate HTTP 200 download/receiving worker exit 2. USB now reports a read-only mount; no remount or configuration change is authorized or attempted.

Controls move into the strip between navigation and video; the complete two-button Live or three-button recording group is vertically centered relative to the video. Video retains its previous width and height.

Recording playback now passes a validated same-camera HTTP URL to the pinned FFmpeg demuxer instead of first downloading a complete file in Python. HTTP range requests permit seeking container metadata on cameras that support them. The existing decoder tails the published index and growing Annex-B file after 12 packets. Reads are paced approximately two seconds ahead; normal FFmpeg probing/read-ahead can fetch more. No original recording copy is retained. The temporary prepared-video cache remains bounded at 256 MiB and is cleared on stop/disconnect. H.264 up to 1080p remains required. Visibility, authenticated helper lifecycle and camera recording safeguards remain.

Live failures now preserve sanitized native diagnostic and worker exit/signal details. Packet/output limits return an explicit buffer-limit result. The keepalive fix candidate below additionally addresses the owner-reported timing; no on-car cure is claimed. A single unsuccessful recording check still fails closed; the 256 MiB live session output limit remains. Sustained real-camera operation remains unresolved.

Initial host checks: all four npm suites pass after updating the old right-side control assertion; seven broker tests pass after moving the exception fixture from the retired download invocation to native process launch. Linux cross-build/ABI and range-capable recording pipeline checks passed. The initial slow HTTP fixture did not support byte-range requests and failed packet reads; the updated range-capable fixture passed. This remains a real-camera compatibility requirement, not evidence that the camera supports ranges.


The owner subsequently reports Live stops at about 15 seconds; exact player message is pending their next vehicle visit. Source audit of pinned FFmpeg 7.1.5 `libavformat/rtspdec.c:rtsp_read_packet` and `rtsp.h:RTSPState.timeout` shows its default 60-second RTSP timeout delays keepalive until 30 seconds when SETUP omits timeout. Fit Viewer caps that timeout at 10 seconds, preserving shorter advertised values, so FFmpeg sends its negotiated read-only OPTIONS/GET_PARAMETER at least every five seconds while packets arrive. This is a plausible fix candidate, not a confirmed diagnosis. It relies on the private RTSPState layout at the pinned source revision; changing FFmpeg requires re-audit. Recording-status failure still stops preview immediately. No cmd=3016 or camera write commands were introduced.

The intermediate 0.4.7 archives were an undelivered internal draft before the live keepalive change; the reviewable release is 0.4.8.


Final validation: `npm test` passed all four suites on host Node 24.19.0; all four passed against final packaged scripts on pinned Linux AMD64 Node 8.16.2. `python3 -B tools/test_fitviewer_broker.py` passed eight tests, including starting the decoder while the recording worker is still producing its .part file, validation of the same-camera HTTP URL, traversal rejection and cleanup/lifecycle regressions. `make -C native/fitviewer-local target` passed compilation and target ABI validation. The isolated Linux playback fixture passed MP4, slow range-capable HTTP, MPEG-TS, missing/corrupt/XML/HEVC replies and live recording-status refusal, with a stand-in decoder and real media binary. HTTP error and non-video responses now fail native container-open validation rather than Python download validation. The isolated native RTSP fixture passed cross-host connection rejection, indexed RTP publication, and an 18-second real-time session with at least three subsequent read-only OPTIONS keepalives when SETUP omits timeout. This is synthetic host evidence, not real-camera/MGU acceptance.

`python3 tools/fitviewer_package.py` produced both 0.4.8 components and `dist/fitviewer-usb-0.4.8.zip`; sample index and decoded pixel checks passed. `node tools/test_fitviewer_release.js` passed Store USB discovery, catalog sizes/SHA-256 and both installer validators. ZIP CRC passed. Preview visually inspected at `dist/ui-preview-0.4.8/live.png`. No vehicle installation/configuration change occurred. Follow the 0.4.8 parked test steps in vehicle-test-plan.md, updating both components and verifying at least 60 seconds of Live plus an older completed recording.

Reproduce the sustained RTSP test from the project root:

```sh
docker run --rm --platform linux/amd64 --network none --cap-add NET_ADMIN \
  -v "$PWD/native/fitviewer-local/build:/work:ro" \
  -v "$PWD/tools/test_fitviewer_rtsp.py:/test.py:ro" \
  python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 \
  python3 /test.py
```

Expected final output: `RTSP stayed active beyond 15 seconds with five-second read-only keepalives`. Existing fixtures under build/media-tests are required, as in the earlier native media test preparation steps.


## 0.4.9 Live view switch

Owner explicitly requested camera view switching below Play/Stop. Added a Live-only View button below Stop, with all three controls vertically centered in the existing control strip. The same action has a descriptive native fallback label and participates in drawn touch/rotary focus targets. It cycles Front (0), Rear (1), Dual (2), starting with Front because the initial camera selection is unknown. Selection is session-only; labels report acknowledged choices rather than assuming the initial stream's layout.

Protocol-only re-audit of pinned Gen5W 450d22c683806e4c5adcc78c9bd1a96448949c81: CameraClient.java VIEW_FRONT/VIEW_REAR/VIEW_DUAL and the non-disruptive 3028 fast path. No implementation code was copied. Fit Viewer adds only explicitly requested cmd=3028&par=0/1/2; it does not implement the reference's fallback that stops recording or changes movie mode. Bounded 3014 queries must confirm cmd=2016 status=1 before sending 3028 and again after a strict cmd=3028/status=0 acknowledgment. Unsupported, malformed, missing or inactive recording replies leave playback stopped. Actual command mapping and recording continuity on this firmware remain owner acceptance checks.

The local preview stops and drops its surface before switching, avoiding decoder format changes in an existing session. If Live was ready, successful completion rediscovers/validates the stream and restarts through the normal recording-protected helper path. A stopped preview remains stopped. Repeated clicks are ignored during requests. Stop, navigation/visibility/focus/renderer loss, settings changes and shutdown cancel pending work and prevent late replies restarting playback. Cancellation cannot retract a command already received by the camera. Network requests remain same-camera, non-redirecting, bounded, with five-second deadlines per step; no automatic retries or configuration writes are added.

`npm test` passed all four suites on host Node 24.19.0. New fake-camera tests assert exact 3014/3028/3014 requests for all three modes, invalid parameter rejection, inactive recording refusal before/after switching, malformed/negative replies, cancellation and timeout. UI fixtures assert the third target lies 84 pixels below Stop and the group is centered, active playback restarts once, stopped/refused/cancelled switching never restarts, and the action is absent from recordings. Existing lifecycle, logging, controller and protocol tests passed. Final package and Node 8 validation follow below. Native helper binaries and service behavior are unchanged from 0.4.8.


Final 0.4.9 validation: all four suites passed against the final packaged scripts on pinned Linux AMD64 Node 8.16.2. `python3 tools/fitviewer_package.py` passed synthetic sample index/pixel checks and produced `dist/fitviewer-usb-0.4.9.zip`. `node tools/test_fitviewer_release.js` passed Store discovery, artifact sizes/SHA-256 and both installer validators. ZIP CRC passed; media and decoder executables match 0.4.8 byte-for-byte. Rendered preview inspected at `dist/ui-preview-0.4.9/live.png`. `git diff --check` passed. No BMW install or camera command was performed; the next gate is the owner-operated parked 0.4.9 test in vehicle-test-plan.md.


## Initial GitHub publication preparation

Owner requested publication to https://github.com/jmwhelan/Fitviewer with a complete work-in-progress README. The repository initially contains only a GPL license identical to the local LICENSE. Preserve its main-branch commit and the upstream/fork history; do not force-push. Replaced the default RideTube introduction with Fit Viewer requirements, current implementation/evidence, critical validation-build Park limitation, USB setup, Live/View/recordings/settings/logs workflows, source/build/test instructions, known issues, roadmap and licensing. Preserved the original README verbatim as README.ridetube.md and added a clearly labeled synthetic UI preview. Relative README links resolve locally. No application/runtime behavior changed.

Pre-publication checks: current tracked files and final packages had no real credential findings in the preceding scan. An additional scan of all 1,356 reachable historical blobs for private-key headers and common provider-token formats found only upstream synthetic API-key fixtures. This is a pattern-based review, not a guarantee against all secret formats. Generated build/dependency directories and proprietary SDK artifacts remain ignored. The pinned FFmpeg source archive matches its recorded SHA-256 and is prepared as corresponding-source release material. The owner authorized pushing source and hosting the completed work; no on-vehicle action is involved.


Publication completed on 2026-12-04: https://github.com/jmwhelan/Fitviewer now hosts the source on main, preserving the initial GitHub license commit and upstream/fork history via a non-forced merge/push. The published README blob hash matches the local file. Prerelease https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.9 contains the USB ZIP, catalog.json, matching app/helper archives and pinned FFmpeg source. All five GitHub-reported asset sizes and SHA-256 digests match the local artifacts. Build/dependency folders remain ignored; obsolete internal draft packages were not published. The README is marked work in progress and distinguishes host/simulation evidence from unverified vehicle acceptance. No runtime code changed during publication and no on-car action was performed.


## MGU Store GitHub discovery and branch deployment

Owner requested mgu-repo.json and other Store deployment requirements. Audited pinned MGU Store docs/PUBLISHING.md and native/mgu-updater/js/{sources,catalog}.js. Found that ordinary prereleases are skipped by Releases discovery, and repo-tree native tools must already be built. Added schema-1 mgu-repo.json with two explicit components, declared offline Python app build/shared inputs, pinned vendored sax, and the unchanged prebuilt 0.4.9 helper kit. Added schema-2 HTTPS catalog with immutable public versioned artifact URLs and hashes; the self-contained USB catalog remains untouched. A dedicated catalog release provides normal GitHub Releases discovery while the software release retains its prerelease status. README and deployment guide explain both channels and the older tag limitation. No runtime, helper privilege, service or vehicle configuration change is introduced.

Host deployment parser/pack/installer-validation tests passed. The isolated declared-input app build passed on pinned Node 8.16.2 and Python 3.12 as uid 10001, no network, 200 MB memory cap: exactly one output archive, XML dependency/license present, proprietary SDK absent, aliased IDs refused. These are host/simulation results only; no BMW installation or donor extraction is claimed. Public catalog publication and end-to-end remote verification follow below.


Store deployment publication completed: main contains mgu-repo.json, the root HTTPS catalog, offline build/vendor inputs and prebuilt helper kit. Published https://github.com/jmwhelan/Fitviewer/releases/tag/catalog with the public catalog index; the existing v0.4.9 software assets/prerelease were unchanged. `node tools/test_fitviewer_store.js --remote` passed through the actual pinned Store GitHub Releases reader without a token, discovered both components and downloaded both public artifacts with matching sizes and SHA-256. The initial host-only remote harness omitted required githubApi/tokenFor context and failed before any source fetch; supplying those callbacks fixed the harness, with deployment metadata unchanged. `git diff --check` passed. No MGU installation, configuration or camera command was performed. Next manual gate: owner adds jmwhelan/Fitviewer in Store, selects Releases, reviews both components/dependencies and explicitly approves any parked installation.


## 0.4.10 automatic recordings list and playback

Owner requested automatic list population on selecting Recordings and playback on selecting a clip. New photo from the BMW shows a recording rejected at 2560×1440, above the existing 1920×1080 limit. This identifies a concrete unsupported recording resolution; it does not establish successful recording playback. Higher-resolution decoding/transcoding is outside this navigation change.

Recordings now starts one list request on each visibility entry, retains explicit Refresh for retries, cancels and clears on departure, and ignores stale replies. A list error does not cause repeated automatic retries. Clip selection opens the recording player and invokes the same guarded Play function used by the button; no new playback/safety bypass is introduced. Live/local sample remain explicit Play. A concurrent Play press does not start a duplicate session. App/helper versions and Store dependency are advanced together to 0.4.10. Native executables and services are unchanged.

Initial host npm tests passed all four suites, including automatic list entry, selection starts one session, hidden selections do not play, pagination, navigation cancellation, stale replies, and duplicate startup Play. Added failure/empty-list/manual retry coverage before final package validation. Final compatibility and publication results follow below.


Final 0.4.10 validation: all four npm suites passed on host Node 24.19.0 and against packaged scripts on pinned Linux AMD64 Node 8.16.2. The initial Node 8 UI fixture awaited a manual Refresh promise while the automatic request was active; replacing it with an explicit event-loop wait fixed the test synchronization, with app code unchanged. `python3 tools/fitviewer_package.py` passed sample index/pixel checks; `node tools/test_fitviewer_release.js` passed USB discovery, sizes/hashes and both installer validators. `python3 tools/prepare_fitviewer_store.py` and `node tools/test_fitviewer_store.js` passed matching Store catalog, dependency and helper packing validation. The declared-input offline Store build passed as uid 10001 on Node 8/Python 3.12 with no network and a 200 MB cap. ZIP CRC passed; native media/decoder and broker/media worker files match 0.4.9 byte-for-byte. No vehicle installation or camera configuration change occurred.


0.4.10 published at https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.10 after source push. All five GitHub-reported asset sizes/digests match local files. The Store catalog was advanced only after asset verification. Public Store discovery/download validation passed with explicit assertions that remote versions and artifact hashes match the local 0.4.10 catalog. The workflow change is ready for owner-operated parked testing; the photographed 2560×1440 clip remains unsupported and no on-car playback success is claimed.


## 0.4.11 bounded 1440p H.264 input

Owner requested a fix for the photographed 2560×1440 rejection. Audited media.c, MGYI/index, broker decoder invocation, MSDK DecodeHeader/QueryIOSurf/Init and VPP geometry, and MGVF allocation. The old 1920×1080 limit was in the media reader; the broker already requests 640×360 output and MSDK VPP downscales to that size. The renderer's 2048-pixel dimension cap therefore need not change. Actual MGU hardware resolution/profile/level support remains unknown; no 1440p hardware success is claimed.

Shared Fit Viewer input bounds now accept even 16..2560 × 16..1440 H.264 source dimensions. Known non-8-bit/non-4:2:0 formats are refused by the reader. Fit Viewer-only decoder checks validate actual SPS allocation/crop/chroma/bit-depth before initialization, including sequence changes, and bound the estimated NV12 input-surface plane storage to 128 MiB and 64 surfaces before vector/opaque-pool allocation. This is not a promise about total driver/GPU memory. The output remains 640×360. No camera settings, recording controls, CPU transcoding, packet/frame/time/disk quotas, shared-memory ABI or OEM services change. Original RideTube behavior is preserved behind YTDEC_FITVIEWER guards; original and Fit Viewer host suites are tested separately.

Also found existing H.264 first-frame hardware rejection/no-output could be logged while the player remained blank. Fit Viewer now emits a terminal decoder error on rejected first decode, excessive probing without frames, or empty decoded EOF. Synthetic fake-decoder tests cover both immediate MFX-style refusal and silent no-output on short/long clips; original RideTube policy is unchanged.

Validation so far: native NAL/player/MGVF tests and the separate Fit Viewer policy tests passed; source geometry maps 2560×1440 to 640×360 and keeps renderer frame storage at 345,600 bytes. Both target builds passed ABI/import checks. The real native media reader accepted a synthetic 24-frame 2560×1440 H.264 clip; its prepared Annex-B stream decoded to identical pixels with host FFmpeg. Width 2562, height 1442 and High10 were refused before publication. The isolated HTTP/broker pipeline passed the 1440p route plus the existing recording and live cases with a stand-in decoder, including over-limit and 10-bit failures and cache cleanup. The independent native RTSP same-camera/keepalive test passed beyond 15 seconds. Host npm suites and eight broker tests passed. GPU execution is not part of those tests. Final package/runtime/Store checks follow below.


Final 0.4.11 package validation: the decoder was rebuilt with clean native-source revision 29bfd51 in its version label, and passed target ABI plus all 23 MFX/VA/dl import checks. The media reader passed its target ABI check. `python3 tools/fitviewer_package.py` passed local sample index/pixel checks and produced both matching 0.4.11 components and USB ZIP. `node tools/test_fitviewer_release.js` passed Store USB discovery, package sizes/hashes and both installer validators. `python3 tools/prepare_fitviewer_store.py` regenerated the committed helper binaries and HTTPS catalog; `node tools/test_fitviewer_store.js` passed parser/dependency/helper packing validation. All four app suites passed against final packaged scripts on pinned Linux AMD64 Node 8.16.2. The offline source build passed on Node 8/Python 3.12, uid 10001, no network, 200 MB cap. ZIP CRC passed. Original RideTube binaries were not packaged or installed. Native target GPU execution remains an owner-operated parked acceptance gate.


0.4.11 publication complete: https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.11. All five remote asset sizes and SHA-256 digests matched local files before advancing the Store catalog. The public Store-reader test then verified that both indexed components were exactly version 0.4.11 and their downloaded hashes matched the local catalog. Source and regenerated helper binaries are on main. No MGU install/configuration change was made. The next gate is the owner-operated parked retest of the same 2560×1440 clip, with both app and helper updated; real hardware support/performance remains unverified.


## Per-error GitHub reporting plan

Owner requested a plan, following the proposal to use their free Cloudflare account. Added docs/issue-reporting-plan.md and links from the main implementation plan/README. The plan covers the existing log-viewer changes, stable event snapshots, public-report preview and consent, independent Node 8 HTTPS transport, owner-approved enrollment, a Worker/D1 service with GitHub App credentials only server-side, indexed quotas, bounded offline/manual retry, and explicit reconciliation of ambiguous GitHub creation outcomes. It includes proposed limits/retention, source layout, tests, free-tier CPU benchmarking and owner approval gates for live resources, one synthetic GitHub issue and any parked car install. Official GitHub/Cloudflare docs were checked; no account resources, credentials, issues or vehicle changes were created. This turn changes planning documentation only, so runtime tests are not applicable; document links and whitespace are checked before delivery.


## Reporting Phase 1 — contract and temporary connectivity proof

Owner authorized Step 1 and a temporary synthetic-only Worker, then completed the browser device login started from this Mac. Added pure diagnostic policy, strict shared v1 report contract/schema and synthetic canonical issue fixtures; stable random event IDs and bounded atomic legacy migration; immutable public preview capture with durable-ID checks; explicit Node 8-compatible synthetic HTTPS probe. No report UI, production reporting endpoint, D1, GitHub App or issue creation is implemented. Current Store release/catalog remains 0.4.11. Normal camera operation never invokes the probe.

Deployed temporary fitviewer-report-probe-20261204 to https://fitviewer-report-probe-20261204.jasonwhelan.workers.dev/v1/connectivity, deployment bfaf5344-e754-4ec6-9910-e27d90681e8b, with expiry 2026-12-11T23:59:59Z. No storage/secrets/GitHub bindings; application observability disabled. Initial edge 1042 during propagation failed closed; subsequent live Mac Node 24.19.0 and pinned Linux AMD64 Node 8.16.2 probes returned ok:true, TLSv1.2, certificateVerified:true. Credentials remain in Wrangler user preferences outside the repository.

Validation: npm test passed all six source/report/TLS suites on host Node 24.19.0. The same six suites passed on pinned Linux Node 8.16.2 without network; after the final defensive response-listener ordering adjustment, host TLS tests passed again. Worker npm test passed all four cases including stalled-body deadline. python3 -B tools/test_fitviewer_log_export.py passed all ten tests. Wrangler dry-run and deployment passed. git diff --check passed. No vehicle install/configuration or actual MGU connectivity success is claimed.

Manual gate: docs/reporting/connectivity-acceptance.md distinguishes host proof from application-UID/uplink proof. A reviewed temporary app-context harness and explicit owner approval for its parked installation are required before the actual MGU test; root SSH alone is insufficient. Phase 1 hardware acceptance therefore remains pending. Contract/migration and reproducible commands are in docs/reporting/contract-v1.md.

## Reporting Phase 2 — local enrollment and reservation service

Owner explicitly authorized continuing without vehicle tests. Added isolated services/issue-reporter with pinned Wrangler/matching Miniflare, local-only D1 UUID placeholder, submissions disabled by default, strict bounded routes, two-secret enrollment, full-fingerprint Cloudflare-authenticated approval/revocation CLI, thirty-day hashed credentials, installation-scoped status, atomic duplicate/event reservations and SQLite-trigger quotas. No app/native/vehicle changes or new live resources. No GitHub call in this phase.

Local Worker/D1 integration: all eight tests passed, including twelve concurrent identical submissions creating one reservation, concurrent five/device and twenty/global quota enforcement, pending/wrong-proof/revoked/expired authentication, cross-installation status isolation, sensitive/oversized input rejection and atomic pairing-start cap. Wrangler dry-run passed as part of the tests. Miniflare's script-path loader failed locally; using the same built module text with its documented v4 option adapter starts correctly. No vehicle or remote D1 result is claimed. Deployment commands and outstanding setup gates are in services/issue-reporter/README.md. Next: mocked GitHub delivery/reconciliation, retention and app integration before enabling service submissions.


## Reporting Phase 3 — mocked GitHub delivery and reconciliation

Added a server-only Web Crypto RSA GitHub App adapter, pinned REST API 2026-03-10, fixed repository/host, repository-ID-scoped Issues-write token request, bounded verified responses, eight-second per-call deadlines and no redirects. Added a guarded D1 delivery claim, durable uncertain/in-flight outcomes, exact bot/title/body reconciliation from bounded recent issue pages, immediate body removal on success and bounded hourly cleanup. Quotas are complemented by hard 1,000-row report/enrollment ceilings. Outcome tombstones are retained rather than automatically deleted at thirty days until duplicate-retention behavior is reviewed; service refuses capacity rather than silently erasing uncertain outcomes.

All sixteen service tests passed on host Node 24/local Cloudflare D1 with a fake GitHub API, including real RSA signature verification, token scope/caching, auth/validation/throttle/5xx/lost-response classification, concurrent single delivery, lost-result-write persistence and restart reconciliation, exact-match bot isolation, missing/ambiguous lookup, no blind retries and body-retention cleanup. No GitHub App/private key/live D1 was created or configured. Worker submissions remain disabled. Vehicle tests remain explicitly deferred by the owner. Next: Node 8 report client, private queue/enrollment and native diagnostic-row/preview UI; live setup requires a separately reviewed deployment and owner-provided GitHub App configuration.


## Reporting Phases 4–5 — native UI, Node 8 transport and private manual queue

Added selectable diagnostic error rows (informational rows disabled), immediate stable capture, complete paginated canonical public title/body preview and explicit approval before saving/sending. Added manual enrollment/full fingerprint/approval status, local credential removal, saved-report pages, exact-ID sending/status and fixed issue-number links. New reporting code is separate from camera networking and adds no runtime npm dependency or helper/OEM/safety-policy change. The endpoint is absent from the committed app manifest, so submissions show setup pending. Published Store artifacts/catalog remain 0.4.11; no vehicle action or production backend deployment occurred.

Queue writes are serialized, atomic mode 0600, max ten 16-KiB payloads, 200 tombstones and 256 KiB total. Seven-day payload expiry/removal preserves duplicate IDs; created bodies are removed immediately. A single exclusive temporary file bounds interrupted-write storage and fails closed if stale. Corrupt storage/service-origin mismatch blocks reporting rather than silently resetting IDs or forwarding credentials. Startup and navigation never upload; visibility/focus/shutdown cancel I/O. Hidden-then-returned preparation cannot open a delayed preview. Interrupted sends recover as uncertain; only explicit status/retry actions are available. Helper version remains honestly unknown.

Validation: all seven npm suites passed on host Node 24.19.0; all seven also passed on pinned Linux AMD64 Node 8.16.2 with no public network. Actual local TLS tests cover enrollment/send/status plus certificate rejection, redirects, bad IDs/extra fields, size limits, timeout, disconnect and cancellation. UI/store tests cover durable queue restart, permission/quota/expiry, same-event tombstones, public preview gating, duplicate clicks, info-row refusal, hidden send cancellation, manual status recovery, stale temporary-file failure and corrupt storage. Isolated --without-sdk app build passed with all fifteen native screens; no public package was published. Final packaged checks follow below.

The configured full Worker HTTP test caught unsupported redirect:error in Cloudflare's runtime. Switched the server adapter to redirect:manual and rejection of all non-success responses, retaining no-follow behavior; removed temporary diagnostics. All seventeen service tests then passed, including full local Worker/D1 enrollment→mock issue→same-ID retry with exactly one creation POST. Added a fixed allowlisted private failure_code for owner diagnosis, never raw exceptions. Wrangler applied both migrations successfully to local-only D1. Global recognized requests are capped at forty/minute to leave database-write headroom; actual provider CPU/row acceptance is still a live gate.

Remaining setup is concrete in docs/reporting/setup.md: approved free-plan Worker/D1 creation, appropriate Cloudflare D1 login scope, repository-only GitHub App IDs/private key via secret input, measured cold/warm CPU, separately approved synthetic public issue, then endpoint/version/package publication. Real MGU internet/interaction acceptance remains deferred. No claim of production readiness or vehicle success is made.

Final reporting checks: all seven app suites passed against the isolated built scripts on pinned Linux Node 8.16.2 with public networking disabled. The final previously-reported-row adjustment additionally passed the UI/queue suite on host Node 24 and Node 8, and its rebuilt archive matched the tested reporting modules byte-for-byte. Build emitted all fifteen native screens without proprietary SDK. Archive inspection confirmed no backend service/config secret files and no matching GitHub token/private-key material; this is a targeted pattern scan, not a guarantee against every possible secret. All ten USB-export tests passed again; git diff --check passed. Enrollment UI tests confirmed only the full public pairing fingerprint is displayed, generated credentials remain private, and local forgetting explicitly asks the owner to revoke server-side. No Store release/catalog or helper binary changed, no real issue was created, and no on-car action occurred.


## Owner-approved live reporting setup (in progress)

Owner approved live Cloudflare/GitHub App setup on 2026-12-04, with submissions disabled and no permission yet for a real synthetic issue. Started Wrangler device authorization; owner completed it after receiving a clickable code link. OAuth now includes D1/Worker verification permissions. Confirmed production Worker/database names were unused; created dedicated D1 fitviewer-issue-reporter (c3caa0a6-d5e1-4b88-bf53-6c4abbf373f6), applied both migrations remotely, and deployed Worker version b193a4f4-1ae8-489f-800f-d0cdcdaccc61 at https://fitviewer-issue-reporter.jasonwhelan.workers.dev with REPORTS_ENABLED=false. No unrelated database, paid-plan change or vehicle action occurred.

Live synthetic check passed real verified TLS 1.2, unauthenticated/pending refusal, explicit synthetic approval, disabled-submission response and expired-credential refusal. Only invalid report bodies were sent (cannot create issues); synthetic credential revoked afterward. Remote aggregate inspection confirmed zero reports and one revoked synthetic enrollment. These are host-to-live-service checks, not MGU results.

Browser control is unavailable (locked Mac and browser use disabled in Work settings), so owner used a prefilled GitHub link and confirmed App creation/repository-only installation. Owner supplied App ID 6065879; public bot ID is 365023255. Private App metadata is not accessible via the normal GitHub CLI; the secure setup tool will verify actual App/installation permissions after the owner supplies a local key filename. Added a host-only no-secret-output setup utility, using metadata-only token verification/revocation and Wrangler secret stdin. All nineteen local service/setup tests passed, including refusing broader App permissions/all or extra selected repositories. Key filename and actual authenticated verification remain pending. Cold/warm Workers CPU and a separately owner-approved public issue remain later gates; source endpoint/Store release unchanged.


## GitHub App key/installation configuration completed

Owner provided the filename of the locally downloaded PEM, never its contents. Secure check tightened that file outside the repo to mode 0600 and authenticated successfully as App 6065879 with exactly Issues write/metadata read. The first actual installation list was empty; requested the single repository-only installation and added a tested installation_missing setup error, which refuses to mint a token or write configuration. Owner completed installation; authenticated recheck confirmed installation 189191926, selected-repository mode and only jmwhelan/Fitviewer (1483825863), bot 365023255, no additional App permissions/events. Metadata-only verification tokens were revoked after use.

Applied verified public IDs and passed the in-memory PKCS#8 key to Cloudflare secret stdin. The secret binding name GITHUB_PRIVATE_KEY was verified without retrieving/printing its value. Deployed version 87304b1c-ff87-475d-acad-b448d7ed069a with REPORTS_ENABLED=false. Post-deployment host-to-live verified TLS/enrollment/approval/expiry/disabled-submit checks passed again, with no valid report bodies and zero issue creations; the synthetic credential was revoked. No app endpoint, Store catalog, helper, vehicle or paid-plan change occurred. Real GitHub issue delivery and measured cold/warm Worker RSA CPU are still outstanding acceptance gates; public synthetic issue creation still needs separate owner approval. Updated the guide for GitHub's current Credentials → Key pairs → New key navigation. Final service/setup regression results follow below.

Final key/setup verification: all twenty service/setup tests passed on host Node 24/local Cloudflare D1 with mocked GitHub. The real App/selected-repository verification and post-deployment live checks passed separately. Pending diff scan found no matching lines from the local private key and no common GitHub token patterns. git diff --check passed. Only public identifiers and setup documentation are committed; private-key material remains outside the repository and in Cloudflare secret storage.


## One synthetic public issue + CPU acceptance — completed with CPU finding

Owner authorized the remaining CPU and one public issue tests. Added an exact installation/report-ID/payload-hash acceptance gate while REPORTS_ENABLED=false, fixed synthetic title/body notice, test-gated read-only GitHub check, relevant-value token-cache identity, safe per-instance counters, restart-safe one-ID operator workflow and a timing-only live-tail filter. All 26 local Cloudflare D1/service/setup tests passed, including refusal of every other installation/ID/hash, exact marked issue and duplicate reservation, cold/warm signing path, and stripping raw metadata from metrics. No new dependencies, car modules or database migrations were needed.

Live test created https://github.com/jmwhelan/Fitviewer/issues/1 as the repository-only App bot with exactly the prepared synthetic title/body. Identical POST retry and a new-process GET status both returned #1. GitHub marker count was exactly one; D1 retained one created row/issue number with body NULL. No comment, close, edit or deletion was performed on the issue.

Provider live-tail CPU measurements: seven cold authentication/repository checks used 5,7,9,12,6,9,14 ms; one warm check used 2 ms. Actual issue creation used 9 ms CPU/967 ms wall, duplicate retry 5/110 ms, status 5/71 ms. All sampled outcomes were ok/HTTP 200, but two cold cases exceeded the published Workers Free 10 ms allowance. Therefore CPU/headroom acceptance did NOT pass, and normal reporting remains disabled. Per-instance counters showed fresh instances on cold checks and reuse on the warm check; process-memory token caching is opportunistic. No paid upgrade was made. The next engineering step is reducing/partitioning cold authentication CPU, then re-benchmarking fresh instances before enabling the free-plan service.

Cleanup passed: active canonical version c5a56e45-73c3-4b9b-845c-f82d813365fb remotely inspected with REPORTS_ENABLED=false, no SETUP_* variables and secret binding preserved. Synthetic pairing revoked, plaintext session credential/proof discarded, private report body removed/tombstone retained, temporary timing monitor stopped. No Store release/catalog/app endpoint, helper or vehicle change. Full evidence and sanitized timing artifact: docs/reporting/acceptance-2026-12-04.md and .json. Vehicle tests remain deferred; actual CPU findings are not presented as a pass.


## 0.4.12 — owner-authorized experimental reporting enablement

Owner explicitly requested enabling reporting after the CPU result. Enabled canonical REPORTS_ENABLED=true without changing billing plan, TLS/authentication, quotas, reservation/reconciliation rules or playback/safety behavior. Remote version 5cc9bfb9-0a7d-4e2f-bdf9-3fe18ed23604 was inspected: enabled flag true, no SETUP_* variables, private-key secret binding present. The cold-authentication 14 ms measurement remains an unresolved free-plan risk, not a test pass. Enabled-mode live check passed verified TLS, unauthorized/pending/expired refusal, owner approval and 422 invalid_report for `{}`; it created no new issue and revoked its synthetic credential.

Set the public endpoint in the app and advanced app/helper/package/Store dependency metadata to 0.4.12. This preserves the established paired-version packaging contract; helper/media/decoder binaries and broker/media/Wi-Fi/log-export code were verified byte-identical to 0.4.11. Added required reporting modules/endpoint checks to packaging and made the release validator read the reviewed manifest version. No native rebuild or actual vehicle action.

Validation: all seven host app suites and all 26 backend suites passed. All seven suites passed against final packaged scripts on pinned Linux Node 8.16.2 with public networking disabled. Packaging/sample pixel/index checks, USB discovery/hashes/both installer validators, Store catalog/dependency/helper validation and ZIP CRC passed. Offline declared-input Store build passed on pinned image sha256:78ac43d688d9f69590fa1a85e77e257eefe2ec2ec8b9c532622f2a4563d6ca3e as uid 10001, no network, read-only root and 200 MB temporary cap. Ten log-export tests passed. Package scan found no matching lines from the owner-provided App key or common GitHub token patterns; FFmpeg corresponding-source archive matches the published SHA-256. No additional live issue was created. Publication verification follows below.


0.4.12 publication complete: https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.12, tagged from reviewed source 3f98d49dd701f597d7ae7db03529d8a0c47bbfa3. All five GitHub asset sizes/SHA-256 digests matched the validated local files before the dedicated catalog release was advanced. The public pinned Store reader then discovered both components at 0.4.12 and verified both downloaded package hashes against the local catalog. App/helper/source/USB artifacts are available; the previous catalog was saved locally for rollback. Reporting remains live in version 5cc9bfb9-0a7d-4e2f-bdf9-3fe18ed23604, with enrollment required and the recorded CPU limitation unchanged. No new public issue, billing-plan change, on-car install or vehicle configuration action occurred. First real-MGU enrollment/TLS/preview/send acceptance remains an owner-operated manual gate.


## 0.4.13 — recording progress after decoder readiness

Owner supplied the sanitized USB export fitviewer-log-20261206T175626Z-ede9d4fe.txt and confirmed that a picture appeared briefly. The 2026-12-06 recording attempts log video_ready followed by invalid_reply 1–4 ms later on three attempts. One other attempt reaches video_ready and then too_large/workerExit 5 approximately sixteen seconds later; an earlier attempt has packet_read/workerExit 2. December 4 unsupported 2560x1440 entries are historical and do not prove the current clip's dimensions or current helper state. The exported USB helper version 0.4.6 is a hardcoded label in log_export.py, not evidence of the installed helper version. Remote bytes:0 is also not proof no media was read: media.c only initializes that diagnostic count from a local input stat.

Source inspection established an app/helper protocol mismatch: broker.py emits recording progress while its background preparation job remains active, including after the decoder emits ready. local-sample.js only accepted progress before ready, then stopped playback on the next valid progress event. Added a regression that failed on the original code with the exact ready→progress sequence, then fixed the handler to accept recording progress throughout playback while keeping playing/paused status. Message size checks now apply to each newline-delimited frame and the unfinished remainder rather than an arbitrary coalesced socket chunk. Oversized frames/remainders and terminal too_large still stop playback. No native, quota, recording-control, Wi-Fi or vehicle-safety change.

The separate size/space and packet-read failures are NOT fixed by this change. The current native reader has 256 MiB input/output bounds and other packet/frame/time/I/O limits; this export's detail=started/exit=5 cannot distinguish the exact cause. No limit is raised and no hardware/full-recording success is claimed. Subsequent on-car logs and approximate clip length will help isolate the remaining issue.

Host regression initially failed as expected, then passed with valid progress before/after ready, coalesced updates larger than 2048 bytes total, paused-state retention, terminal quota failure and both oversized-frame/remainder refusals. All seven host app suites passed after the main fix; final packaged compatibility/publication checks follow below. App/helper metadata advanced together to 0.4.13 for Store dependency compatibility; helper implementation/binaries remain unchanged. No on-car install is performed.


0.4.13 final host/package validation: all seven app suites passed against the final packaged scripts on pinned Linux Node 8.16.2 with no public network. Docker was initially stopped; its existing Desktop engine was started, then checks succeeded. Sample/index/pixel verification, USB discovery/sizes/hashes/both installer validators, Store catalog/repo/dependency/helper validation, ZIP CRC and package credential-pattern scan passed. The pinned offline Store build passed as uid 10001 with no network, read-only root and 200 MB temporary cap. All helper files, native binaries and units except version metadata match 0.4.12 byte-for-byte. No backend or vehicle action occurred. Publication results follow below.

0.4.13 publication verified at https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.13 from source 038f9d97d65592a81cbe609c27ea7af0fa82b77e. All five GitHub-reported asset sizes/digests matched validated local files before catalog advancement. The public Store reader then discovered both 0.4.13 components and verified both downloads against their hashes. This publishes the app protocol/framing fix only; no source-native/helper behavior, size limits, backend or vehicle configuration changed. Real-MGU retest is pending; the separate too_large/packet_read failures remain unresolved and should not be described as fixed.


## 0.4.14 — bounded consumed-data cache for too_large

Owner requested fixing the separate too_large failure. Source confirms both network reads and cumulative Annex-B output were limited to 256 MiB for the whole session, even after the decoder consumed earlier data. This is a confirmed failure mechanism, not proof of the precise guard hit by the supplied detail=started/exit=5 log. The new reader separates the resident payload window (256 MiB) from lifetime input/output budgets (2 GiB each). Existing 4 MiB access-unit, 36,000-frame, 610-second timestamp/session, codec/dimension, memory-allocation, same-camera network and initial free-space limits remain. No camera write, recording-stop, OEM, Wi-Fi, visibility, authentication or safety-policy change.

FitViewer-only decoder feedback identifies the clean SPS-bearing keyframe before min(displayed position, playback clock) minus five seconds. Broker validates bounded monotonic offsets and atomically writes a private fixed 16-byte offset/monotonic-time file; no paths, clip contents or new public diagnostic fields. Producer validates same-owner regular-file identity/size, freshness and written bounds, then uses Linux KEEP_SIZE|PUNCH_HOLE on only a rounded-down consumed prefix. MGYI v1 absolute offsets stay unchanged. The producer backpressures at capacity while fresh consumer feedback remains available; pause cannot discard unread frames. Missing/stale feedback at capacity, local I/O, cancellation/session expiry and unsupported reclamation stop safely. Unsupported filesystem/kernel support retains the old bounded accumulation behavior until full; no unbounded fallback. Original RideTube's decoder protocol stays unchanged through YTDEC_FITVIEWER guards. Internal backwards seeking into reclaimed data is unsupported; the app only exposes pause/resume and fresh-session restart. Input budget failures use existing invalid_length diagnostic; packet/output/time guards retain size_or_space; cache/feedback/storage failures use local_io, all within the existing privacy contract. No backend schema/deployment is required.

Host validation so far: make -C native/ytdec test passed original + FitViewer fake-decoder suites, including clean-keyframe retention, simulated reclaimed prefixes, long paused idle/flush and resume. make -C native/fitviewer-local test-window passed 384 MiB lifetime with <=256 MiB allocated payload on isolated Linux tmpfs, retained-byte integrity, invalid/out-of-range/stale/symlink feedback, pause backpressure, cancellation and session expiry. python3 -B tools/test_fitviewer_cache_stream.py passed the actual FFmpeg reader on 1,200 synthetic H.264 frames (40 seconds), a test-only 16 MiB window, multiple reclaimed prefixes and complete Annex-B SHA-256 equality to FFmpeg's reference. The initial 8 MiB test window stalled because five-second keyframe retention plus alignment could exceed it; corrected the fixture window rather than dropping retained data. Test-container noexec and final-rename races were corrected. Nine broker tests, all seven app suites, native resolution/pixel-hash and unsupported-size/10-bit rejection passed. Pinned target builds and decoder imports/ABI checks passed before the final fallback refinement; final validation/publication follows. These are host/synthetic/cross-build checks, not camera, GPU or MGU acceptance.

Manual gate: owner-operated parked install of paired 0.4.14 artifacts, retry the failing recording for its complete duration (within documented session budgets), pause long enough to idle the decoder then resume, verify recording continuity and capture any failure log. MGU kernel/filesystem hole punching, actual high-bitrate cache behavior and hardware resource use remain unverified. Do not install or change the vehicle automatically.

Final source checks: the refined cache starts reclamation only above half the window; unsupported hole punching does not prematurely break short clips and is tested as a bounded accumulation fallback. Fresh consumer advancement resumes a blocked producer; cancellation while blocked completes within the test's 2.5-second bound. Production-window, real-reader integrity and nine broker tests passed again after these refinements. Target media build passed the pinned glibc/loader ABI check. The original and FitViewer decoder tests and target checked imports passed. New broker lifecycle coverage verifies actual consumed-event routing to the fixed private feedback file, atomic replacement and symlink refusal. Public diagnostic schemas and the live reporting service remain unchanged.

Final UI audit found a separate recordings.js metadata check rejecting files above 256 MiB before opening the helper. Added a 384 MiB selection regression, observed it fail against the old guard, then updated the UI to the bounded 2 GiB session budget and explicit status text. Added >2 GiB selection refusal and actual player-session integration coverage using a 384 MiB listing. Updated vehicle acceptance steps; earlier version-specific test sections remain historical. Rebuilt artifact validation follows this final UI change.

0.4.14 final artifact validation: all seven app suites passed on host and final packaged Linux Node 8.16.2. One Node 8 run transiently failed the unchanged log-clear flush assertion at tools/test_fitviewer_logs.js:70; rerunning that suite and the remaining suites passed, with no logging implementation change. The corrected 384 MiB autoplay and >2 GiB refusal regressions passed on both runtimes. The final offline Store declared-input build passed without network, as uid 10001/read-only root/200 MB temporary cap. USB discovery, both installer validators, local catalog/dependency/helper hashes, sample decoded-pixel/index validation, final ZIP CRC and archive credential-pattern scan passed. The isolated Linux HTTP pipeline passed supported/slow/range/1440p/TS input, malformed/missing/unsupported responses, cache ownership/symlink handling, custom-camera settings and live recording-status refusal using the real native reader and a simulated decoder. RTSP host isolation and the 18-second five-second-keepalive regression passed. No private footage or actual GPU/camera was used. The final decoder embeds source revision 3a92ab7 and passed checked imports; media reader passed pinned target ABI. Unpublished intermediate 0.4.14 build folders were retained under explicit backup names before final repackaging; only the final validated artifact set will be uploaded. No backend/vehicle action or new issue creation.

0.4.14 published and verified: https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.14 from source a9050661157b13bc7d85b29336e5fa29d031a8c2. GitHub required the full commit SHA after rejecting the short target; the successful release is a prerelease, not latest. All five uploaded asset sizes and SHA-256 digests match the final local files. Saved the previous public catalog for rollback, advanced the dedicated catalog release, then the pinned public Store reader discovered both 0.4.14 components and verified both downloaded hashes. Source and generated deployment inputs are pushed. No actual vehicle install, MGU configuration, backend deployment or new GitHub issue occurred. Remaining acceptance is actual MGU filesystem reclamation, sustained clip playback and recording/resource behavior; separate packet-read failures remain unresolved.


## 0.4.15 — header spacing and cached two-column recordings

Owner supplied a photo showing sidebar branding tight below the OEM red header line and requested spacing on all tabs, persistent instant recording lists, separate date/time and filename columns, and left-aligned list controls like Live. Audited app sidebar/playback geometry and pinned kit placement: full renderer crops logical y<38. Added a shared logical content inset of 72, lowered sidebar branding/navigation and all three primary-tab headings/content, reduced/repositioned Settings cards to keep lower controls in bounds, and recomputed video/control center. No upstream kit/renderer/native helper code changed. Recordings now draws two text columns inside a single full-row touch/rotary target and places Refresh/Previous/Next in a vertical centered strip at x320, matching playback controls. Native fallback retains combined date/name row labels and existing OEM navigation; the new precise columns/strip use the renderer canvas.

New recording-cache.js asynchronously loads a fixed private app-data file with same-owner/single-link/regular-file/no-follow checks and bounded read (2 MiB), validates schema/timestamp/paths/size/time and at most 5,000 entries, and keys the list to hashed HTTP API/recording-base settings. Validated metadata only is saved by serialized atomic private 0600 writes. Interrupted staging files are removed using only the fixed private .new name (no symlink traversal). Cache I/O failure does not block live listing or playback and retains the in-session cache. Stored lists display immediately after local load while read-only camera refresh proceeds. Failed refresh retains marked cached rows; hidden rows/names clear, pending requests cancel, and late replies cannot overwrite the cache/UI. Successful empty refresh clears stale listings. Camera address changes do not reuse another endpoint's list. Cached SD contents can be stale until refreshed. No clip footage, raw diagnostics or cloud data is cached; camera filenames stay out of exported logs/reports.

Host tests: all eight app suites passed on Node24 before the final staging recovery refinement. New tests cover persisted restart loading before any camera reply, file0600/defensive copies/address isolation, cached selection, failed refresh retention, empty refresh, hide/cancel/late replies, corrupt/oversized/path-traversal/symlink files and unwritable-storage fallback. Renderer tests verify distinct column coordinates, left-strip placement, changed-camera isolation and cached-return rows; existing control-center/tall layout expectations updated. Rendered and visually inspected synthetic Live/Recordings/Settings PNGs under ignored dist/ui-preview-0.4.15: header gap, readable columns, no overlapping row/control/card content. Previews do not include the actual MGU overlay and need vehicle acceptance.

The photo also shows Invalid playback service reply, but lacks version/protocol diagnostics; current code already accepts post-ready recording progress. This layout/cache release does not claim a new diagnosis or playback-service fix. Current real-MGU export is needed to investigate a persistent failure after paired update. No on-car installation/configuration, camera recording writes, playback budget/native changes, OEM/safety policy changes or backend deployment. App/helper metadata advanced together to 0.4.15 under the established Store pairing contract; final package checks follow.

0.4.15 final local/package checks: all eight app suites passed after final staging-file recovery changes on host Node24 and final packaged pinned Linux Node8.16.2, without public networking. The renderer fixture now displays five rows with realistic timestamps/long filenames and passed visual review. New cache persistence/restart, interrupted-write recovery, privacy/path/bounds and failed-refresh cases pass. Offline declared-input Store build passed as uid10001/read-only root/no network/200 MB temp cap. Sample index/decoded pixels, USB discovery/hash/dependency checks, both installer validators, ZIP CRC and targeted archive credential-pattern scan passed. No private list-cache data is in packages. Every helper package file except component.json is byte-identical to 0.4.14, including decoder/media binaries and all broker/Wi-Fi/log-export code; no native rebuild or backend change needed. Corresponding FFmpeg source SHA-256 matches the pinned release archive. Final source whitespace checks pass; publication verification follows.

0.4.15 publication verified: https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.15 from source 2c55a074c33df663e5b9293c8224226739892e43. All five GitHub uploaded asset sizes/SHA-256 digests matched the final local files before updating the dedicated catalog release. Previous catalog retained locally for rollback. Public pinned Store reader discovered both 0.4.15 components and verified both downloaded package hashes. Source and Store deployment inputs pushed. No actual vehicle install/configuration, native implementation/binary change, backend change or new issue creation. Real-MGU layout, cache restart speed and touch/rotary acceptance remain owner-operated manual gates; photo playback error remains undiagnosed by this update.


## 0.4.16 — recording-list retries/order and playback diagnostic preservation

New December 7 photos show two recent camera_error timeout entries, then media_failed [recording] prepare/started workerExit2. December 6 invalid_reply/too_large entries in that same log page remain historical. Owner confirms paired 0.4.15 and a brief picture before failure, so this is ongoing playback/read/cache failure evidence rather than no decoder startup. The screenshots alone do not identify the exact native error. Do not claim root cause or actual vehicle fix.

Added pure newest-first recording-order logic to both fresh listings and cache validation/loading. Parse validated numeric camera date/time (ISO offsets when supplied) without host-local timezone dependence; fall back to common YYYYMMDD_HHMMSS filename dates. Invalid/unknown dates go last and equal dates retain input order explicitly for Node8's unstable sort. Existing metadata is not mutated. API list3015 alone now gets up to three read-only attempts for timeout/network errors, 10-second attempts by default, 250/500ms backoff, roughly31s total. Invalid XML, oversize, HTTP errors and camera write/control requests are not retried. Visibility/config cancellation clears requests/backoff. Existing private cached rows remain available while waiting.

Native diagnostic defect reproduced: creating an error file after video exhausts storage can fail ENOSPC and leave Python's earlier started marker. Reserve one4096-byte private no-follow diagnostic block before writing media, overwrite/truncate that already allocated block on failure, atomically replace the marker, and remove the reserve on success. Full isolated Linux tmpfs regression proves late allocation fails while the reserved local_io diagnostic survives. ENOSPC/EDQUOT from video/index writes now classify as size_or_space/exit5 rather than ambiguous local_io/exit2; other I/O/cache errors retain local_io/exit2. The reservation is a diagnostic fix, not evidence that the owner's failure was disk exhaustion. No new public diagnostic fields/enums or backend deployment.

Recording-only network startup bound increased12→30s and I/O/read callback5→10s to tolerate slower SD reads. Live remains unchanged. Same-camera connect allowlist, codec/frame/memory,256MiB resident/2GiB lifetime/session limits, recording preservation, cancellation, visibility, Wi-Fi/OEM/safety policy remain unchanged. No automatic playback retry, transcode, full-video download or on-car action.

Validation: nine app suites passed on host Node24, including fresh/cache order, filename fallback, invalid calendar dates, timezone offset equivalence, non-mutating stable ordering and timeout→timeout→success with exactly3 requests; malformed reply no retry, exhausted retry bound and cancellation prevent later attempts. Existing UI autoplay now asserts first/newest row. Pinned media target build/ABI check passed. Native full-storage diagnostic,384MiB bounded-window/cancellation, actual FFmpeg1200-frame streamed hash,1440p pixel hash/dimension/10-bit rejection passed. Isolated Linux real-reader HTTP fixture passed a six-second initial camera delay beyond the old5s limit plus existing slow/range/1440p/TS/error/cache-ownership/recording-preservation cases with simulated decoder. A fixture's initial Python nonlocal scoping error was corrected to handler-class state; final fixture passed. These are host/synthetic/cross-build checks only. Final packaged Node8/Store and publication checks follow.

0.4.16 final package validation: all nine suites passed against final packaged pinned Node8.16.2 scripts. The pre-existing log-clear fixture failure recurred; inspection found two simulated logger instances could concurrently write the same .new path while the reloaded instance normalized records. The fixture now flushes the reloaded instance before resuming writes from the original; targeted packaged logging plus remaining suites passed. No production logging implementation changed. Offline Store build passed as uid10001/read-only root/no network/200MiB temp cap. Sample index/decoded pixels, USB/Store discovery, both installer validators, dependency/artifact hashes, final ZIP CRC, archive credential-pattern scan and corresponding FFmpeg source hash passed. Media target ABI passed; decoder remains unchanged. Native HTTP/cross-build/storage tests above passed; publication verification follows. No actual MGU playback success is claimed.

0.4.16 published and verified: https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.16 from source9cfe6c518de2667ad61a3a226db23f36381d5cd6. All five uploaded artifact sizes/SHA-256 digests matched local validated files before advancing the public dedicated catalog. Previous catalog retained locally for rollback. Pinned public Store discovery found both0.4.16 components and verified both downloaded hashes. RTSP cross-host refusal, indexed frames and18-second keepalive regression also passed with final native binary. Source and deployment inputs pushed. No vehicle install/configuration, backend change or new issue creation. Playback remains an on-car candidate, not a confirmed resolution of the brief-picture/exit2 failure; a fresh text export after a failed attempt is the next diagnostic gate.


## 0.4.17 — precise size/storage guard diagnostics

Owner supplied a read-only SSH storage check: /var/opt10.8G total,9.4G available,8% use and current playback cache8KiB. BusyBox1.27.2 df does not support-i. This makes ordinary current disk exhaustion unlikely but does not exclude UID quotas, past transient allocation, media packet/time/frame budgets or cache cleanup. Owner explicitly requested replacing the grouped error with exact guard diagnostics; no limit change authorized or made.

Native media exits40–52 now identify individual existing timestamp, duration/backwards, packet-empty/4MiB,36k-frame,2GiB prepared/input,ENOSPC,EDQUOT,other write/cache and initial384MiB free-space conditions. Broker classifies40–49/52 as too_large and50/51 as media_failed, retaining workerExit. New pure app media-guard mapper renders readable player/error-log reasons. Numeric codes fit the existing 0..255 diagnostic/report contract, so no new field/enum, cloud migration or backend deployment is needed. Historical exit5 remains generic. The USB text export retains exact codes and includes a static guard legend; its misleading hardcoded helper0.4.6 label is replaced by a factual export-format1 label. Raw camera paths/URLs/OS text remain excluded. Private JSON can still be obtained by SSH without USB.

Host verification so far: all nine app suites passed, including all readable code mappings, numeric retention and refusal to misclassify wrong-stage/legacy events. Native C tests trigger each timestamp/packet/frame/output guard, check input budget boundary and disk/quota/write/cache classification, and retain the real full-tmpfs reserved-diagnostic regression. Target media rebuilt with pinned compiler/ABI checks. Broker lifecycle fixture injects actual worker exit44 and verifies too_large + unchanged44 reaches client. Eleven USB-export tests pass, including code retention/legend. The initial preflight edit also matched a legacy download branch and caused an indentation error; corrected before successful broker/app tests; legacy download behavior stays unchanged. Final initial-space/export and package checks follow. No actual vehicle, camera, OEM, Wi-Fi, service privilege, playback budget or backend change; no success-on-car claim.

0.4.17 final host/package verification: all nine suites passed on host Node24 and final packaged pinned Linux Node8.16.2 without public networking. Ten broker tests (including actual exit44 routing and initial free-space52 refusal), eleven USB-export tests (exact numeric JSON code retention and fixed legend), native guard/full-tmpfs tests and pinned target ABI passed. Real FFmpeg1200-frame stream hash and1440p source/pixel/dimension/10-bit checks passed. Offline declared-input Store build passed as uid10001/read-only root/no network/200MiB temp cap. USB discovery, both installer validators, component dependency/hash checks, sample pixels/index, final ZIP CRC and credential-pattern scan passed. Corresponding FFmpeg archive matches the pinned source SHA-256. No public schema, reporting service, OEM/vehicle configuration, decoder ABI or safety policy change. The ordinary-space evidence is recorded; exact on-car cause awaits a new diagnostic event.

0.4.17 publication verified: https://github.com/jmwhelan/Fitviewer/releases/tag/v0.4.17 from source d6d4517c8f2743a79ae73b00efd617e8e8751d52. All five uploaded sizes/SHA-256 digests matched local validated assets before advancing the dedicated public catalog; previous catalog saved locally for rollback. Public pinned Store reader then discovered both0.4.17 components and verified both downloaded package hashes. Source/deployment inputs pushed. No vehicle install/configuration, backend deployment or new issue creation occurred. Next owner-operated gate: retry the same recording and retrieve the newly identified guard from player/log/JSON; older grouped exit5 cannot be diagnosed retrospectively.
