# Fit Viewer vehicle test plan

## USB discovery retest with Fit Viewer 0.4.6

After owner approval, update both Fit Viewer and Fit Viewer local playback to 0.4.6 while parked using the matching ZIP. Confirm the helper update has completed (a pending tool update may require the next normal head-unit start).

1. Use the same USB drive that MGU Store can read. In Settings → Logs → Copy logs to USB, select Refresh drives, then select the drive. Expect Saved: FitViewer-logs/fitviewer-log-….txt.
2. Check the text file on a computer. Existing USB files must remain intact. Retry with a removed drive: expect a safe refusal, not a saved result.
3. If the drive is still missing, send the exact new status text: no mounted drive, read-only, unverifiable backing device or helper unavailable. Do not reformat or change permissions just to investigate this report. MGU Store visibility proves readability, not write permission.

The host tests reproduce discovery false negatives but do not establish the owner's exact mount type or on-car success.


## Taller video and rotary controller with Fit Viewer 0.4.5

After owner approval, update both Fit Viewer and Fit Viewer local playback to 0.4.5 while parked using the matching USB ZIP. No automated on-car installation is authorized.

1. Open Live: video should extend to the narrow status footer with preserved aspect ratio; compact triangle and square buttons should start/stop it. Check touchscreen operation.
2. Rotate the BMW controller through Live, Recordings, Settings and playback controls. The focus ring should move; pressing should activate exactly once. Check native Settings subpages and Back, then return to drawn navigation.
3. Leave the app or lose focus during playback: video must stop/hide and fallback input must stop. Confirm MGU Store and OEM functions still operate normally. Verify camera recording remains intact.
4. If navigation fails, capture whether focus moves, whether pressing works and which page fails. Check Settings → Logs for controller_unavailable. Host simulations cannot establish device signal availability or hardware routing.

The 0.4.4 recording investigation below still applies; 0.4.5 does not claim to fix recorded playback.


## Download worker and progress retest with Fit Viewer 0.4.4

The owner's new photos show a failed recording with `download/started`, several camera-request timeouts, and the generic camera-video error. The owner confirms Live still plays after the recording failure in the same session. This narrows the current investigation to recorded-file download/worker handling; it does not prove transferred bytes, a codec problem, global Wi-Fi failure or a specific worker crash. `started` is a checkpoint, not a successful HTTP transfer.

Version 0.4.4 fixes the reporting gap: failed workers include their process exit code or terminating signal, and unexpected Python errors include an allowlisted exception type and last download step. No exception text, path or URL is logged. Successful reads display downloaded MB and total size when supplied. Recording HTTP requests explicitly use `Connection: close` and consume available chunks rather than waiting to fill a 128 KiB read; timeout, file-size and free-space limits are retained.

After owner approval, update both **Fit Viewer** and **Fit Viewer local playback** to **0.4.4** while parked, using all three files in `dist/fitviewer-usb-0.4.4/mgu-repo/fitviewer/` or the matching ZIP. Wait for a pending tool update to finish at the next normal head-unit start.

1. With logging On, retry a completed SD recording. Note whether the MB counter appears and increases before failure. Stop explicitly or leave the app to cancel if needed; do not change camera recording settings.
2. Send the exact new player message and preferably a USB text log from **Settings → Logs → Copy logs to USB**. New error fields distinguish `workerExit`, `workerSignal`, `exception` and `step`, alongside existing HTTP/media metadata. The previously captured `download/started` entry cannot be backfilled.
3. Verify Live still starts after the recording attempt with recording intact. Do not change Wi-Fi or URLs solely because the old generic message mentions Wi-Fi; these photos do not establish that the network is the cause.

The actual recording failure is still unresolved pending the new process/step evidence. No BMW installation or configuration change was performed. Host/simulated tests do not establish the head unit's exact worker termination cause.


## Recorded-video failure diagnosis with Fit Viewer 0.4.3

The owner's live-stream photo confirms real on-car video rendering, while the later log photo shows only `media failed [recording]`. The owner reports failure after several seconds. That generic event covers HTTP transfer and file preparation; it does not identify the actual download status, recording codec, resolution or finalization state. Version 0.4.3 reports those stages separately, without logging filenames, URLs or footage. It is a diagnostic update, not a claim that the owner's recording problem is fixed.

After owner approval, install both **Fit Viewer** and **Fit Viewer local playback** 0.4.3 while parked, using all three matching files in `dist/fitviewer-usb-0.4.3/mgu-repo/fitviewer/` (also in `dist/fitviewer-usb-0.4.3.zip`). If the helper is pending, check after the next normal head-unit start.

1. Keep logging On. Try a completed recording from earlier on the SD card, then repeat the recording that failed. Do not stop or change camera recording to finalize a file for this test.
2. Photograph the new player error and the corresponding entry in **Settings → Logs**. It should now distinguish download/HTTP status or incomplete transfer from prepare/container parsing, packet reading and unsupported video. Codec/resolution are included where the media reader knows them. An HEVC recording explicitly reports that playback currently requires H.264; excessive resolution reports the existing 1920x1080 limit. This does not add HEVC decoding or on-car transcoding.
3. Prefer **Copy logs to USB** and share the text report if USB copying works. Stage, detail, HTTP status, byte count, codec and dimensions are safe allowlisted fields; sensitive clip paths and addresses remain excluded. Old stored `media failed` events lack this detail; a new attempt is required.
4. Check Live still works with camera recording intact. The sustained-live, recording-continuity, recovery and OEM-operation acceptance checks remain pending even though a live frame is now confirmed on the BMW.

The Linux regression fixture now also needs `native/fitviewer-local/build/media-tests/hevc.mp4`. Generate a synthetic unsupported-codec sample with:

```sh
ffmpeg -hide_banner -loglevel error -f lavfi -i color=size=64x64:rate=1 -t 1 -an \
  -c:v libx265 -threads 1 -x265-params pools=1:frame-threads=1:log-level=error -tag:v hvc1 \
  native/fitviewer-local/build/media-tests/hevc.mp4
```

Use the existing Linux playback fixture command after rebuilding `make -C native/fitviewer-local target`. It verifies supported MP4 and MPEG-TS, HTTP 404, text/XML replies, corrupt data, HEVC rejection and live RTSP through the real media tool with a stand-in decoder. These are simulated-camera tests; they do not identify the owner's actual recorded-file failure.


## Error logs and USB copy with Fit Viewer 0.4.2

