# Fit Viewer status

Updated 2026-11-29. See [upstream.md](upstream.md) for source revisions and interface details.

| Milestone | Status | Evidence or next condition |
| --- | --- | --- |
| A — source audit and decoder baseline | HOST PASS | Four pinned references, interface map, license inventory, host tests and Docker target check recorded below. |
| B — camera HTTP from MGU app/service | NOT STARTED | Implement the read-only mock-tested client and a minimal independent package. Owner-operated MGU validation is separate. |
| C — local clip and renderer | NOT STARTED | Verify parked state, unique renderer file and decoder behavior on the actual unit. |
| D — parked live preview | NOT STARTED | Requires a verified local playback path, actual stream codec and evidence that preview preserves recording. |
| E — clips from the camera | NOT STARTED | Requires a verified camera path mapping, supported clip format and bounded download behavior. |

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

Full RideTube app, service package and release staging were outside this decoder check. There is no local `oap-sdk` in the RideTube checkout, and `python3.12` was not on the host PATH during the audit. Revisit those prerequisites when preparing the app package.

## Next implementation

Set up the local Fit Viewer fork and choose distinct app and package identifiers. Start with an independently testable read-only client for the `3504` identity probe and `3015` recording metadata. Use mock fixtures for empty and valid lists, malformed/truncated and oversized XML, nonzero command errors, timeouts, cancellation, and invalid paths. Check compatibility with the pinned upstream app's Node 8 runtime.

Owner-device evidence still needed includes representative redacted XML, HTTP reachability under Fit Viewer's app or service UID, a reliable parked-state interface, MGU decoder/renderer compatibility, and recording continuity. Keep camera writes, playback and clip browsing disabled until their relevant prerequisites are satisfied.
