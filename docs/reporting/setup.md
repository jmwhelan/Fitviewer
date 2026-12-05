# Reporting setup and remaining acceptance gates

Status 2026-12-04: source implementation for enrollment, per-error preview, private queue, HTTPS client, Worker/D1 delivery and reconciliation is host-tested. Vehicle testing is deferred at the owner's request. The public Store catalog and release remain 0.4.11; these source changes are not a published reporting release. The owner approved live setup. The production Worker/database are now deployed with submissions disabled; the GitHub App/key and exactly one repository installation are verified and configured in Cloudflare. Real issue delivery and duplicate checks passed; cold authentication exceeded the free-plan CPU budget in two samples, so reporting remains disabled. See [acceptance results](acceptance-2026-12-04.md).

## Reviewable deployment

- Worker name: `fitviewer-issue-reporter`; source/config/migrations: `services/issue-reporter/`.
- Database name: `fitviewer-issue-reporter`, binding `DB`. The committed database UUID now identifies the owner-approved live database; it is not a credential.
- Submission switch: `REPORTS_ENABLED=false` until live configuration, quota/CPU checks and issue-test approval.
- Destination: public `jmwhelan/Fitviewer` issues; no arbitrary repository, URL, attachments or free text.
- GitHub App: Issues read/write and required metadata only; install only on this repository. No webhook required.
- Five reports/device/day, twenty globally/day, bounded pairing/request limits. Actual free-tier CPU usage, especially cold RSA signing, still needs live measurement. No paid upgrade is authorized or configured.
- Hourly cleanup removes old bodies/rate rows in bounded batches. Outcome tombstones remain with hard capacity ceilings pending retention review.

Detailed route, approval, revocation, secret-entry and migration instructions are in the [service README](../../services/issue-reporter/README.md). Live resource creation was approved by the owner. Cloudflare device authorization was refreshed with D1 and Worker verification scopes; no billing changes were made.

## Owner setup needed

