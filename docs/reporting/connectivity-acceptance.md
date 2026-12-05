# Step 1 connectivity acceptance

Temporary endpoint: https://fitviewer-report-probe-20261204.jasonwhelan.workers.dev/v1/connectivity

Deployment verified 2026-12-04, version bfaf5344-e754-4ec6-9910-e27d90681e8b. The Worker accepts only a fixed synthetic marker and random nonce, caps input at 512 bytes with a two-second body deadline, disables application observability, has no storage/GitHub bindings, and refuses credentials or extra fields. Cloudflare still processes normal provider request metadata. It returns 410 at/after 2026-12-11T23:59:59Z. Expiry does not delete the Worker.

Run from this source checkout on the Mac:

```sh
node tools/probe_fitviewer_reporting.js https://fitviewer-report-probe-20261204.jasonwhelan.workers.dev/v1/connectivity
```

Expected exit 0 and JSON containing ok:true, schemaVersion:1, a server receivedAt timestamp, tls:"TLSv1.2", certificateVerified:true. The client uses certificate/hostname verification, a five-second total deadline, a 2048-byte response cap, no redirects and explicit cancellation. No TLS bypass or network configuration changes are permitted.

Mac Node 24 and pinned Linux AMD64 Node 8.16.2 both passed against the live endpoint. An initial Cloudflare edge 1042 during deployment propagation failed closed; subsequent tests passed. Local TLS tests cover trusted/untrusted certificates, redirects, response bounds, malformed responses, disconnect, timeout and cancellation. Worker unit tests cover input bounds and stalled bodies.

## Manual MGU gate — pending

No vehicle install or configuration change has been made. The same probe must run under the actual approved MGU application UID and internet/uplink path; host Docker success and a root SSH invocation cannot establish that. A separate temporary app-context harness/package and its exact installed path must be reviewed before asking the owner to approve an on-car install. Do not assume a Node executable path or alter routes, CarPlay or saved Wi-Fi to make this test pass. Park safely, obtain explicit owner approval for the test installation, then run the synthetic probe from that app context and record runtime version, sanitized result, elapsed time, cancellation and offline failure. Remove the temporary package afterward. Stop if OEM behavior degrades. This gate is outstanding, so Phase 1 is not fully accepted on hardware.

To remove the cloud test resource after acceptance (from this checkout, authenticated as its owner):

```sh
npx wrangler@4.171.0 delete --config services/report-connectivity-probe/wrangler.toml
```

No production reporting service, D1 database, GitHub App or issue has been created.


Subsequent rollout: 0.4.12 now includes the enabled reporting client at the owner’s request. A separately approved parked test of its in-app enrollment/report workflow can provide application-context connectivity evidence instead of a new standalone probe package. Neither has been performed by the agent; the original host proof does not establish MGU reachability. Current release/setup: [reporting status](setup.md).
