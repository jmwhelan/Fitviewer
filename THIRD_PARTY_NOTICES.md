# Third-party notices inventory

This inventory covers the Fit Viewer BMW packages, the passenger companion and the pinned sources used for the project audit.

| Component | License reported at the pinned revision | Planned use |
| --- | --- | --- |
| RideTube | GPL-3.0-or-later, copyright 2026 JustAnotherPU | Local fork and app build baseline. The package carries the root license and upstream notices. |
| RideTube bundled app kit | MIT, including upstream translation notices | Used for the Fit Viewer app runtime, RHMI layout and package. The package carries `LICENSE.kit` and bundled font notices. |
| RideTube decoder contributions from waze-on-cluster | GPL-3.0-or-later, copyright 2026 Robert Nisipeanu. The `libvsomeip3.so.3.symbols` file is MPL-2.0. | Gate C builds the adapted Fit Viewer decoder from this source and includes the upstream license and notices. Preserve per-file and upstream notices. |
| Intel Media SDK API headers in RideTube | MIT, copyright 2007–2019 Intel Corporation | Gate C builds with these headers and includes their notice. The unit supplies the runtime libraries. |
| FFmpeg 7.1.5 | LGPL-2.1-or-later in this configuration | Fit Viewer's media reader links libavformat, libavcodec and libavutil. The playback tool includes FFmpeg's LGPL text. |
| FitCamXtra | MIT, copyright 2026 Remko Weijnen | Protocol reference and RTP/NAL helpers reused in the passenger companion. Its MIT license accompanies the copied source and ships in that app bundle. |
| sax 1.4.3 | BlueOak-1.0.0 | Bundled XML parser, pinned by integrity in `package-lock.json`. Its `LICENSE.md` accompanies the shipped module. |
| FitCamX Gen5W | AGPL-3.0 license file | Protocol and workflow reference only. |
| MGU Store | GPL-3.0-or-later per its README. The separately marked `mgu-renderd` file is MIT. | External deployment and renderer contract. Review per-file notices if incorporating any code. |
| IterioDev player and BMW OAP SDK | Outside this project's reuse scope | Use MGU Store's documented protocol and approved local SDK workflow. Exclude proprietary code and binaries from the repository and distribution. |

The exact source pins are in [docs/upstream.md](docs/upstream.md). The Gate C catalog contains the Fit Viewer app and a separate local playback tool with the adapted decoder, helper and generated clip. The corresponding build sources are in `apps/fitviewer_dashcam`, `kit`, `native/fitviewer-local`, `native/ytdec` and the Fit Viewer tools. Build instructions are in [docs/vehicle-test-plan.md](docs/vehicle-test-plan.md). Preserve licensing and corresponding-source obligations when distributing a Fit Viewer derivative.

Fit Viewer 0.3.0 links an unmodified [FFmpeg 7.1.5 source release](https://ffmpeg.org/releases/ffmpeg-7.1.5.tar.xz). The build recipe and SHA-256 are in `native/fitviewer-local/Makefile`. Rebuilding `media.c` with a modified LGPL library is supported by rebuilding that target. For redistribution, provide corresponding source and the relinkable build material with the tool and license notices.
