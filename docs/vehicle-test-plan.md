# Fit Viewer vehicle test plan

Camera reachability and model display passed with 0.1.2. The owner's 0.1.4 photo confirmed that the alternate selector feed reports `P`. The 0.2.1 photo shows the BMW rendering the bundled local test clip.

## Next parked session with Fit Viewer 0.2.2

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

The generated three-second test pattern produces 72 AVC frames. The helper uses RideTube's existing fragmented MP4 demuxer to create `video.h264` and `index.bin` and compares decoded pixels with FFmpeg. The C++ host test feeds that clip through RideTube's index reader, player and MGVF writer with a fake decoder. Its checks cover the held first frame, clock start, pause, resume, replay and EOF. The Docker target verifies the binary's x86-64 Linux ABI and checked imports. The two `strings` commands should show `/dev/shm/mgu-video-fitviewer` and `/dev/shm/mgu-video-ridetube`, respectively.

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
| Same parked session with 0.2.2 | C | Confirm the sample controls and screen exit. Inspect both readings on the diagnostic page if the app stays locked while parked. |
| Same parked session with 0.2.2, then a later preview and playback build | D and E | First report the advertised stream format and SD count. Later confirm live stability, recovery after camera Wi-Fi loss and continuous recording. Verify real SD listing and supported clip playback, cancellation and cache cleanup. |
| During the last planned test session where practical | Release | Verify update, rollback and uninstall alongside RideTube. Confirm removing Fit Viewer clears only its files. Capture Store and relevant component versions along with the results. |

Require evidence of continuous recording on this camera before enabling live preview. Any vehicle installation remains an explicit owner action.