After owner approval, while parked with safe power conditions, copy the three files from `dist/fitviewer-usb-0.4.2/mgu-repo/fitviewer/` to `mgu-repo/fitviewer/` on the USB drive, replacing the catalog. They are also in `dist/fitviewer-usb-0.4.2.zip`. Update through **MGU Store → USB** and confirm **Fit Viewer** and **Fit Viewer local playback** both show **0.4.2**. If the tool/socket update is pending, check after the next normal head-unit start. The new helper is required for USB copying.

1. Open **Settings → Logs**. Error logging defaults to On and its state persists. **View recent errors** shows the latest errors first with paging; **Show all events** also shows the playback context around them. Errors from older versions cannot be reconstructed by this new logger: retry the action that failed, then open Logs.
2. Retry the local test clip, a selected recording and Live with camera recording intact. Any new heartbeat, decoder, helper connection, format or camera HTTP failure should appear in the viewer. Confirm heartbeat reason and any network errno/HTTP status are readable. Successful starts and stops appear under Show all events.
3. Turn logging Off, reopen the app and verify Off remains selected. Re-enable it before further diagnostics. **Clear stored logs** clears the app's diagnostic history; it does not delete copies already on USB. Logging retains the latest 200 sanitized events, with a 128 KiB file/read bound. Older events fall out of the bounded history. The SDK's separate runtime log and system journal are not included in exports.
4. Connect an already-supported USB drive and choose **Logs → Copy logs to USB → Refresh drives**. Select the intended drive to start a manual copy. Expect **Saved: FitViewer-logs/fitviewer-log-<UTC timestamp>-<suffix>.txt**. Wait for confirmation before removing the drive. Copying can finish after leaving the screen; it never starts automatically on an error.
5. Read the file on the Mac. It should contain app/helper versions and structured diagnostic events with timestamps, elapsed times, safe error codes and playback mode. Camera URLs, credentials, network names, clip names/paths and footage must be absent. The head unit's wall clock may be inaccurate; elapsed times apply to each app run. Send this text file when reporting the error.
6. With no suitable USB mounted, expect **No writable USB drive found**. The helper uses the Store's `/media/<drive>` convention and standard `/dev/sd*` block-backed media. Unsupported mount locations/filesystems or insufficient mount permissions can prevent detection/copying; it does not mount, reconfigure, format or change drive permissions. Read-only drives, insufficient space and removal during copying must fail without overwriting existing files. The helper refuses additional copies when ten matching log files are present; remove old copies on the computer when needed. An unconfirmed or power-interrupted copy may be incomplete—check before retrying.
7. Confirm normal playback, OEM UI and RideTube remain functional. No unattended BMW install or configuration change was performed. Actual USB detection, systemd filesystem restrictions, mount ownership and writes on this MGU remain a separate acceptance gate despite the host/Linux simulations.


## Playback heartbeat retest with Fit Viewer 0.4.1

The owner's two photos show the 0.4.0 sidebar rendering and the same **Playback session expired** message for a selected recording and Live. They do not establish clock skew, exact expiry timing, camera reachability at failure or decoder behavior. Version 0.4.1 removes the app/helper absolute-clock comparison and allows 1.5 seconds between numbered heartbeats, measured only by the helper. Visibility and connection loss still stop playback immediately.

After owner approval, while parked with safe power conditions, copy the three matching files from `dist/fitviewer-usb-0.4.1/mgu-repo/fitviewer/` to the USB drive's `mgu-repo/fitviewer/` folder, replacing the catalog. They are also in `dist/fitviewer-usb-0.4.1.zip`. Update through **MGU Store → USB** and confirm **both Fit Viewer and Fit Viewer local playback are 0.4.1**; the heartbeat wire format changed. If the helper update is pending, check after the head unit's next normal start.

1. First choose **Settings → Local test clip**, then Play. Expect video, pause/resume and replay. Leave Fit Viewer: the surface must hide and the helper must stop. Return and explicitly select Play again.
2. Connect to the camera Wi-Fi, refresh Recordings and play one supported clip. Try Live only with recording intact. Confirm normal recording before, during and after the test.
3. If playback fails, photograph the exact new text and note whether video appeared, whether failure was immediate or delayed and which mode was selected. New messages distinguish **Playback helper heartbeat timed out**, **Playback protocol mismatch** and **Viewing session ended**. The protocol mismatch message requires checking both installed versions. Network, media and recording-confirmation errors remain distinct.

Host and Linux simulations passed; real BMW rendering and expiry behavior require this retest. No installation or on-car configuration change has been performed by the agent.


## Sidebar and camera addresses with Fit Viewer 0.4.0

Owner approval is required before installation. With the BMW parked and safe power conditions, copy the three files from `dist/fitviewer-usb-0.4.0/mgu-repo/fitviewer/` to `mgu-repo/fitviewer/` on the USB drive, replacing the catalog. The same files are in `dist/fitviewer-usb-0.4.0.zip`. Update through **MGU Store → USB** and verify both **Fit Viewer** and **Fit Viewer local playback** show **0.4.0**. Both are required for configurable camera playback and the updated native connection guard.

1. Expect a left sidebar with **Live**, **Recordings**, and **Settings**, with camera, list, and gear icons. Check touch and rotary selection. Live opens without automatically starting a network stream; Play remains explicit.
2. In Settings, verify camera addresses, Wi-Fi, camera checks, camera information, vehicle signals and the local test clip are accessible. Return from every native screen with the HMI Back control; the Settings page should remain selected. The kit preserves HMI/native controls if renderer input routing is unavailable; Recordings then uses the native list.
3. In **Settings → Camera addresses**, select a field and replace its full address with the HMI text editor, then confirm OK. Back/cancel must preserve the old value. Invalid values must show an error and preserve the working configuration. A successful save must survive closing and reopening Fit Viewer.
4. **HTTP API address** defaults to `http://192.168.1.254/`. The client appends its read-only `?custom=1&cmd=...` queries to that path. **Recording base address** is optional; blank uses the HTTP API origin (same IP and port). A custom base must end in `/`; the validated SD-card path is appended underneath it.
5. **Live RTSP address** is optional; blank keeps camera URL discovery. An explicit value uses that stream directly, with the normal codec and recording checks. **Fallback RTSP address** is optional; blank uses `rtsp://<configured camera IP>/xxx.mov` when discovery is unsupported. Changing the HTTP camera IP automatically changes these blank defaults. Clear any old explicit overrides before changing to another IP, then set new overrides as needed.
6. Addresses currently support IPv4, explicit ports and plain HTTP/RTSP paths. All fields must refer to the same camera IP. Authentication, hostnames, URL queries/fragments and encoded path segments are not supported. These settings change connection addresses; they do not add new camera commands or codecs. **Reset camera addresses** restores all defaults.
7. Refresh Recordings, play a supported recording and test Live preview with recording intact. Switching the sidebar, losing foreground/focus, opening another HMI screen or losing the helper/renderer must stop playback and hide video. Confirm camera recording and OEM functions before, during and after the checks. Do not drive to test the temporary gear/speed-independent policy.

