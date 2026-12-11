# Fit Viewer issue reporter

The service is enabled experimentally at the owner's explicit request and accepts anonymous submissions from Fit Viewer 0.4.22. Authenticated setup verified one selected repository and only Issues write/metadata read. Cold authentication CPU reached 14 ms in the [live acceptance test](../../docs/reporting/acceptance-2026-12-04.md), so intermittent free-plan failures remain possible. No paid upgrade occurred. Tests use mocked GitHub unless explicitly documented as live; camera use is independent of this service.

## Local setup and checks

Use host Node 24 and Python 3 (test migration parsing). The car continues to target Node 8; this Worker runs Cloudflare's runtime. Wrangler and its matching Miniflare runtime are pinned in package-lock.json.

```sh
cd services/issue-reporter
npm ci --ignore-scripts
npm test
npm run migrate:local
npm run dev
```

Tests run the bundled Worker and migration against local Cloudflare D1, with a mocked GitHub API. Local `wrangler dev` can accept HTTP on localhost; the production handler requires HTTPS. Integration tests use an HTTPS request URL. `REPORTS_ENABLED=true` is now owner-approved. Set it false to suspend submissions; submissions then receive 503 reporting_not_ready.

## Legacy enrollment contract (clients before 0.4.22)

The device generates **two distinct random 32-byte secrets**: proof and reporting credential. Keep both in private storage, never shell arguments or logs. POST `/v1/pairings` accepts exactly `{schemaVersion:1,proof,credential}` where secrets are 64 lowercase hexadecimal characters. It returns a random 32-character pairingId and Unix-seconds expiresAt, ten minutes later. The entire pairing ID is the fingerprint to compare; no shortened code is sufficient for owner approval. The server stores only SHA-256 hashes of the secrets.

The device manually polls POST `/v1/pairings/status` with exactly `{schemaVersion:1,pairingId,proof}`. Approval returns state approved and credentialExpiresAt. It never returns a credential: the device already holds its own generated value. Poll at most once per ten seconds, stop on expiry/cancel, and do not start polling automatically outside enrollment. Lost begin responses require a new pairing; the old request expires.

From this directory, the Cloudflare-authenticated owner compares the full fingerprint shown on the device and approves it:

```sh
node tools/operator.mjs approve FULL_32_CHARACTER_PAIRING_ID --local
node tools/operator.mjs revoke FULL_32_CHARACTER_PAIRING_ID --local
```

The CLI asks to type the fingerprint again. Approval is a guarded update of one unexpired pending pairing, good for thirty days. Empty returned rows mean nothing was approved. An approved/revoked pairing cannot be reapproved; re-enroll with fresh secrets. Replace --local with --remote only after live setup approval. Wrangler's account authentication stays on the operator's computer; the Worker exposes no administration route.

## Report reservations and limits

Fit Viewer 0.4.22 sends no Authorization header. Enrollment and sign-in are not required. Older approved clients can still send a legacy `Bearer <device credential>`; an invalid supplied credential is rejected. POST `/v1/reports` uses the strict shared v1 contract, 16 KiB UTF-8 maximum and a two-second request-body deadline. GET `/v1/reports/:id` returns only minimal state/issue number, without report contents or device metadata; no authentication is required (legacy bearer requests retain their installation scope). Repeated IDs with the same canonical payload return the existing reservation; conflicting IDs/payloads/events return 409. Reservation is not a claim that an issue exists. With valid server configuration, the submitting request claims a reserved report once and creates its exact approved title/body. Uncertain/in-flight outcomes can be reconciled on later explicit status checks, but are never made eligible for another creation POST.

Indexed SQLite triggers enforce twenty new reports globally (legacy authenticated clients additionally retain their five-per-installation limit) in a rolling 24-hour period, atomically with insertion. Pairing limits are ten starts per UTC minute, twenty unexpired pending and one hundred starts per rolling day. All recognized requests share a 40/minute cap. These limits protect service work; provider traffic quotas can still be exhausted by hostile traffic. No IP addresses are stored. Service errors are fixed codes, with no request/credential/SQL-body logging or echo. No CORS, redirects, arbitrary destinations, camera URLs or credentials in query strings are supported.

## Live deployment (experimental enablement)

Before live deployment, create the separately approved D1 database, use the reviewed database UUID in wrangler.toml, apply migrations with `wrangler d1 migrations apply DB --remote`, and deploy with submissions disabled. The earlier login has Worker permissions only; D1 setup needs an appropriate Cloudflare login. Keep server keys in Wrangler secrets and out of source/config variables. Check plan availability and CPU/row limits before enabling submissions. A GitHub App and the setup/CPU/end-to-end gates below are required before enabling production submissions.