1. Review/approve the deployment above before creating its live Worker/database. Confirm use of the free plan. Reauthenticate Cloudflare with D1 permissions when ready; keep credentials outside the repository.
2. Register the repository-restricted GitHub App using [GitHub's registration instructions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app). Record numeric App, installation, repository and bot-user IDs. Generate the private key under Credentials → Key pairs → New key and enter it through Wrangler secret input. Never send it in chat or commit it. The service README explains PKCS#8 format.
3. Create D1, set its real UUID in the reviewed config, apply both remote migrations, set non-secret App identifiers and the private-key secret, then deploy with submissions disabled. Verify that unauthorized and approved synthetic requests fail safely. Check free-tier CPU/row usage before enabling.
4. Separately approve **one clearly marked synthetic public issue** before a live end-to-end issue test. Nothing in host tests posts a real issue. Preserve/reconcile its report ID when simulating a lost response; do not blindly generate another report.
5. Only after service acceptance, set the app manifest's `config.reportingEndpoint` to the exact Worker origin (HTTPS workers.dev, no path/query/credentials). That field is copied by the existing builder; it is currently absent, so source builds show setup pending and cannot send. The synthetic Step 1 probe URL is not a report endpoint.
6. Bump the app version and validate/release Store packages separately. No native helper interface changed. An owner-approved on-car install and MGU TLS/interaction acceptance remain deferred gates.

## App behavior

Settings → Logs → View log makes error rows selectable; informational rows stay non-actionable. Selection captures the event and at most five preceding sanitized events immediately. The public title/body is split over preview pages. Approve/save and approve/send remain disabled until every page has been traversed. Opening logs, preview, saved reports or the app never starts an upload.

Issue reporting settings provide manual enrollment, full-fingerprint comparison, manual approval check, saved reports and forgetting the local credential. Owner approval/revocation uses the Cloudflare-authenticated CLI; the device never receives a GitHub credential. Forgetting a local credential does not revoke its server record; the owner must revoke it separately. Re-enrollment cannot silently reuse reports bound to the earlier installation.

Approve and save stores the exact immutable payload, then manual sending uses its original ID/hash. A failed/lost send is uncertain, and exposes status checking rather than another creation action. Explicit checks that return not-found can enable sending the same ID. Server reservations, uncertain outcomes and conflicts cannot trigger blind duplicate creation. A created report shows its issue number and fixed repository link; its local body is removed.

The queue is private mode 0600, max ten payloads (16 KiB each), max 200 metadata tombstones, and max 256 KiB total. Seven-day expiry or Remove local payload removes local report data while preserving duplicate/outcome metadata; it cannot remove a public issue. There is no startup/background retry. A stale `.new` file after an interrupted write fails closed instead of allowing unbounded temporary-file accumulation; owner inspection/recovery is required. Corrupt, full or unavailable reporting storage cannot disable ordinary camera use. A changed service origin rejects the old store rather than forwarding credentials/reports to a different host; endpoint migration requires review.

The transport enforces TLS 1.2 with certificate/hostname verification, no redirects, a twenty-second total request deadline and a 4 KiB response cap. Navigation, visibility/focus loss or shutdown cancels active client I/O; an already received report may still create an issue, so status stays uncertain. The verified helper version is currently unknown; app version is never substituted for it. No camera/Wi-Fi/OEM/playback eligibility behavior changes as part of reporting.

## Reproducible checks

```sh
npm test
npm test --prefix services/issue-reporter
npm run migrate:local --prefix services/issue-reporter
python3 -B tools/test_fitviewer_log_export.py
```

All app suites also pass on pinned Linux AMD64 Node 8.16.2 without public networking. Local TLS tests use ephemeral test certificates with a test-only CA injection; production code never disables verification. Service tests run real local Cloudflare D1 transactions and real RSA signatures with generated ephemeral keys and a fake GitHub API. Host results do not establish MGU internet reachability, free-tier CPU compliance or a successful real GitHub issue.


## Live setup evidence (2026-12-04)

Worker: https://fitviewer-issue-reporter.jasonwhelan.workers.dev . Initial version b193a4f4-1ae8-489f-800f-d0cdcdaccc61 has REPORTS_ENABLED=false, the DB binding, and public repository ID 1483825863. Both migrations applied successfully to the new dedicated database. Existing unrelated databases were not modified.

`node services/issue-reporter/tools/live-check.mjs https://fitviewer-issue-reporter.jasonwhelan.workers.dev` passed real TLS 1.2/certificate verification, unauthorized/pending refusal, approval, disabled submission and expired-credential refusal. It sends only `{}` to the reports route, which cannot create an issue even if accidentally enabled. The synthetic credential was revoked in finally cleanup. Database inspection confirmed zero report rows and one revoked synthetic enrollment. This is host-to-live-service evidence, not MGU acceptance.

The host-only `configure-github.mjs` utility accepts the non-secret App ID, an owner-provided PEM file path outside this repository, and --check or --apply. It verifies exact App permissions, owner and one selected installation/repository using an ephemeral metadata-only GitHub token, revokes that token, converts the key to PKCS#8 in memory, and passes it through Wrangler secret stdin. It prints public identifiers/fixed results only. The local file is tightened to mode 0600. A successful --apply must be followed by Worker deploy to apply the public IDs; report submissions stay disabled throughout. No private key or installation token is accepted in chat or stored in source.


## GitHub configuration completed

Authenticated GitHub verification confirmed App 6065879, installation 189191926, bot 365023255, and only repository 1483825863 (`jmwhelan/Fitviewer`). App permissions are exactly Issues write and metadata read, with no webhook events. The setup utility used and revoked its temporary metadata-only verification tokens. After the initial missing installation was completed by the owner, verification passed; the utility now reports that missing-installation condition explicitly before minting a token.

The owner-provided local PEM stayed outside the repository and was restricted to mode 0600. Its PKCS#8 form was transferred in memory through secret stdin, and Cloudflare secret-list verified only the GITHUB_PRIVATE_KEY binding name. Worker version 87304b1c-ff87-475d-acad-b448d7ed069a contains the verified public IDs and REPORTS_ENABLED=false. Post-deployment live TLS/enrollment/expiry/disabled-submission checks passed; the synthetic credential was revoked. No valid report or GitHub issue was submitted. Setup tests and the live checks do not establish measured cold/warm Worker RSA CPU use or actual issue delivery. Those acceptance steps and Store publication remain pending; vehicle testing remains deferred.

GitHub's current key-management navigation is App settings → Credentials → Key pairs → New key. Download only on the development Mac and provide the operator utility a local file path; never provide the key contents in chat or source control.


## Live acceptance result

The owner-authorized [synthetic issue and duplicate/status test](acceptance-2026-12-04.md) passed with issue #1. Creation took 9 ms CPU; cold read-only GitHub authentication samples reached 14 ms against the published 10 ms Workers Free allowance. Free-plan CPU acceptance did not pass, despite successful sampled responses. The temporary one-payload acceptance window was removed, its credential revoked, and the active Worker remains fully submission-disabled. CPU optimization/retesting is the next gate; no plan upgrade, Store publication or vehicle action was performed.
