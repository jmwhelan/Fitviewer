# AGENTS.md — FITCAMX for BMW MGU

## Mission
Build an independently installable MGU Store application for a rooted BMW iDrive 7 MGU that connects to a FITCAMX dashcam over Wi-Fi, displays live video, browses SD-card recordings, plays clips and eventually exports them. Viewing defaults to Park. Prefer adapting proven RideTube infrastructure over rebuilding multimedia support.

## Owner's environment and evidence
- Vehicle: 2020 BMW X3 xDrive30i (G01), iDrive 7, rooted MGU; MGU Store installed.
- Development host: Apple Mac mini; architecture and macOS version not yet supplied. Use Git, native host tools and Docker when required.
- Owner confirmed: FITCAMX HTTP URLs work; command 3015 returns recording XML; RTSP stream plays on an external client; RideTube plays on this MGU; MGU Store connects to FITCAMX Wi-Fi.
- Camera address observed: `192.168.1.254`. Default candidate RTSP URL: `rtsp://192.168.1.254/xxx.mov`; query actual URL rather than assume.
- Not yet confirmed: HTTP/RTSP reachability from the application/service context on MGU, exact camera firmware, codec/profile, concurrent recording during preview, front/rear command mapping, recording download URL, parked-state API, wireless CarPlay coexistence, actual hardware-decoder selection on this vehicle.
- Earlier reported vehicle integration level S15A-20-03-558 may be stale; do not assume current firmware.

## Reference repositories
Inspect actual files and licenses before implementing; record pinned commit SHAs in `docs/upstream.md`. Prior discussion is a lead, not a substitute for source inspection.

| Repository | Use |
|---|---|
| https://github.com/JustAnotherPU/ridetube | Primary base: UI, daemon, decoder, build/release, parked-state handling |
| https://github.com/rweijnen/fitcamxtra | Camera protocol and RTSP/RTP reference |
| https://github.com/lemoyneiv/fitcamx-gen5w | Automotive camera workflows, protocol, recovery, recording limitations |
| https://github.com/robertnisipeanu/mgu-store | Installation, networking, renderer contracts |
| https://github.com/DSOGH/apps | Additional SDK examples, if needed |
| https://github.com/IterioDev/car-apps | Documentation-only reference; do not copy proprietary player code or binaries |

Start with RideTube's `native/ytdec`, daemon, application, release scripts and build documentation. Verify paths against the checked-out revision. Investigate the reported Intel Media SDK decoder, I420/MGVF shared-memory interface, renderer registration, file/index format, clock protocol and ABI. Do not invent these contracts.

## Engineering rules
- Work in small, reviewable commits. Before editing, inspect the repository, report the proposed diff and identify tests. Keep a running `docs/STATUS.md` with evidence, blockers, test commands/results and next steps.
- Follow existing upstream conventions and supported runtime. Node.js 8 compatibility is a working constraint pending source/device confirmation; avoid unsupported syntax, APIs and dependencies. Use lockfiles and reproducible builds.
- Separate camera client, stream receiver, decoder, renderer adapter, UI, Wi-Fi lifecycle and platform safety adapter. Keep protocol logic testable on macOS without BMW hardware.
- Use asynchronous I/O, explicit timeouts, bounded queues, cancellation, retry backoff and structured logs. Do not log passwords, private clip contents or sensitive identifiers.
- Keep original RideTube untouched. Assign unique application/package IDs, service units, IPC endpoints, cache/log/install paths and shared-memory names; verify renderer naming constraints before choosing final names. No global search-and-replace of upstream identifiers.
- No fabricated API results, test passes, or successful on-device claims. Mark tests as host-only, simulated, cross-build or real MGU.
- Do not require a phone, cloud backend or internet during normal camera use.

## Safety and operational boundaries (mandatory)
- Video and clip browsing require Park by default. Reuse and audit authoritative vehicle-state gating. Without passenger consent for the current app session, unknown, stale or unavailable state must deny viewing and departure from safe Park must stop playback. The owner approved a session-only **Passenger viewing** setting in Fit Viewer on the BMW. It can waive Fit Viewer's Park check for viewing only after explicit enablement each time the app opens. Stop passenger playback when its permission expires or is revoked. Always stop playback and hide the surface on loss of visibility, shutdown or IPC failure. Do not bypass OEM restrictions or spoof vehicle state. Test fail-closed behavior. Wi-Fi switching and parked diagnostics retain their Park requirement.
- Never modify factory firmware, coding, vehicle bus messages, OEM camera services, reversing camera, parking assistance or safety systems. No flashing, persistence changes outside application packaging, or unattended vehicle deployment.
- Keep recording intact by default. Some FITCAMX firmware may pause recording during preview; verify behavior on the owner's camera. If preview would interrupt recording, refuse by default; any future opt-in requires a clear warning, explicit parked-user consent and verified recording restoration. No formatting, deletion, firmware updates or undocumented write commands in initial releases.
- Run services with least privilege; use existing approved platform integration only. No broad root helpers or arbitrary shell-command IPC. Treat camera data as untrusted: bound XML size, reject traversal, validate URLs/hosts, sanitize names, enforce disk quotas, and avoid XML external entities.
- Wi-Fi: manual connection first. Do not change routing, CarPlay or saved Wi-Fi settings automatically until recovery has been tested. Never disconnect unrelated networks without user consent. Ensure clean rollback and uninstall.
- Owner must explicitly approve every on-car install or configuration change. Test parked, with safe power conditions. Do not instruct prolonged idling in enclosed spaces. Stop if OEM functions degrade, temperatures/resource usage become concerning, or the head unit becomes unstable.

## Licensing
Confirm licenses at pinned revisions. Prior research reported RideTube GPL-3.0-or-later, FitCamXtra MIT, Gen5W AGPL-3.0 and IterioDev restrictive terms. Preserve copyright, notices and corresponding source obligations. Prefer MIT camera code plus GPL-compatible RideTube code; use Gen5W as protocol/workflow reference, not copied code, unless an explicit compatible licensing strategy is approved. Do not assume GPL-only and AGPL code can be relicensed interchangeably. Do not redistribute BMW proprietary SDK/libraries or third-party binaries without permission. Maintain `THIRD_PARTY_NOTICES.md` and dependency inventory. Flag uncertainty before distribution.

## Definition of done for each change
- Relevant automated tests run and results recorded; compile checks where applicable.
- Error paths, cancellation, resource cleanup, parked-state behavior and recording preservation considered.
- No unintended changes to upstream installation or OEM services.
- Documentation includes exact reproducible build/test steps and any unresolved assumptions.
- On-device acceptance is a separate manual gate; never claim it from host tests.

## First assignment
Read `IMPLEMENTATION_PLAN.md`. Audit RideTube and reference sources, pin revisions, establish Mac build environment, create a uniquely identified fork, and implement a tested read-only FITCAMX client. Stop at the first manual vehicle acceptance gate and provide exact commands and expected outputs. Do not attempt direct live RTSP integration before the local clip pipeline is demonstrated.
