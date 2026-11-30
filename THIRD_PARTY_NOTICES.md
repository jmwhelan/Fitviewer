# Third-party notices inventory

This inventory covers the Fit Viewer Gate B packages and the pinned sources used for the project audit.

| Component | License reported at the pinned revision | Planned use |
| --- | --- | --- |
| RideTube | GPL-3.0-or-later, copyright 2026 JustAnotherPU | Local fork and app build baseline. The package carries the root license and upstream notices. |
| RideTube bundled app kit | MIT, including upstream translation notices | Used for the Fit Viewer app runtime, RHMI layout and package. The package carries `LICENSE.kit` and bundled font notices. |
| RideTube decoder contributions from waze-on-cluster | GPL-3.0-or-later, copyright 2026 Robert Nisipeanu. The `libvsomeip3.so.3.symbols` file is MPL-2.0. | Candidate reuse for the decoder and associated build/ABI files. Preserve per-file and upstream notices. |
| Intel Media SDK API headers in RideTube | MIT, copyright 2007–2019 Intel Corporation | Candidate reuse of the headers with their notice. The unit's runtime libraries remain outside Fit Viewer packages. |
| FitCamXtra | MIT, copyright 2026 Remko Weijnen | Protocol reference. Preserve its notice if any implementation is incorporated. |
| sax 1.4.3 | BlueOak-1.0.0 | Bundled XML parser, pinned by integrity in `package-lock.json`. Its `LICENSE.md` accompanies the shipped module. |
| FitCamX Gen5W | AGPL-3.0 license file | Protocol and workflow reference only. |
| MGU Store | GPL-3.0-or-later per its README. The separately marked `mgu-renderd` file is MIT. | External deployment and renderer contract. Review per-file notices if incorporating any code. |
| IterioDev player and BMW OAP SDK | Outside this project's reuse scope | Use MGU Store's documented protocol and approved local SDK workflow. Exclude proprietary code and binaries from the repository and distribution. |

The exact source pins are in [docs/upstream.md](docs/upstream.md). The Gate B package contains the Fit Viewer app, kit runtime and sax. The decoder and RideTube daemon, JPEG dependency, yt-dlp and proprietary BMW SDK are outside the Gate B package. Preserve licensing and corresponding-source obligations when distributing a Fit Viewer derivative.
