# Third-party notices inventory

This is the Gate A source inventory for Fit Viewer. The current workspace contains project documentation and this inventory. Update it with the exact source, notices and bundled dependencies when app code is incorporated.

| Component | License reported at the pinned revision | Planned use |
| --- | --- | --- |
| RideTube | GPL-3.0-or-later, copyright 2026 JustAnotherPU | Local fork baseline. Preserve its license and notices and satisfy corresponding-source requirements for distributed derivatives. |
| RideTube bundled app kit | MIT, including upstream translation notices | Candidate reuse. Preserve `kit/LICENSE` and applicable notices. |
| RideTube decoder contributions from waze-on-cluster | GPL-3.0-or-later, copyright 2026 Robert Nisipeanu. The `libvsomeip3.so.3.symbols` file is MPL-2.0. | Candidate reuse for the decoder and associated build/ABI files. Preserve per-file and upstream notices. |
| Intel Media SDK API headers in RideTube | MIT, copyright 2007–2019 Intel Corporation | Candidate reuse of the headers with their notice. The unit's runtime libraries remain outside Fit Viewer packages. |
| FitCamXtra | MIT, copyright 2026 Remko Weijnen | Protocol reference. Preserve its notice if any implementation is incorporated. |
| FitCamX Gen5W | AGPL-3.0 license file | Protocol and workflow reference only. |
| MGU Store | GPL-3.0-or-later per its README. The separately marked `mgu-renderd` file is MIT. | External deployment and renderer contract. Review per-file notices if incorporating any code. |
| IterioDev player and BMW OAP SDK | Outside this project's reuse scope | Use MGU Store's documented protocol and approved local SDK workflow. Exclude proprietary code and binaries from the repository and distribution. |

The exact pins and source locations are in [docs/upstream.md](docs/upstream.md). RideTube's `THIRD_PARTY_LICENSES` records additional items including its JPEG decoder and yt-dlp. Resolve which items ship when the Fit Viewer dependency list is known.
