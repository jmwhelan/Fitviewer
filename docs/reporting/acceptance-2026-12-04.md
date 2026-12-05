# Live reporting acceptance — 2026-12-04

Subsequent owner decision: experimental reporting was enabled for 0.4.12 despite this CPU finding; see [current status](setup.md). The measurements and cleanup state below describe the earlier test and are unchanged.

Outcome at test completion: **real issue delivery and duplicate/status checks passed; free-plan CPU headroom did not pass.** General reporting remains disabled. Vehicle testing remains deferred by the owner.

The owner explicitly authorized CPU measurement and one public synthetic issue. [Issue #1](https://github.com/jmwhelan/Fitviewer/issues/1) was created by `jmwhelan-fitviewer-reports[bot]`, titled `[SYNTHETIC SETUP TEST] [Fit Viewer 0.4.11] media failed [live]`. Its exact approved body starts with an explicit synthetic-test notice, includes only fixed sample diagnostics and unknown helper version, and contains no real vehicle/footage data. Its report marker is `3d10e65a4581fa60d77b7d814327c067`.

The identical report ID/payload retry returned issue #1; a fresh-process read-only status request also returned #1. GitHub contained exactly one matching marker. D1 had one created reservation with issue_number 1 and body NULL. The issue was not closed, edited or deleted by this test.

## Provider CPU measurements

| Operation | Samples | CPU time | Wall time |
| --- | --- | --- | --- |
| Cold GitHub authentication + repository check | 7 | 5, 7, 9, 12, 6, 9, 14 ms | 442–751 ms |
| Warm cached-token repository check | 1 | 2 ms | 296 ms |
| Actual issue creation | 1 | 9 ms | 967 ms |
| Identical retry | 1 | 5 ms | 110 ms |
| Read-only report status | 1 | 5 ms | 71 ms |

These are Cloudflare's per-invocation cpuTime/wallTime fields, not host wall timers. [Workers Free publishes a 10 ms CPU allowance](https://developers.cloudflare.com/workers/platform/limits/). Two cold authentication samples exceeded it even though all measured requests completed successfully; consistent free-plan headroom is therefore not demonstrated. A single 9 ms creation is not enough to declare this reliable on the free plan. Small samples from one host/location are not a latency or capacity guarantee.

Test-gated counters showed fresh instances (isolateCheck=1/clientGeneration=1) on cold requests and a reused instance (isolateCheck=2/clientGeneration=1) on the warm request. This supports the inference that process-memory caching cannot cover every request. Cache identity now compares only the relevant credential/configuration values, avoiding unnecessary replacement when environment wrapper objects change. The cold-instance cost still needs optimization or a safe token-refresh design before free-plan rollout; do not solve this by silently changing billing plans or moving GitHub credentials to the car.

The [sanitized measurements](acceptance-2026-12-04.json) contain only operation labels, timings, statuses and outcomes. The timing collector discarded raw headers, query parameters, bodies, logs and exception data before saving output. It used a temporary Wrangler live tail, not a paid Tail Worker resource; the monitor was stopped.

## Restricted test window and cleanup

General REPORTS_ENABLED stayed false throughout. Temporary SETUP_REPORT_ID, SETUP_INSTALLATION_ID and SETUP_PAYLOAD_SHA256 variables admitted only one approved synthetic installation and its exact canonical payload. Every other installation, report ID or modified payload stayed disabled. Only this test ID received the fixed synthetic title/body notice. The gated read-only setup check exercised signing/token acquisition and repository metadata without creating issues.

After acceptance, the canonical disabled configuration was redeployed as version `c5a56e45-73c3-4b9b-845c-f82d813365fb`. Remote version inspection confirmed REPORTS_ENABLED=false, no SETUP_* bindings, and the private-key secret binding still present. D1 confirmed the synthetic credential revoked and the report tombstone retained/body removed. Plaintext synthetic proof/credential values were removed from the local private session. No actual App key or token was printed or committed. No on-car install, app endpoint, Store catalog, helper binary or paid-plan change occurred.

## Reproduction and boundaries

Local safety/duplicate/privacy checks: `npm test --prefix services/issue-reporter` (26 tests passed). The host-only `tools/acceptance.mjs` supports separate init/enroll/window/probe/send/retry/status/verify/cleanup steps; `tools/metrics.mjs` filters provider measurements. The one approved public issue has already been used: **do not initialize another report or create another real issue without owner authorization.** Existing closed session metadata can verify issue #1 without recreating it. Use a private session path outside the repository. A new acceptance run must keep general submissions disabled, review its exact preview, restrict the window to the one immutable payload, and always remove that window/revoke the synthetic credential afterward.

Next work is reducing/partitioning cold authentication CPU and repeating timing checks with fresh Worker instances. Store publication and real MGU acceptance are separate later gates.
