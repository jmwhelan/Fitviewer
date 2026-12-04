# Third-party notices inventory

This inventory covers the Fit Viewer Gate B and Gate C packages and the pinned sources used for the project audit.

| Component | License reported at the pinned revision | Planned use |
| --- | --- | --- |
| RideTube | GPL-3.0-or-later, copyright 2026 JustAnotherPU | Local fork and app build baseline. The package carries the root license and upstream notices. |
| RideTube bundled app kit | MIT, including upstream translation notices | Used for the Fit Viewer app runtime, RHMI layout and package. The package carries `LICENSE.kit` and bundled font notices. |
| RideTube decoder contributions from waze-on-cluster | GPL-3.0-or-later, copyright 2026 Robert Nisipeanu. The `libvsomeip3.so.3.symbols` file is MPL-2.0. | Gate C builds the adapted Fit Viewer decoder from this source and includes the upstream license and notices. Preserve per-file and upstream notices. |
| Intel Media SDK API headers in RideTube | MIT, copyright 2007–2019 Intel Corporation | Gate C builds with these headers and includes their notice. The unit supplies the runtime libraries. |
| FFmpeg 7.1.5 | LGPL-2.1-or-later in this configuration | Fit Viewer's media reader links libavformat, libavcodec and libavutil. The playback tool includes FFmpeg's LGPL text. |
| FitCamXtra | MIT, copyright 2026 Remko Weijnen | Protocol reference. Preserve its notice if any implementation is incorporated. |
| sax 1.4.3 | BlueOak-1.0.0 | Bundled XML parser, pinned by integrity in `package-lock.json`. Its `LICENSE.md` accompanies the shipped module. |
| FitCamX Gen5W | AGPL-3.0 license file | Protocol and workflow reference only. |
| MGU Store | GPL-3.0-or-later per its README. The separately marked `mgu-renderd` file is MIT. | External deployment and renderer contract. Review per-file notices if incorporating any code. |
| IterioDev player and BMW OAP SDK | Outside this project's reuse scope | Use MGU Store's documented protocol and approved local SDK workflow. Exclude proprietary code and binaries from the repository and distribution. |

The exact source pins are in [docs/upstream.md](docs/upstream.md). The Gate C catalog contains the Fit Viewer app and a separate local playback tool with the adapted decoder, helper and generated clip. The corresponding build sources are in `apps/fitviewer_dashcam`, `kit`, `native/fitviewer-local`, `native/ytdec` and the Fit Viewer tools. Build instructions are in [docs/vehicle-test-plan.md](docs/vehicle-test-plan.md). Preserve licensing and corresponding-source obligations when distributing a Fit Viewer derivative.

Fit Viewer 0.3.0 links an unmodified [FFmpeg 7.1.5 source release](https://ffmpeg.org/releases/ffmpeg-7.1.5.tar.xz). The build recipe and SHA-256 are in `native/fitviewer-local/Makefile`. Rebuilding `media.c` with a modified LGPL library is supported by rebuilding that target. For redistribution, provide corresponding source and the relinkable build material with the tool and license notices.

Fit Viewer 0.4.0 includes `apps/fitviewer_dashcam/speller.js`, adapted from MGU Store's `apps/robertn_store/src/speller.js` at pinned revision `5a4d953a057a1646b26b79e5b5e2a5114a5d8660`. Copyright (C) 2026 Robert Nisipeanu and IterioDev, GPL-3.0-or-later (MGU Store README and root LICENSE). The corresponding source and GPL license accompany the app source. No proprietary IterioDev player or BMW SDK code is incorporated. Sidebar graphics and controller integration are Fit Viewer code built on the existing MIT app kit.


For offline MGU Store branch builds, `vendor/sax` carries sax 1.4.3's implementation, package metadata and Blue Oak license from the verified app package. `deployment/fitviewer-local` carries the versioned tool's target binaries, helper sources, units and notices; these are generated distribution copies, with corresponding build source in `native/` and the pinned FFmpeg source attached to the release.


Reporting service development tooling (not bundled in the car app): Wrangler 4.171.0 (MIT OR Apache-2.0), Miniflare 5.20261201.0-beta (MIT), workerd 1.20261201.1 (Apache-2.0), and esbuild 0.28.2 (MIT), as declared by the installed pinned packages. Complete transitive versions/integrities are in services/issue-reporter/package-lock.json. Wrangler uses this matching Miniflare beta runtime internally; it is a local test dependency. The deployed Worker bundles project code and the shared report schema only; the new car modules use Node built-ins and introduce no runtime npm dependency. No GitHub SDK, private key, test certificate or proprietary BMW binary is added.