D1 transactions and local migration behavior follow [Cloudflare's D1 database API](https://developers.cloudflare.com/d1/worker-api/d1-database/) and [migration documentation](https://developers.cloudflare.com/workers/wrangler/commands/d1/).

## GitHub App setup — owner configuration still required

Register an App on GitHub with repository **Issues: read and write**, required metadata access, no webhook, and installation restricted to **jmwhelan/Fitviewer**. No Contents, Actions or administration permission is needed. Record its numeric App ID, installation ID, repository ID and bot user ID as GITHUB_APP_ID, GITHUB_INSTALLATION_ID, GITHUB_REPOSITORY_ID and GITHUB_BOT_ID. These are configuration identifiers, not device inputs. Install the App only on the intended repository. Keep GITHUB_PRIVATE_KEY in a Worker secret. The adapter accepts PKCS#8 PEM (`BEGIN PRIVATE KEY`); convert a downloaded PKCS#1 key locally with OpenSSL and restrictive file permissions before secure secret entry. Never paste private keys into chat, source or shell arguments.

From this directory, `npx wrangler secret put GITHUB_PRIVATE_KEY` prompts for the secret without putting it in source. Non-secret numeric IDs can be configured as reviewed Wrangler variables. Token minting explicitly requests only the configured repository ID and Issues write permission. GitHub API version is pinned to 2026-03-10. Only api.github.com and the fixed Fitviewer issue routes are used; redirects are refused. Installation tokens expire, are cached in memory only and never returned to the device. See [GitHub's installation authentication documentation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation).

Delivery transitions reserved → in_flight before the issue POST, then created with an issue number and no retained body. Network/5xx/malformed-success outcomes become uncertain. Definitive rejection becomes needs_review; there is no automatic creation retry. If saving the issue number fails, in_flight remains durable. After thirty seconds an explicit status read can reconcile at most two pages of recent issues, matching exact canonical title/body and the configured bot ID. Missing/ambiguous matches become needs_review; an unsuccessful lookup remains pending. Report status never constructs a link from an arbitrary server URL. An operator-resolution UI is still future work; never delete an uncertain row to retry it.

Hourly bounded cleanup deletes expired rate-counter rows and expired unreferenced enrollments, and removes report bodies after seven days while preserving ID/hash/outcome metadata. Completed reports drop bodies immediately. Metadata currently stays retained, with hard ceilings of 1,000 report and enrollment rows; the service fails closed at capacity. Thirty-day outcome-metadata deletion remains deferred until duplicate retention policy is reviewed. This conservative deviation avoids re-enabling an old event after deleting its tombstone.

Before enabling REPORTS_ENABLED, prove configured secrets, free-tier CPU budget (including cold RSA signing), local/mocked tests and synthetic live authentication. Creating one clearly marked real test issue needs separate owner approval. The Worker is enabled; the earlier separately authorized synthetic issue is documented in the acceptance results. A reporting timeout may mean the issue exists; the client must preserve its report ID and check status, never generate a fresh report as a retry.


Owner setup tools (host Node 24):

```sh
node tools/configure-github.mjs APP_ID /absolute/private/path/app.pem --check
node tools/configure-github.mjs APP_ID /absolute/private/path/app.pem --apply
node tools/live-check.mjs https://fitviewer-issue-reporter.jasonwhelan.workers.dev
```

`--check` verifies App/installation permissions and exactly one selected repository with a metadata-only token that it revokes afterward. `--apply` additionally writes public IDs and transfers PKCS#8 key material through Wrangler secret stdin. Keys must be outside the repo and are never printed. Deploy afterward to apply public variables. The legacy live check creates/approves/expires/revokes one synthetic enrollment and sends only an invalid report body; it cannot create a GitHub issue. Run it only as the authenticated owner against the reviewed endpoint/database.


Live acceptance tooling (`tools/acceptance.mjs`, `tools/metrics.mjs`) is host-only and never auto-runs. It keeps normal submissions disabled, gates one exact synthetic payload/installation/hash, marks the issue clearly synthetic, and tears the window down afterward. GET /v1/setup/check works only inside that temporary authenticated window. Outside it, the endpoint cannot exercise GitHub. Setup counters contain only per-instance integers/cache labels; no identifiers or tokens. Creating another public issue requires new owner authorization. The retained source configuration has no SETUP_* variables. No database migration was needed for this test.


Enabled-mode non-creation check: `node tools/live-check.mjs https://fitviewer-issue-reporter.jasonwhelan.workers.dev --enabled`. It expects an approved invalid report to be refused with 422, always sends only `{}`, and revokes its temporary credential. The old no-flag mode intentionally expects a disabled service. Do not invoke acceptance.mjs send to test enablement: the single previously approved real issue has already been created and any new one needs owner approval.

## Anonymous reporting rollout (0.4.22)

Apply migration `0003_anonymous_reports.sql` before deploying this Worker. It copies every report field before replacing the enrollment foreign key, retains old report IDs/outcomes/tombstones, and adds global event duplicate protection. Anonymous rows use the constant `anonymous`, not a device identifier. Existing pairing routes/operator tools are legacy compatibility only; the app removes enrollment controls and unused local secrets. No IP identifiers, cookies or device tokens are introduced.

For a production non-creation check, POST only `{}` to `/v1/reports` with Content-Type application/json and no Authorization header: expect 422 invalid_report. An unknown random report ID returns 404; anonymous `/v1/setup/check` returns 404. Do not submit a valid fixture to production: that would create a public GitHub issue. Local tests mock GitHub and cover actual anonymous creation, stable retries, minimal status, migration and global quotas.