Host previews are generated from the actual UI recorder with `mkdir -p dist/ui-preview-0.4.0` followed by `FITVIEWER_PREVIEW_DIR=dist/ui-preview-0.4.0 node tools/test_fitviewer_ui.js`. The preview uses synthetic metadata, with no live camera or vehicle. Actual BMW sidebar placement, touch/controller interaction, text-editor behavior, video rendering and recording preservation remain manual acceptance checks.


## Feature validation with Fit Viewer 0.3.6

This version implements the temporary policy in IMPLEMENTATION_PLAN.md: Fit Viewer's features no longer depend on Park, zero speed, fresh vehicle signals or Passenger viewing. The Passenger viewing menu is removed. Vehicle signals remain diagnostic only. Earlier sections below describe historical releases and their former eligibility checks.

Owner approval is required before any BMW installation. With the vehicle parked and safe power conditions, copy all three matching files from `dist/fitviewer-usb-0.3.6/mgu-repo/fitviewer/` to `mgu-repo/fitviewer/` on the USB drive, replacing the previous catalog. The same folder is in `dist/fitviewer-usb-0.3.6.zip`. Update through **MGU Store → USB** and confirm both **Fit Viewer** and **Fit Viewer local playback** show **0.3.6**. Both must be updated because their playback heartbeat protocol changed. If the tool is pending, wait for the next normal head-unit start.

1. Open Fit Viewer. Expect no Passenger viewing menu and no waiting-for-Park messages on Local test clip, Recordings, Camera checks or Wi-Fi. Missing Vehicle signals must not block these screens.
2. Play, pause, resume and stop the local clip. Leave the app during playback: video must disappear immediately and must stay stopped when returning until Play is selected again.
3. With camera Wi-Fi connected, run Camera checks and refresh Recordings. Select a supported H.264 recording and Play. Expect playback or a specific connection/storage/format error, never a Park or passenger-consent prompt.
4. Try Live preview only with normal camera recording intact. It must still refuse or stop if recording cannot be confirmed. Check recording before, during and after the test.
5. Wi-Fi pairing and saved-network switch/return remain explicit button actions. Reported wireless projection must still block switching; changes made outside Fit Viewer must not cause an automatic return or unexpected join.
6. Confirm OEM UI and RideTube still work and no video remains after exiting Fit Viewer. Stop testing if the unit becomes unstable or resource use is concerning.

Host and isolated Linux simulations cover missing, stale and non-Park vehicle evidence. These checks do not require driving. Actual camera playback, recording preservation and OEM operation remain manual vehicle acceptance gates.


Camera reachability and model display passed with 0.1.2. The owner's 0.1.4 photo confirmed that the alternate selector feed reports `P`. The 0.2.1 photo shows the BMW rendering the bundled local test clip.

## Temporary video storage with Fit Viewer 0.3.5

Copy the three matching files in `dist/fitviewer-usb-0.3.5/mgu-repo/fitviewer/` to the same location on USB. While parked, update in **MGU Store → USB**. Confirm both **Fit Viewer** and **Fit Viewer local playback** show 0.3.5 installed. If the helper shows as pending, check after the head unit's next normal start.

1. Join FITCAMX Wi-Fi on the BMW. Select **Recordings → Refresh**, select a clip and press **Play**.
2. Return to the Fit Viewer menu and try **Live preview → Play**. If either fails, capture the exact message. Both paths should advance beyond temporary storage. Live preview still depends on a fresh camera recording confirmation, and both paths depend on compatible H.264 media.

## Recording navigation and live discovery with Fit Viewer 0.3.4

Copy the three files from `dist/fitviewer-usb-0.3.4/mgu-repo/fitviewer/` to the same folder on the USB drive and replace the catalog. Update Fit Viewer while parked in **MGU Store → USB**. The app version is 0.3.4 and the playback helper remains 0.3.3.

1. Connect to FITCAMX Wi-Fi, enable **Passenger viewing**, then use **Back** to return to the Fit Viewer menu. Open **Recordings → Refresh**, select a clip and press **Play**. The playback screen should show **Passenger viewing on** across this navigation. Return to **Passenger viewing** and check that it still shows **On for this session**. Open Fit Viewer again from the iDrive app tile and check that it starts Off.
2. Try **Live preview → Play** in the same parked session. If it fails, capture the exact new message, including whether it mentions the default stream or a codec. Both live and recording playback still depend on actual camera media and the helper.

## Playback and live preview with Fit Viewer 0.3.3

Replace the USB catalog using the three matching files from `dist/fitviewer-usb-0.3.3/mgu-repo/fitviewer/`. While parked, update through **MGU Store → USB** and confirm both **Fit Viewer** and **Fit Viewer local playback** show 0.3.3 installed. If the helper is pending, check again after the head unit's next normal start.

1. Open **Local test clip → Play**. This checks the local playback helper without connecting to the camera.
2. Connect the BMW to the FITCAMX Wi-Fi. Open **Camera checks → Run checks**. It reports the live codec or the failed stage and independently checks the recording list.
3. Open **Recordings → Refresh**, select a clip, and press **Play**. If playback or live preview still fails, capture the exact message. The message now distinguishes a missing or inactive helper, closure before video starts, unavailable video storage, camera connection and stream format.

Keep this check parked. Preview still requires confirmation that the dashcam is recording and supports H.264. Check that the camera kept writing usable recordings across any live preview.

## Passenger viewing with Fit Viewer 0.3.2

Copy the three matching files from `dist/fitviewer-usb-0.3.2/mgu-repo/fitviewer/` to the same folder on USB and replace the old catalog. While parked, update **Fit Viewer** in **MGU Store → USB**. If the playback helper shows as pending, check again after the head unit's next start.

