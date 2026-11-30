# Gate B on the BMW

Fit Viewer 0.1.2 first confirmed that its own iDrive 7 app could reach the FITCAMX camera over manually selected Wi-Fi. The 0.1.4 package keeps that check and includes the [vehicle signal diagnostic](vehicle-test-plan.md). Pressing **Check camera** sends a read-only `3504` request to `192.168.1.254`. If the camera rejects it, Fit Viewer tries the read-only `3012` model query within the same five-second deadline. A camera protocol rejection establishes reachability. Model and firmware may remain unavailable. Socket errors include a short diagnostic code when available.

## Build or copy to USB

The generated 0.1.4 catalog and package are in `dist/fitviewer-usb/`. The 0.2.0 [parked test plan](vehicle-test-plan.md) covers the current build and includes the camera recovery checks from this gate. To reproduce the 0.1.4 host checks, use the project root at revision `817d962`:

```sh
npm ci --ignore-scripts --no-fund
npm test
python3 tools/fitviewer_package.py
node tools/test_fitviewer.js dist/fitviewer_dashcam/source/javascript
docker run --rm --platform linux/amd64 --network none -v "$PWD:/w:ro" -w /w \
  node:8.16.2@sha256:850590ec023ab8579c059460f245f62f9fdd8a49eb9d5edbd2ec7fa956885ca5 \
  node tools/test_fitviewer.js dist/fitviewer_dashcam/source/javascript
```

On a USB stick you choose, make a folder named `mgu-repo/fitviewer` and copy both `catalog.json` and `fitviewer_dashcam@0.1.4.tgz` from `dist/fitviewer-usb/` into that folder. If you used this stick for an earlier build, replace its old `catalog.json`. The Store reads local catalogs from this layout. The host package expects the Store to provision the BMW SDK from a local donor during installation.

## Parked owner check

1. With the vehicle safely parked, plug in the stick and open **MGU Store → USB**. Select **Fit Viewer 0.1.4** and approve the install or update when ready.
2. Connect to the FITCAMX Wi-Fi using your existing MGU Store workflow. Open **Fit Viewer** and select **Check camera**. Expected result is **Camera reachable**, with a model and firmware if the reply contains recognized fields. Record the exact message and whether the fields appeared.
3. Once you choose to disconnect from the camera network, try the check again. Expected result is an unreachable or timeout message within about five seconds, with the model and firmware cleared. Reconnect and check once more. During a check, navigating away should clear the result and cancel the pending request.
4. Restore your usual network through the Store. Confirm that the OEM iDrive functions you normally use and RideTube still work. Remove **Fit Viewer** through the Store if you are ready to test uninstall, then verify that just the Fit Viewer tile is gone.

Send back the exact status shown in steps 2 and 3, your MGU Store version if available, and whether the install and removal behaved as expected. For any XML you already have through your authorized setup, share only a redacted example that preserves the tag structure. Remove names, timestamps, serial numbers, credentials and clip paths.

## Optional read-only diagnosis

If the app check fails and you already have authorized access to the MGU shell, run this while parked and connected to the camera Wi-Fi:

```sh
curl -fsS --max-time 10 'http://192.168.1.254/?custom=1&cmd=3504'
```

A hardware-information XML response, including a camera status rejection, shows that this shell can reach the camera. The same URL with `cmd=3012` can check whether the firmware reports a model string. Use the app result to judge access under Fit Viewer's UID. If the Store or on-car check fails, note the exact error before changing any configuration.
