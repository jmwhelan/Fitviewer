# Fit Viewer Passenger

The companion runs on a passenger’s iPhone or iPad with iOS or iPadOS 17 or later. It connects directly to the FITCAMX at `192.168.1.254` over the camera’s Wi‑Fi.

1. Open [FitViewerPassenger.xcodeproj](FitViewerPassenger.xcodeproj) in Xcode. Select the **FitViewerPassenger** scheme, select your device and choose your own signing team in **Signing & Capabilities**. Run the app.
2. On the passenger device, join the FITCAMX Wi‑Fi in Settings. Open **Fit Viewer Passenger**, then tap **Enable for this session**.
3. Choose **Open live view** or **Read SD recordings**. Selecting a recording downloads one MP4 or MOV for local playback, with a 256 MiB limit. Live view accepts H.264 or HEVC over RTSP/TCP when the camera confirms active recording. The companion plays video silently.

The app discards the opt-in every time it goes into the background, loses its verified display, or starts again. A session requires the active app on the built-in screen with capture, mirroring and external displays absent. iOS reports the screen and capture state. The passenger confirms that the device is in passenger use. Pairing or reopening the app never restores authorization. If the first local-network permission prompt interrupts your session, enable Passenger mode again after granting permission.

## Verification

The companion stores the current opt-in in memory. When it revokes access, it cancels camera and playback tasks, clears the video and recording list, and removes the active local clip. FITCAMX HTTP requests are read-only and restricted to the camera address. Live view queries recording status before playback and periodically during it.

From the repository root, regenerate the Xcode project if its configuration or source layout changes:

```sh
xcodegen generate --spec passenger/project.yml
xcodebuild -project passenger/FitViewerPassenger.xcodeproj \
  -scheme FitViewerPassenger -destination 'platform=iOS Simulator,name=iPhone 18 Pro,OS=27.2' \
  -derivedDataPath passenger/build/DerivedData CODE_SIGNING_ALLOWED=NO \
  -parallel-testing-enabled NO test
```

Stationary physical-device acceptance covers permission prompts, detected mirroring and screen recording, media from the owner’s camera, and continuous recordings during preview. The Wi‑Fi association and playback tests may need the passenger device to take over the camera’s local network. Restore your usual Wi‑Fi and verify the camera’s recordings after testing.

The RTP and NAL helpers derive from FitCamXtra at commit `a8663b038a7f802d80f95b986bd6b86171d05260`. The source and compiled app include its [MIT license](FitViewerPassenger/Media/FitCamXtra-LICENSE.txt).
