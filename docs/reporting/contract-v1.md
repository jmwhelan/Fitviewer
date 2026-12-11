# Report contract v1

Status: v1 contract introduced in Step 1 and shipped experimentally in 0.4.12. UI/enrollment/service and one live synthetic issue are verified on the host; reporting is enabled at the owner’s request despite the recorded cold-authentication CPU limitation. See [current setup/status](setup.md); real MGU acceptance is still deferred.

The normative validator/template is `apps/fitviewer_dashcam/report-contract.js`, shared without platform I/O. `report-v1.schema.json` describes its JSON shape; runtime validation additionally enforces calendar dates, unique event IDs, selected error severity and UTF-8 byte bounds. Regenerate schema and synthetic fixtures with `node tools/update_report_contract.js`.

The exact top-level fields are schemaVersion (1), random reportId, reporting appVersion, verified helperVersion (or unknown), selected event and context. Context contains at most five preceding sanitized events. The request JSON and canonical public body are each limited to 16 KiB. The event allowlist, enum values and numeric limits come from diagnostic-schema.js; arbitrary strings, paths, camera/network addresses, user identifiers, credentials and attachments are excluded. Client capture removes unknown optional data; strict receiver validation rejects unknown fields rather than trusting client sanitation. Future service code must call this same strict validator.

`error-report.capture` requires the caller to await logger.ready. It copies the selected stable event and preceding context synchronously, then requires a successful log flush before returning the immutable preview. The preview includes the complete title/body, canonical JSON, SHA-256 and a public-repository warning. The later Send implementation must submit that approved JSON unchanged. Opening a preview never uploads. Helper version must come from verified helper evidence, never from the app version. The original event app version can be unknown for legacy rows and differs from the reporting app version.

The public body omits local event IDs and contains only a random per-report reconciliation marker. No installation ID is public. Head-unit timestamps are labeled untrusted. The future server records its receipt time in response/private metadata without silently changing the approved public body. No free-text notes are accepted in v1.

## Log migration

Diagnostics persist schemaVersion 2 with CSPRNG 128-bit IDs. Existing valid unique IDs survive restart; legacy or duplicate IDs receive distinct IDs. Legacy event appVersion is unknown. Existing sanitized history is migrated atomically using the existing private log persistence path. The existing limits remain 200 events and 128 KiB, including added metadata; oldest rows can be trimmed to stay within those bounds. RNG/storage failure leaves ordinary logging usable but must prevent reporting an identity that cannot be made durable. Downgrading to an older logger can strip IDs; report preparation must always verify durability again.

## Future endpoint/error contract

The repository is fixed to jmwhelan/Fitviewer; the client cannot supply a destination or outbound URL. The anonymous POST /v1/reports validates this v1 body before reserving a report ID. GET /v1/reports/:id returns minimal status without authentication; pairing routes are legacy compatibility only. Expected service outcomes: 401 enrollment required, 422 invalid body, 409 conflicting ID/payload, 429 quota with bounded retry guidance, and 503 unavailable. Successful/uncertain outcomes must distinguish created from pending reconciliation; an uncertain GitHub POST is never blindly repeated. These routes are deployed; see setup.md for current rollout status.

## Reproducible host checks

- `npm test` includes source, UI, logging, controller, report contract/migration and local HTTPS failure tests.
- `npm test --prefix services/report-connectivity-probe` tests the temporary Worker without contacting GitHub.
- `python3 -B tools/test_fitviewer_log_export.py` checks USB-log compatibility.

All fixture events are synthetic. No GitHub credential is required by Step 1.


From 0.4.23, optional bounded numeric playback measurements are decodedFrames/shownFrames (0..36000), positionMs (0..2147483647), presentedMs (0..610000), bufferedBytes/releasedBytes (0..2147483648). bufferedBytes is allocated blocks in the prepared video file, not total filesystem usage or an estimate of the user's quota. No new arbitrary string or identifier is accepted. The deployed service must carry the matching shared allowlist before app publication.
