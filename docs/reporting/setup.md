# Reporting setup and status

Updated 2026-12-04: **reporting is enabled experimentally at the owner’s explicit request**, with the live endpoint configured in Fit Viewer 0.4.12. The earlier free-plan CPU test remains a failed headroom check: cold GitHub authentication reached 14 ms against the nominal 10 ms budget. The owner approved enablement with that known limitation; this is not a claim that it was fixed. No paid upgrade, unattended vehicle install or camera/OEM change was made. Real MGU internet/interaction acceptance remains deferred.

## Live service

- Worker: https://fitviewer-issue-reporter.jasonwhelan.workers.dev
- Active enablement version: `5cc9bfb9-0a7d-4e2f-bdf9-3fe18ed23604`, REPORTS_ENABLED=true.
- Dedicated D1: fitviewer-issue-reporter, binding DB. Database and GitHub IDs in source are non-secret configuration.
- GitHub App 6065879, installation 189191926, bot 365023255; authenticated verification confirmed only jmwhelan/Fitviewer, Issues write and required metadata read, with no extra permissions/events.
- GITHUB_PRIVATE_KEY is in Cloudflare secret storage only; no key is in the app/source package. The owner-provided local PEM remains outside the repo at mode 0600. Setup verification used metadata-only tokens and revoked them afterward.
- No SETUP_* test exceptions remain. Enrollment, expiry/revocation, strict schema/privacy validation, quotas and uncertain-outcome handling stay enforced.

A live enabled-mode check proved unauthorized/pending/expired credentials denied, explicit synthetic owner approval accepted, and an invalid report rejected with 422 invalid_report. It sent only `{}`, created no report/issue and revoked its synthetic credential afterward. Remote version inspection confirmed the enabled flag, secret binding and no test exceptions. The earlier [one synthetic public issue and CPU measurements](acceptance-2026-12-04.md) remain the functional/measurement evidence, not an MGU test.

## Owner-operated device enrollment

No per-device reporting credential is embedded in the public release. After the owner chooses to install/update while safely parked:

1. Open Settings → Logs → Issue reporting → Start enrollment.
2. Compare the full 32-character pairing fingerprint on the device with the operator command input; the ten-minute request alone grants no reporting access.
3. On the Cloudflare-authenticated development Mac, from services/issue-reporter, run `node tools/operator.mjs approve FULL_PAIRING_ID --remote` and type the full fingerprint again.
4. In the app select Check owner approval. The approved credential expires after thirty days. Use `node tools/operator.mjs revoke FULL_PAIRING_ID --remote` to revoke it. Forget local credential removes only the car’s copy, not the server record.

The device generates separate random proof/reporting secrets; D1 stores only their hashes. The server does not return a GitHub token. App re-enrollment cannot silently reuse reports bound to the earlier enrollment. Actual MGU TLS/uplink behavior remains unverified; no network settings are changed automatically to make reporting work.

## Reporting behavior and limits

Error rows are selectable; informational rows remain disabled. Capture immediately freezes the error and at most five preceding sanitized events. The full public title/body is paginated; explicit approve/save/send actions remain disabled until all pages have been traversed. Opening logs/previews/pending reports or starting the app never uploads. No free text, clip contents, paths, camera/network addresses, VIN or credentials enter the v1 schema. Helper version stays unknown unless verifiable.

Private queue: mode 0600, ten payloads maximum (16 KiB each), 200 metadata tombstones, 256 KiB total, seven-day payload expiry. Completed bodies are removed; IDs/outcomes remain for duplicate prevention. Removing a local payload cannot remove an already public issue. Writes, stale temporary files, corrupt storage and service-origin mismatch fail closed for reporting without disabling camera use.

The independent HTTPS client verifies TLS 1.2/hostname/certificates, refuses redirects, bounds the response to 4 KiB and uses a twenty-second overall deadline. Navigation/focus/visibility loss or shutdown cancels client I/O. A cancelled/lost send may have reached GitHub; its state remains uncertain. Manual status checking and same-ID handling avoid blind duplicate creation. The server claims one creation attempt, reconciles exact bot/title/body matches when uncertain, and requires owner review when it cannot establish an outcome.

Server limits: five new reports per installation and twenty globally per rolling day; bounded enrollment starts/pending records; forty recognized requests/minute; 1,000-row capacity ceilings. Hourly bounded cleanup removes expired counters/enrollments and bodies older than seven days, preserving outcome tombstones until retention policy is reviewed. Normal camera use needs no cloud service or internet. Reporting errors may be intermittent because of the recorded CPU limitation; do not silently upgrade billing or weaken TLS/authentication to work around it.

## Build, checks and maintenance

0.4.12 app/helper versions are paired for the existing Store dependency contract. Native media/decoder binaries and broker/Wi-Fi/log-export code are unchanged from 0.4.11. The app manifest config.reportingEndpoint is now set; services/issue-reporter stays out of the car package. Store/USB publication and manual vehicle acceptance are recorded in STATUS.md.

```sh
npm test
npm test --prefix services/issue-reporter
python3 tools/fitviewer_package.py
node tools/test_fitviewer_release.js
python3 tools/prepare_fitviewer_store.py
node tools/test_fitviewer_store.js
```

All seven app suites also pass against packaged scripts on pinned Linux Node 8.16.2; the declared-input Store build passes offline on Node 8/Python 3.12 as uid 10001 with a 200 MB cap. Local service tests use actual local Cloudflare D1 and mocked GitHub; [live acceptance evidence](acceptance-2026-12-04.md) is separate.

Secure key setup/rotation is documented in the [service README](../../services/issue-reporter/README.md). GitHub’s current navigation is App settings → Credentials → Key pairs → New key. Never send private-key contents in chat or source. configure-github --check is read-only verification; --apply intentionally requires submissions disabled first. Keep the one-report acceptance tools disabled during ordinary operation. To pause service safely, set REPORTS_ENABLED=false and deploy the canonical config; do not delete uncertain reservations to retry them. Before repeating any real synthetic issue test, obtain new owner authorization.