1. Open **Fit Viewer → Passenger viewing** and confirm it says **Off**. Choose **Enable for this session** and confirm it says **On for this session**.
2. Go back to the Fit Viewer menu, select **Local test clip → Play**, and confirm the picture clears when you leave the player. Return to **Passenger viewing** and confirm the setting is still On. Choose **Turn off** and confirm it says Off.
3. Enable it again, use iDrive Home, and reopen Fit Viewer. Confirm **Passenger viewing** says **Off**. This checks the reset while parked. The host tests exercise missing Park readings with the setting on and off.

Version 0.3.2 includes the Wi-Fi and camera features from 0.3.1 and 0.3.0. The checks below can be done with the newer build on the same parked visit.

## In-app Wi-Fi with Fit Viewer 0.3.1

Copy the three files in `dist/fitviewer-usb-0.3.1/mgu-repo/fitviewer/` to the same folder on USB, replacing its catalog. Update **Fit Viewer** in **MGU Store → USB** while parked. If the Store marks the tool pending, the new socket becomes available after the head unit's next start.

1. Save your usual Wi-Fi and FITCAMX Wi-Fi in **MGU Store → Settings → Wi-Fi**. Join FITCAMX there, then open **Fit Viewer → Wi-Fi → Pair current Wi-Fi as dashcam**. Fit Viewer checks the camera identity and remembers the network name.
2. In MGU Store, reconnect to your usual saved Wi-Fi for the first return. Open **Fit Viewer → Wi-Fi**, check the current network shown, and select **Connect to dashcam**. Confirm the displayed network changes to the dashcam and **Check camera** succeeds.
3. From **Fit Viewer → Wi-Fi** select **Return to previous Wi-Fi**. Confirm it returns to the network shown on the return row. Check RideTube on your normal internet connection.

