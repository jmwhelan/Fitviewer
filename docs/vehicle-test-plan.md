# Fit Viewer vehicle test plan

Camera reachability and model display passed with 0.1.2. The owner's 0.1.4 photo confirmed that the alternate selector feed reports `P` on this BMW. The remaining signal and camera checks can share a parked session.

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
```

The generated three-second test pattern produces 72 AVC frames. The helper uses RideTube's existing fragmented MP4 demuxer to create `video.h264` and `index.bin` and compares decoded pixels with FFmpeg. The C++ host test feeds that clip through RideTube's index reader, player and MGVF writer with a fake decoder. Its checks cover the held first frame, clock start, pause, resume, replay and EOF. The Docker target verifies the binary's x86-64 Linux ABI and checked imports. The two `strings` commands should show `/dev/shm/mgu-video-fitviewer` and `/dev/shm/mgu-video-ridetube`, respectively.

This work prepares the input and decoder for a future package. Vehicle-side hardware decoding, screen attachment and safe playback eligibility remain separate acceptance checks. The 0.1.4 package contains a connection check and read-only diagnostic screen.

## Park signal to verify

RideTube's strict speed watcher checks freshness but still allows speeds up to 3 km/h. The related idrive7-apps source documents `statusGearboxDrive.statusActualGearDrive` as an event-only gear field where one value means either Neutral or Park. Both signals are useful context and insufficient on their own. [idrive7-apps vehicle signal reference](https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/README.md#7-vehicle-signals-reference)

The pinned RideTube simulator includes a separate `statusActualStageDrive` value. Treat that as a lead until the actual vehicle exposes a field that distinguishes Park, with known availability and freshness behavior. The eventual player needs positive parked evidence and must stop and hide on invalid or stale state, focus or visibility loss, renderer/IPC failure or shutdown. A stationary, video-free observation can establish the signal before enabling any playback.

The 0.1.3 on-car photo showed both gearbox rows waiting for data while the last speed sample showed zero at age 18 seconds. Version 0.1.4 adds the separately reported `DataPowerTrain2.statusGearSelectionDrive` notification, which idrive7-apps describes as available on some cars that do not publish `statusGearboxDrive`. The diagnostic also requests the known speed getter every two seconds while visible and focused. An age indicates when Fit Viewer received a reply or notification. It does not establish when a controller measured it. [idrive7-apps signal handling](https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/kit/runtime/car.js)

The BMW reported the alternate selector as `P` (0 seconds since receipt) and zero speed (1 second since receipt). The original gearbox fields still supplied no values in the photo. Use the alternate field as the candidate and verify that samples continue while parked. Before enabling playback, verify that loss of a fresh Park sample or of either provider revokes permission and clears the video.

### Next parked session

1. With the car staying in Park, open **Fit Viewer → Vehicle signals** in the installed 0.1.4 build. If the sample ages were already observed during the photo session, that observation is sufficient for this step. Otherwise watch **Powertrain selector** for about ten seconds and note whether its age resets or keeps increasing.
2. In the same session, use **Check camera** after leaving the camera Wi-Fi, then after reconnecting. Expected results are **unreachable** or **timed out** while disconnected and **Camera reachable** with the model after reconnecting. Check that RideTube and normal iDrive still work after restoring the usual network.

If the owner already has authorized shell access while parked, this read-only inventory can be grouped with the next visit. It prints only matching field names:

```sh
grep -oE '"(statusGearboxDrive|statusActualGearDrive|statusActualStageDrive|DataPowerTrain2|statusGearSelectionDrive)"' /etc/oap/someip/someip-interfaces.json | sort -u
```

Matching names establish that the catalog lists the fields. A separate observation still needs to verify which fields this app can read, their values, and how their providers report missing or stale data. A missing or unreadable catalog leaves that check open.

## Grouped owner checks

| When | Gate | Vehicle evidence to collect |
| --- | --- | --- |
| Next parked session, using the installed build or a later approved candidate | B | Use the Store to leave the camera Wi-Fi, press **Check camera**, and confirm that unreachable or timeout replaces the model within about five seconds. Reconnect and confirm the model returns. Check normal iDrive and RideTube in the same session. |
| When a parked-state diagnostic and local-player candidate are ready | C | Verify a Park-specific signal with the video-free diagnostic. Once safety criteria are met, test the synthetic sample while parked, including start, pause, repeat, leaving the screen, resource cleanup and coexistence. Test failure cases with simulated input or a safely stationary setup. |
| After local playback passes on the vehicle | D and E | When those builds are ready, group RTSP codec/preview and SD-card checks in one session where practical. Confirm live stability, recovery after camera Wi-Fi loss and continuous recording. Verify real SD listings and supported clip playback, cancellation and cache cleanup. |
| During the last planned test session where practical | Release | Verify update, rollback and uninstall alongside RideTube. Confirm removing Fit Viewer clears only its files. Capture Store and relevant component versions along with the results. |

Leave live RTSP integration until the local clip pipeline is demonstrated on the BMW. Any vehicle installation remains an explicit owner action.
