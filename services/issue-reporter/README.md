# Fit Viewer issue reporter (in development)

Phase 2 implements enrollment and report reservation. It makes no GitHub calls yet. Nothing is deployed by these instructions' local commands. Ordinary camera use has no dependency on this service.

## Local setup and checks

Use host Node 24 and Python 3 (test migration parsing). The car continues to target Node 8; this Worker runs Cloudflare's runtime. Wrangler and its matching Miniflare runtime are pinned in package-lock.json.

```sh
cd services/issue-reporter
npm ci --ignore-scripts
npm test
npm run migrate:local
npm run dev
```

Tests run the bundled Worker and migration against local Cloudflare D1, with no GitHub calls. Local `wrangler dev` can accept HTTP on localhost; the production handler requires HTTPS. Integration tests use an HTTPS request URL. `REPORTS_ENABLED=false` is the default; an approved installation receives 503 reporting_not_ready for submissions until setup is complete.

## Enrollment contract

The device generates **two distinct random 32-byte secrets**: proof and reporting credential. Keep both in private storage, never shell arguments or logs. POST `/v1/pairings` accepts exactly `{schemaVersion:1,proof,credential}` where secrets are 64 lowercase hexadecimal characters. It returns a random 32-character pairingId and Unix-seconds expiresAt, ten minutes later. The entire pairing ID is the fingerprint to compare; no shortened code is sufficient for owner approval. The server stores only SHA-256 hashes of the secrets.

The device manually polls POST `/v1/pairings/status` with exactly `{schemaVersion:1,pairingId,proof}`. Approval returns state approved and credentialExpiresAt. It never returns a credential: the device already holds its own generated value. Poll at most once per ten seconds, stop on expiry/cancel, and do not start polling automatically outside enrollment. Lost begin responses require a new pairing; the old request expires.

From this directory, the Cloudflare-authenticated owner compares the full fingerprint shown on the device and approves it:

```sh
node tools/operator.mjs approve FULL_32_CHARACTER_PAIRING_ID --local
node tools/operator.mjs revoke FULL_32_CHARACTER_PAIRING_ID --local
```

The CLI asks to type the fingerprint again. Approval is a guarded update of one unexpired pending pairing, good for thirty days. Empty returned rows mean nothing was approved. An approved/revoked pairing cannot be reapproved; re-enroll with fresh secrets. Replace --local with --remote only after live setup approval. Wrangler's account authentication stays on the operator's computer; the Worker exposes no administration route.

## Report reservations and limits

Authorization is `Bearer <device credential>`. POST `/v1/reports` uses the strict shared v1 contract, 16 KiB UTF-8 maximum and a two-second request-body deadline. GET `/v1/reports/:id` returns only the authenticated installation's minimal state. Repeated IDs with the same canonical payload return the existing reservation; conflicting IDs/payloads/events return 409. Reservation is not a claim that an issue exists. There is no automatic GitHub processing in Phase 2.

Indexed SQLite triggers enforce five new reports per installation and twenty globally in a rolling 24-hour period, atomically with insertion. Pairing limits are ten starts per UTC minute, twenty unexpired pending and one hundred starts per rolling day. All recognized requests share a 120/minute cap. These limits protect service work; provider traffic quotas can still be exhausted by hostile traffic. No IP addresses are stored. Service errors are fixed codes, with no request/credential/SQL-body logging or echo. No CORS, redirects, arbitrary destinations, camera URLs or credentials in query strings are supported.

## Deployment review (not performed)

Before live deployment, create the separately approved D1 database, replace the all-zero local placeholder UUID in wrangler.toml, apply migrations with `wrangler d1 migrations apply DB --remote`, and deploy with submissions disabled. The earlier login has Worker permissions only; D1 setup needs an appropriate Cloudflare login. Keep server keys in Wrangler secrets and out of source/config variables. Check plan availability and CPU/row limits before enabling submissions. Retention cleanup and GitHub integration are subsequent phases; this scaffold must not be enabled as a production submission service yet.

D1 transactions and local migration behavior follow [Cloudflare's D1 database API](https://developers.cloudflare.com/d1/worker-api/d1-database/) and [migration documentation](https://developers.cloudflare.com/workers/wrangler/commands/d1/).