Pairing persists across restarts. The previous network is remembered for the current head-unit session. MGU Store remains available for recovery if Wi-Fi is off, a network is out of range, or the head unit restarted. Fit Viewer blocks switching when the uplink reports wireless CarPlay or Android Auto using the radio. Check coexistence for this BMW during vehicle testing. [MGU Uplink Wi-Fi behavior](https://github.com/robertnisipeanu/mgu-store/blob/5a4d953a057a1646b26b79e5b5e2a5114a5d8660/native/mgu-uplink/README.md)

## Next parked session with Fit Viewer 0.3.0

Copy all three files from `dist/fitviewer-usb-0.3.0/mgu-repo/fitviewer/` to `mgu-repo/fitviewer/` on the USB stick and replace the catalog. The same files are in `dist/fitviewer-usb-0.3.0.zip`. With the car parked, update Fit Viewer in **MGU Store → USB**. The app and its playback helper are both version 0.3.0.

1. Connect through MGU Store to the FITCAMX Wi-Fi. On **Camera checks**, run the metadata and SD count check if the camera format is unknown.
2. Open **Recordings → Refresh**, pick a clip, then select **Play**. The candidate plays silent H.264 video up to 1080p from MP4, MOV or MPEG-TS files. It reads one selected recording at a time with a 256 MiB download limit. Confirm Pause, Resume, Stop and exit with Back or Home. An unsupported or oversized clip should leave the screen clear.
3. Open **Live preview → Play** while parked. The candidate requires an advertised H.264 stream and a fresh recording-active reply from the camera. It closes preview if that reply becomes inactive or unavailable. Verify that the camera kept writing usable SD footage across the preview, including clip boundaries. A status reply alone does not establish continuous footage.
4. Run the disconnect/reconnect check and confirm normal iDrive and RideTube after restoring the usual Wi-Fi. Verify update, rollback and uninstall in a separate planned session if needed.

The media work is verified with synthetic inputs. Tests on the real camera and BMW are deferred. Some FITCAMX setups pause recording while connected to Wi-Fi. Verify normal recording after the session. [FITCAMX recording support](https://support.fitcamx.com/hc/en-us/articles/25981104923931-Why-does-it-sometimes-miss-lose-parts-of-the-video)

## Earlier 0.2.2 camera checks

Open `dist/fitviewer-gate-c-usb-0.2.2.zip` on the Mac. Copy its `catalog.json`, `fitviewer_dashcam@0.2.2.tgz` and `fitviewer-local@0.2.1.tgz` together into `mgu-repo/fitviewer/` on the USB stick. Replace the old `catalog.json` and eject the USB stick in Finder. With the car securely in Park, open **MGU Store → USB** and update Fit Viewer to **0.2.2**. The 0.2.1 playback helper can remain installed.

1. Connect to the camera Wi-Fi. Open **Fit Viewer → Camera checks** and choose **Run checks** after fresh Park readings arrive. Send a photo of **Live format** and **SD recordings**, including any error text. The app requests stream metadata and counts validated SD entries. The display contains no filenames or footage. If it stays on **Waiting for fresh Park and zero-speed readings**, check whether both ages keep resetting on **Vehicle signals** while parked.
2. For the remaining local-player check, use **Pause / resume** and **Stop** on the test clip. Replay and press iDrive Home or Back while it plays. The picture should clear as the screen closes. Returning to the test page should require a new press of **Play sample**. Keep the car in Park throughout.
3. If camera recovery is still unchecked, use **Check camera** after leaving the camera Wi-Fi, then after reconnecting. Expect **unreachable** or **timed out** while disconnected and **Camera reachable** with the model after reconnecting. Confirm normal iDrive and RideTube after restoring your usual Wi-Fi setup. Check that the camera resumes or continues recording on your normal setup.

The announced video format guides decoder selection. A successful format check establishes that the camera answers a metadata query from the BMW. Recording continuity during actual preview remains a separate gate.

## Gate C host preparation

From the project root on the Mac, with Python 3, FFmpeg built with `libx264`, and Docker available:

```sh
sample_dir=$(mktemp -d)
python3 tools/fitviewer_local_sample.py "$sample_dir/clip"
make -C native/ytdec test
native/ytdec/build/host/player_test "$sample_dir/clip"
make -C native/ytdec fitviewer-target target
make -C native/fitviewer-local target
file native/ytdec/build/target/fitviewer-ytdec
strings native/ytdec/build/target/fitviewer-ytdec | rg -x '/dev/shm/mgu-video-.*' | sort -u
strings native/ytdec/build/target/ytdec | rg -x '/dev/shm/mgu-video-.*' | sort -u
npm test
python3 tools/test_fitviewer_broker.py
python3 tools/fitviewer_package.py
docker run --rm --platform linux/amd64 --network none -v "$PWD:/w:ro" -w /w \
  node:8.16.2@sha256:850590ec023ab8579c059460f245f62f9fdd8a49eb9d5edbd2ec7fa956885ca5 \
  node tools/test_fitviewer.js dist/fitviewer_dashcam/source/javascript
```

To reproduce the live transport simulation with Docker, create synthetic media in the ignored native build folder:

```sh
test_media=native/fitviewer-local/build/media-tests
mkdir -p "$test_media/mp4"
ffmpeg -f lavfi -i testsrc2=size=160x96:rate=24 -t 3 -an -c:v libx264 -threads 1 \
  -g 24 -bf 2 -pix_fmt yuv420p "$test_media/recording.mp4"
ffmpeg -i "$test_media/recording.mp4" -c copy -bsf:v h264_metadata=aud=insert -f h264 "$test_media/live.h264"
image="ytdec-build:$(cksum < native/ytdec/docker/Dockerfile | cut -d' ' -f1)"
docker run --rm --platform linux/amd64 --network none --user "$(id -u):$(id -g)" \
  -v "$PWD/native/fitviewer-local/build:/work" "$image" \
  /lib64/ld-linux-x86-64.so.2 /work/fitviewer-media recording /work/media-tests/recording.mp4 /work/media-tests/mp4
docker run --rm --platform linux/amd64 --network none --cap-add NET_ADMIN \
  -v "$PWD/native/fitviewer-local/build:/work:ro" -v "$PWD/tools:/tests:ro" "$image" \
  python3 /tests/test_fitviewer_rtsp.py
```

The fixture assigns the camera IP inside the isolated container. The test expects the production receiver to request TCP media and publish at least 12 indexed frames. Use a clean test fixture folder when rerunning preparation because the native media tool refuses to overwrite an existing output.

The generated three-second test pattern produces 72 AVC frames. The helper uses RideTube's existing fragmented MP4 demuxer to create `video.h264` and `index.bin` and compares decoded pixels with FFmpeg. The C++ host test feeds that clip through RideTube's index reader, player and MGVF writer with a fake decoder. Its checks cover the held first frame, clock start, pause, resume, replay and EOF. The Docker targets verify the x86-64 Linux ABI and decoder imports. The two `strings` commands should show `/dev/shm/mgu-video-fitviewer-media` and `/dev/shm/mgu-video-ridetube`, respectively.

The packager expects the pinned sibling `mgu-store` checkout in [upstream.md](upstream.md) and the project dependencies installed with `npm ci --ignore-scripts --no-fund`. It publishes a versioned USB folder and a ZIP with the catalog and both archives. Fit Viewer uses the native renderer and the separate local playback helper. Vehicle-side hardware decoding, screen attachment and sustained playback eligibility still need the parked test above.

## Park signal to verify

RideTube's strict speed watcher checks freshness but still allows speeds up to 3 km/h. The related idrive7-apps source documents `statusGearboxDrive.statusActualGearDrive` as an event-only gear field where one value means either Neutral or Park. Both signals are useful context and insufficient on their own. [idrive7-apps vehicle signal reference](https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/README.md#7-vehicle-signals-reference)

The pinned RideTube simulator includes a separate `statusActualStageDrive` value. Treat that as a lead until the actual vehicle exposes a field that distinguishes Park, with known availability and freshness behavior. The eventual player needs positive parked evidence and must stop and hide on invalid or stale state, focus or visibility loss, renderer/IPC failure or shutdown. A stationary, video-free observation can establish the signal before enabling any playback.

The 0.1.3 on-car photo showed both gearbox rows waiting for data while the last speed sample showed zero at age 18 seconds. Version 0.1.4 adds the separately reported `DataPowerTrain2.statusGearSelectionDrive` notification, which idrive7-apps describes as available on some cars that do not publish `statusGearboxDrive`. The diagnostic also requests the known speed getter every two seconds while visible and focused. An age indicates when Fit Viewer received a reply or notification. It does not establish when a controller measured it. [idrive7-apps signal handling](https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/kit/runtime/car.js)

The BMW reported the alternate selector as `P` (0 seconds since receipt) and zero speed (1 second since receipt). The original gearbox fields still supplied no values in the photo. Fit Viewer uses the alternate selector and the speed field. It observes both again when the sample page gains focus and withholds playback if confirmation stops. Host tests simulate that loss and verify decoder shutdown and video detachment.

## Grouped owner checks

| When | Gate | Vehicle evidence to collect |
| --- | --- | --- |
| Next parked session, using the installed build or a later approved candidate | B | Use the Store to leave the camera Wi-Fi, press **Check camera**, and confirm that unreachable or timeout replaces the model within about five seconds. Reconnect and confirm the model returns. Check normal iDrive and RideTube in the same session. |
| Parked with 0.3.0 | C | Confirm the sample controls and screen exit. Inspect both readings on the diagnostic page if the app stays locked while parked. |
| Parked with 0.3.0 | D and E | Confirm recording continuity in preview and verify real SD listing, supported clip playback, cancellation and cache cleanup. |
| During the last planned test session where practical | Release | Verify update, rollback and uninstall alongside RideTube. Confirm removing Fit Viewer clears only its files. Capture Store and relevant component versions along with the results. |

The candidate requires the camera to report active recording before and during live preview. Confirm continuous SD footage on the real camera before relying on preview. Any vehicle installation remains an explicit owner action.


## Progressive recordings and centered controls with Fit Viewer 0.4.8

Manual owner acceptance only; no automatic on-car installation. Update both Fit Viewer and fitviewer-local to 0.4.8 from the USB catalog. With safe parked power conditions, verify Play/Stop lie between the left navigation and video and the complete group is vertically centered. Open an older completed recording: expect “Opening recording stream…” followed by playback without waiting for a full-file download. Test Stop during opening/playback, Pause/Resume, navigation away and Wi-Fi loss. Prepared temporary files must disappear after stopping. HTTP byte-range support on the actual camera remains unconfirmed; MP4 metadata at the end of a file can prevent progressive playback when the server cannot seek. H.265 and video above 1080p remain unsupported.

For Live, note the elapsed time and exact stop message, then inspect Settings > Logs. Native media errors now retain prepare/detail and process exit status. Recording-unconfirmed still stops preview immediately and is not automatically retried. Verify recording continuity on the camera before/during/after preview. This release does not establish a fix for sustained live operation; its bounded 256 MiB prepared-video buffer and approximately ten-minute session limit remain. Verify view switching as a separate owner-confirmed behavior. The read-only USB result in the supplied photo is not repaired by mounting or changing drive permissions.

Host reproduction: `npm test`, `python3 -B tools/test_fitviewer_broker.py`, `make -C native/fitviewer-local target`, and the isolated playback Docker command in STATUS.md (0.3.3) using the rebuilt helper. Expected native ABI output: `build/fitviewer-media: ok`; fixture completion: `Linux configured-camera playback prepared recordings and live RTSP on custom IP, port and paths`. Stand-in decoder only; actual GPU/rendering acceptance remains on the vehicle.

0.4.8 also caps RTSP keepalive spacing at five seconds while media packets arrive. Test live for at least 60 seconds and capture the exact stop message if it still fails around the owner-reported 15-second mark. The change is a candidate for omitted RTSP timeout metadata; actual cause remains unconfirmed.


## Live view button with Fit Viewer 0.4.9

Owner-operated parked acceptance only; no automatic installation or camera configuration change. Update app and helper from the 0.4.9 USB catalog. The Live control strip should show Play, Stop, View from top to bottom, vertically centered. The View button must be absent in recordings and the local test clip; touch and rotary activation should invoke the same action.

With camera recording confirmed, start Live and select View: the local preview should stop briefly, select Front, then reconnect. Further successful selections cycle Rear then Dual and back to Front. Verify the actual image matches the status label and recording remains intact before/during/after each switch. If the camera refuses a view or recording cannot be confirmed, expect an explicit status and stopped playback; there is no recording-stop fallback. After Stop, selecting View may select the next camera layout but must not start playback. Navigate away or select Stop during a switch: late replies must not restart video. Recheck the 0.4.8 live-duration and SD-streaming acceptance items separately. Stop testing if recording or OEM behavior degrades.

Host commands: `npm test`, `python3 tools/fitviewer_package.py`, `node tools/test_fitviewer_release.js`. Use the pinned Node 8 packaged-runtime command in STATUS.md with all four test suites. Native binaries require no rebuild for this app-only feature.


## Automatic recordings workflow with Fit Viewer 0.4.10

Owner-operated parked acceptance only. Update matching app/helper to 0.4.10 through the established Store catalog or USB package. Selecting Recordings should immediately display Reading the SD card and then the listing without pressing Refresh. Repeated visibility notifications must not duplicate requests. Leaving the tab must cancel loading and clear names. Returning requests a fresh list. Refresh remains a manual retry after network errors or an empty list. Selecting a supported completed clip should open the player and start it without a second Play action. Selecting Play during startup must not create a duplicate helper session. Stop, navigation away and visibility loss retain their existing cleanup behavior.

New owner photo: selected recording reports 2560×1440 while current playback supports at most 1920×1080. This is real MGU diagnostic evidence of the resolution limit; it is not a network/download failure and is not fixed by automatic selection. A 1440p clip is still expected to show the unsupported-resolution message. Use an already existing supported H.264 clip for acceptance; no camera recording-resolution/configuration change is authorized here. Native decoder/media binaries are unchanged by this workflow change.


## 1440p recording input with Fit Viewer 0.4.11

Owner-operated parked acceptance only. Update both app and helper to 0.4.11 so the new media reader and decoder are installed. Retry the exact older completed 2560×1440 clip from the photo: expect the old 1920×1080 software-limit message to be gone. For supported 8-bit 4:2:0 H.264 and compatible MGU hardware, playback should render through the existing 640×360 GPU scaling/output path. Actual hardware capability at 1440p, profile/level compatibility, throughput and resource use are not established by host tests. If the driver rejects it or produces no frames, expect a decoder error rather than a blank successful player. Stop and capture the message/logs; do not alter the camera recording configuration to investigate. No CPU transcoding fallback is enabled.

Verify autoplay, Pause/Resume, Stop, navigation away and loss of visibility clear/stop video. Check camera recording before/during/after testing, watch for instability or abnormal resource/temperature behavior, and stop if OEM functions degrade. Test an existing supported smaller clip and Live separately for regression. 10-bit, H.265 and source dimensions above 2560×1440 remain unsupported.

Reproduce host validation: `make -C native/ytdec test`, `make -C native/ytdec fitviewer-target`, `make -C native/fitviewer-local target`, `python3 tools/test_fitviewer_resolution.py`, then the pinned isolated Linux playback command from STATUS.md. The resolution script creates the extra synthetic fixtures now required by the HTTP pipeline test. It asserts 24 valid 1440p index records, source/Annex-B decoded-pixel equality, over-width/over-height and 10-bit refusals. Native host tests verify downscale geometry, input/surface bounds and first-frame/no-output failure behavior with a fake decoder. Hardware decode/VPP still requires the vehicle.


## Bounded recording cache with Fit Viewer 0.4.14

Owner-operated parked acceptance only; install both matching components from Store or the USB ZIP. Open Recordings and select the previous failing clip. A listed file above 256 MiB should now start automatically if within the 2 GiB session budget and supported format. The reader reclaims only decoder-confirmed data while retaining recent clean keyframes; prepared payload stays within 256 MiB plus bounded index/metadata overhead. Sessions still stop at approximately ten minutes, with per-packet/frame/codec and input/output budgets enforced. Try Pause long enough to idle the decoder, then Resume. Restart by selecting the clip again, which creates a new stream rather than seeking into reclaimed data.

Verify complete playback for an existing clip within these budgets, camera recording before/during/after, Stop, tab changes and loss of visibility. Capture exact logs if it fails. Hole punching on this MGU filesystem/kernel, actual camera range handling and GPU/resource behavior are unverified; unsupported reclamation falls back to bounded accumulation and stops at capacity. Do not change camera resolution, recording state or vehicle configuration for this test. Host checks do not establish MGU success.


## Layout and persistent recording list with Fit Viewer 0.4.15

Owner-operated parked acceptance only; update both paired components through Store or the USB package. Confirm a visible gap under the OEM header line on Live, Recordings and Settings, with no clipped lower rows or controls. In Recordings, Refresh/Previous/Next should form a centered vertical strip immediately beside the list, matching the Live controls. Check separate date/time and filename columns on short/long names, missing timestamps, multiple pages, touch and rotary selection. Selecting a row should start playback automatically.

After one successful list refresh, close and reopen the app. Open Recordings: saved rows should appear without waiting for the camera listing request, marked cached until the background refresh completes. With camera connectivity unavailable, cached rows should remain and show a refresh-failure notice; missing/deleted clips may fail playback until a successful refresh replaces the list. Reconnect and Refresh; new/removed clips should update. Changing camera HTTP or recording-base addresses must not show the old address's list. Do not change unrelated Wi-Fi settings or camera recording state. Private cache data stays in app storage and must not appear in exported diagnostics or reports. No on-car success is implied by host previews/tests.


## Recording failures and newest-first order with Fit Viewer 0.4.16

Owner-operated parked acceptance only; update both components. Fresh and cached lists should show newest camera timestamps first, use filename dates when metadata is missing, and place undated entries last. Confirm row selection still opens the correct file. A slow list request may take up to about31seconds for three bounded attempts while cached rows remain usable. Leaving the tab cancels pending attempts; do not repeatedly press Refresh to start parallel requests.

Retry one existing supported completed recording. This candidate allows slower SD reads and improves storage-failure diagnostics; actual cause/resolution of the December7 brief-picture/exit2 failure is unconfirmed. If it fails, export a fresh sanitized log as text after the attempt so final prepare detail/worker exit/codec fields can be examined; keep the time of that attempt. A real full storage error should now retain size_or_space or local_io rather than only started. Verify camera recording before/during/after, pause/resume/stop and visibility cleanup. Do not change camera resolution/recording state, OEM configuration or unrelated networking. Stop on resource/stability/OEM degradation.


## Precise playback guard diagnostics with Fit Viewer 0.4.17

Owner-operated parked acceptance only; update both components, retry the same recording and capture the new player message or newest log entry. Direct SSH copy of data/fitviewer-diagnostics.json remains available if USB is read-only. No camera write, mount/remount or vehicle configuration change is part of this update.

| workerExit | Reason | Existing limit/condition |
|---|---|---|
| 40 | timestamp_range | Absolute converted timestamp outside ±10^13 ms |
| 41 | duration_limit | Relative timestamp above 610,000 ms |
| 42 | timestamp_backwards | Relative timestamp below -1,000 ms |
| 43 | empty_packet | Video packet has no bytes |
| 44 | packet_limit | Video packet above 4 MiB |
| 45 | frame_count_limit | 36,000 indexed frames |
| 46 | output_limit | Prepared video above 2 GiB |
| 47 | input_limit | Camera reads above 2 GiB |
| 48 | disk_full | ENOSPC while writing video/index |
| 49 | disk_quota | EDQUOT while writing video/index |
| 50 | write_failed | Other video/index write failure |
| 51 | cache_failed | Cache feedback/reclamation failure or cancellation/session expiry in that wait |
| 52 | free_space_check | Less than 384 MiB initially available |

The playback screen and error-log rows translate these fixed codes to readable reasons; the JSON/report retains existing stage/detail plus workerExit. Unknown and legacy exit5 remain generic. Report/USB privacy fields are unchanged. This table must not be used to infer a reason for older errors that have exit5; 0.4.17 must reproduce the failure first.


## Quota recovery and startup measurement with 0.4.18

The 0.4.17 device event reported `workerExit: 49` (`EDQUOT`) 15.653 seconds after decoder readiness. It does not identify the quota type or size. Filesystem free space alone cannot establish the app UID's remaining quota. Version 0.4.18 reclaims every available decoder-confirmed 1 MiB prefix instead of waiting for 128 MiB resident. It also waits up to five seconds for further confirmed reclamation after a storage-pressure write. A quota smaller than the retained video can still stop playback; unsupported hole punching retains the existing bounded fallback. No system quota, service privilege or camera recording setting is changed.

After the owner approves installation, test parked with safe power conditions:

1. Install both matching 0.4.18 components using the USB ZIP or the existing Store workflow after publication. Do not mix app/helper versions.
2. Select the same 1440p recording and let it play beyond the previous failure point, preferably to completion. Pause/resume, leave the app, and reselect the recording. Playback must stop when hidden.
3. If it fails, retain the exact player guard and private diagnostics JSON before clearing logs. Guard 49 still means the operating system refused allocation under quota.
4. Capture the helper journal using the read-only command below. `media_startup` reports cumulative worker milliseconds for container opening (including HTTP/MP4 metadata), stream probing, first indexed packet and the 12-packet startup buffer. `playback_startup` reports decoder launch and decoder readiness from the broker's received start request. Journal timestamps correlate the two clocks; do not subtract their elapsed values directly. Decoder readiness is not a visible-first-frame measurement. Record the observed first picture separately. No two-second vehicle startup claim is made from host tests.

```sh
journalctl --no-pager -u 'fitviewer-local@*' --since '10 minutes ago' -o short-monotonic
ls -ld /var/opt/fitviewer-local/media-cache/*
cat /proc/mounts
command -v quota
```

These commands do not change the car. If `quota` exists, query the numeric owner UID shown by `ls -ldn /var/opt/fitviewer-local/media-cache/*` with `quota -u UID` (replace UID). Record an unavailable command or unsupported quota query as such. Do not install tools, enable accounting, raise quotas, remount storage or alter OEM configuration. The raw journal/mount listing may contain unrelated device information; review it before sharing publicly. The app's sanitized JSON does not include these journal-only startup phases.


## USB log write enabling with 0.4.19

Owner approved making the selected USB drive writable as part of explicit log export. Install both matching 0.4.19 components only after owner approval, parked with safe power conditions. No manual remount command is required.

1. Open Settings → Logs → Copy to USB. Refresh must list the connected drive even if read-only, and must not change its mount state.
2. Select **Copy logs to <drive>**. The app explains it may make the drive writable. The helper checks the physical USB block device, attempts one remount if needed, verifies the same mount is writable, then writes one sanitized file under `FitViewer-logs/`.
3. Expect **Saved: FitViewer-logs/fitviewer-log-…txt**. A second export must create a distinct file. Existing USB files must remain intact. A successful remount leaves the selected USB writable; the app does not force it read-only afterward, which could interfere with another writer. Use the car's normal safe-removal workflow.
4. If write enabling fails or the drive is hardware-protected/cannot be remounted, expect **The USB drive is still read-only. It could not be made writable.** No log file is created in that case. Removal/replacement requires Refresh; no other drive should be remounted.

The short-lived USB log service adds CAP_SYS_ADMIN for the fixed remount operation; CAP_DAC_READ_SEARCH still permits reading the private app UID registry. Peer authentication, fixed operations, direct /media mount checks, physical USB ancestry, filesystem restrictions, no-shell command, descriptor target, timeout, mount identity checks, sanitized payload bounds, no-overwrite and cleanup remain enforced. There is no global rootfs remount, OEM service change, filesystem repair, formatting, automatic discovery remount or arbitrary command/path IPC. UI/client timeout is ten seconds, helper lifetime eight seconds and remount command timeout four seconds.

Host commands: `python3 -B tools/test_fitviewer_log_export.py`, `npm test`; real isolated Linux fixtures use the pinned Python image with `--network none --cap-add SYS_ADMIN --cap-add DAC_READ_SEARCH` and run `tools/test_fitviewer_usb_remount_linux.py` and `tools/test_fitviewer_logs_linux.py`. Scratch tmpfs substitutes for USB hardware; physical-device identity is mocked only in the remount fixture. Actual MGU USB filesystems, mount utility and systemd namespace behavior remain separate manual acceptance items.


## Enrollment uplink DNS with 0.4.20

The reporting client now reads Fit Viewer's app-private uplink.json DNS list, as required by MGU uplink, rather than the OEM resolver. No vehicle route, DNS setting or Wi-Fi configuration is changed. Install both matching components after owner approval. While safely parked and on an internet-capable MGU Store uplink, open Settings → Logs → Issue reporting → Start enrollment. Expect a full 32-character fingerprint. Have the owner approve that fingerprint within ten minutes, then tap Check owner approval; expect Enrolled until followed by a date. Do not submit a public test issue without explicit approval.

On failure, capture the new specific screen message and export logs. Enrollment errors now appear as settings_error with operation pair and fixed error classification, optional HTTP status and already-allowed errno. No proofs, credentials, pairing IDs, raw exceptions or payloads are logged. Missing/invalid uplink lease, DNS failure, connection failure, timeout, TLS failure and unexpected service response are distinguished on-screen. A successful host TLS check does not establish the MGU app's network path. Existing pending reports and enrollment storage are preserved.


## Playback feedback storage with 0.4.21

After owner-approved installation of both matching components, test the same recording parked with safe power conditions. Play beyond the earlier ~16-second failure point, preferably to completion; pause/resume, hide/reopen the app and reselect the clip. Expect playback to stop when hidden and restart only when requested. Retained-keyframe and unknown/expired IPC behavior remain unchanged.

The helper now allocates its 16-byte consumer feedback file before starting media preparation and overwrites it under a nonblocking exclusive lock. The producer takes a shared lock before reading; it skips contended reads and retains the previous freshness bound rather than reading a torn offset. No repeated file creation/rename is needed while the media cache competes for quota. Full tmpfs tests prove this path, but this is not a claim about allocation behavior on every filesystem. COW or other persistent I/O failures remain bounded and fail closed.

On failure, export logs and retain the player message. Genuine decoder error/exit retains stage=worker/detail=worker_exit and the actual workerExit or workerSignal observed before cleanup, when available. A still-running decoder does not acquire a fabricated cleanup SIGKILL diagnostic. Feedback storage failure appears as media_failed with worker-stage size_or_space or local_io, rather than decoder_failed. Broken decoder command pipes retain process diagnostics; malformed protocol events remain decoder_failed with fixed worker_exception classification. Raw driver text, paths and camera data are not added to public reports.

Host reproduction: run tools/test_fitviewer_feedback_linux.py in the pinned Python Docker image with --network none --read-only --tmpfs /tmp:rw,size=8m, mounting this repository read-only at /workspace. Other checks: python3 -B tools/test_fitviewer_broker.py; make -C native/fitviewer-local test-window target; python3 -B tools/test_fitviewer_cache_stream.py; make -C native/ytdec test; npm test. These use fake or host decoders and do not prove actual MGU hardware decoding.


## Issue #3 retest with 0.4.23

Owner-operated parked acceptance only; update both Fit Viewer and fitviewer-local to 0.4.23. No install or vehicle configuration is performed by the agent. Select the same completed recording. Confirm moving video rather than only a still picture, continue beyond 45 seconds, pause/resume, and leave playback to confirm the surface hides and the session stops. If it remains still or fails, submit the new selected error through anonymous reporting. The report now includes bounded decoded/shown-frame counts, clock/display positions, allocated video blocks (`bufferedBytes`) and reclaimed prefix (`releasedBytes`) when available. These exclude media names/paths/URLs and clip content. Issue #3 alone cannot establish the quota size or why the picture was held. No quota increase, remount, new privilege or camera recording change is part of this update. Thirty-one-second decoder readiness and a two-second visible start are not fixed/proven merely by these host changes.


## Issue #4 retest with 0.4.24

Owner-operated parked acceptance only; update both components to 0.4.24. Retry the same completed recording, confirm the picture moves after startup and continue beyond 45 seconds. Pause/resume, then leave playback and confirm cleanup. Issue #4 had 49 decoded frames, one shown frame, a 13.96-second clock and ~3 MiB video allocation. A native host test now reproduces a matching late-picture/backpressure deadlock before the fix and verifies that silent playback re-anchors and advances after decode delays. This does not prove the precise MSDK timing/timestamps on the vehicle. If still frozen, submit the new error with its existing frame/playhead measurements. No system quota, camera setting or OEM change is required or performed by the agent.


## 0.4.25 menu/list/report acceptance

Owner-operated parked acceptance after updating both components. The left-menu Wi-Fi footer should show the currently connected SSID (long names wrap to two lines), or Checking/Connecting/Not connected/Unavailable as appropriate. Polling is read-only and stops when MAIN loses visibility/focus; no join occurs. Network names stay out of diagnostics and public reports.

Open Recordings, browse to an older page, and Refresh: a successful result should return to page one with the newest validated timestamps first. Cached rows remain while waiting and on failure. Filename dates support compact and separated forms and break ties between equal camera TIME values. Requests explicitly ask caches to revalidate; no undocumented camera refresh/pagination command is sent. The actual firmware's returned list may still need inspection if a known completed recording is absent—this update cannot manufacture files omitted by the camera.

Select an error: Send/Save must be available immediately, with no requirement to open every public-preview page. Sending still needs an explicit action; opening a log, preview or saved-report list must not upload. Existing anonymous credentials-free flow, duplicate status checks and visibility cancellation remain. Actual firmware/vehicle behavior is a manual gate; no on-car installation or configuration is performed by the agent.
