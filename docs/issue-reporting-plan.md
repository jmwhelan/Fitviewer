> Preview policy update (2026-12-14, owner request): 0.4.25 permits Send/Save from the first preview page. Any historical mandatory page-traversal requirements below are superseded. Explicit Send and the public-issue notice remain.

> Current policy override (2026-12-11, owner request): from 0.4.22, submissions and minimal outcome status are anonymous. Enrollment/authentication sections below describe the historical design and legacy client compatibility, not a setup requirement. See [current setup](reporting/setup.md). Public preview/explicit Send, strict validation, shared quotas and duplicate protection remain.

# Per-error GitHub reporting implementation plan

Status: reporting is enabled experimentally in 0.4.12 at the owner's explicit request, despite the measured cold-authentication CPU limitation. App/key/repository scope, live issue/duplicate/status checks and host packaging are verified. Free-plan headroom still did not pass (up to 14 ms); vehicle acceptance remains deferred. See [setup/status](reporting/setup.md) and [historical live results](reporting/acceptance-2026-12-04.md).

## Goal and first-version decisions

Make every error in Settings → Logs selectable. Selecting an error opens a stable snapshot of that event, a report preview, and an explicit Send action. A successful submission creates an issue in `jmwhelan/Fitviewer` and shows its issue number. Nothing uploads merely because an error occurs or the log viewer opens.

Use one Cloudflare Worker, one D1 database, and a GitHub App installed only on this repository. Use an included workers.dev endpoint initially; a custom domain is optional. Keep normal viewing and camera operation independent of reporting availability. First rollout is restricted to owner-approved installations, with no anonymous submission or public self-registration. Owner approval can use a local Cloudflare-authenticated operator CLI; a public administration website is not needed for the first version.

Phase 1 now includes the [contract and migration](reporting/contract-v1.md) and an owner-authorized [temporary synthetic connectivity Worker](reporting/connectivity-acceptance.md). Production reporting/enrollment source is implemented, and one explicitly authorized synthetic issue was created; the sequence and original acceptance gates below record the implementation plan. No vehicle configuration, automatic Wi-Fi switching, OEM changes, or changes to playback eligibility are part of reporting.

## Architecture

```mermaid
flowchart LR
    A[Fit Viewer: select error and approve preview] -->|HTTPS authenticated report| W[Cloudflare Worker]
    W <-->|Pairing, credential hashes, submission state| D[D1]
    S[Worker secrets: GitHub App private key] --> W
    W -->|GitHub App installation token| G[jmwhelan/Fitviewer issues]
    W -->|Issue number or pending status| A
```

The car holds only a revocable reporting credential for this service. It has no GitHub access token, GitHub App private key, Cloudflare API token, or shared secret embedded in its package. The Worker can create issues only in the fixed configured repository; it accepts no destination repository or arbitrary outbound URL from the client.

## Phase 1 — Contract, privacy and connectivity proof

1. Define a versioned report schema, allowed fields and canonical issue template before implementing transport.
2. Assign a stable local event ID when logging. Preserve IDs across paging/restarts and migrate existing sanitized events without discarding history. A selected event/context is copied immediately, rather than looked up later by changing row index.
3. Allow the selected sanitized event plus up to five preceding events; report body at most 16 KiB. Include app version, actual helper version when verifiable (otherwise unknown), mode, error/reason/status enums, codec/dimensions, bounded byte/exit/signal fields, log time and elapsed time. Label head-unit time as potentially inaccurate; the server supplies its own receipt time.
4. Exclude raw exception text, VIN, vehicle/user identifiers, network names, IP/camera URLs, recording names/paths, footage, screenshots and credentials. Do not publish a stable installation ID in the GitHub issue. No free-text notes or attachments in the first version.
5. Preview the complete title/body that will be published and explain that this repository's issues are public. The approved snapshot must be the payload sent; no later background context is added silently.
6. Prove Node 8 HTTPS/TLS connectivity to a test Worker through the approved MGU networking path. Check certificate trust, deadlines, response bounds and disconnect behavior. Do not disable certificate validation or change routes/CarPlay/network settings. If a different approved transport is needed, audit it separately before implementing it.

Deliverables: schema/template fixtures, event-ID migration specification, endpoint/error contract, and a connectivity test using synthetic data. Acceptance: no sensitive fields survive client or server validation; reporting remains optional and playback works with no internet/service.

## Phase 2 — Cloudflare service and device enrollment

Create a small service under `services/issue-reporter/` with a lockfile, pinned compatibility date, Worker configuration, D1 migrations, tests, operator CLI and deployment instructions. Use native fetch/Web Crypto where practical; avoid a heavy SDK for the small GitHub API surface.

Proposed routes:

| Route | Purpose |
| --- | --- |
| `POST /v1/pairings` | Begin a bounded, short-lived pairing request; never grants reporting access by itself. |
| `POST /v1/pairings/status` | Poll using a private pairing proof, not just the short displayed code. |
| `POST /v1/reports` | Validate an authenticated, explicitly approved report and reserve its submission ID. |
| `GET /v1/reports/:id` | Return only the requesting installation's report state/issue number. |

Pairing flow: the car generates a high-entropy private proof and displays a short code/fingerprint. The owner checks that display and approves the matching request using an authenticated operator CLI on their computer. Pairings expire after approximately ten minutes and are single-use; public pairing requests, attempts and pending records have strict caps. A short code alone must not allow another client to obtain a reporting credential. Final credentials are revocable, expire, and are stored only in app-private data with restrictive permissions; D1 stores credential/proof hashes, not the reusable plaintext values. Pairing/revocation must not require credentials in the public source or shell arguments.

Use indexed D1 records for installations, pending pairings, reports and rate counters. Enforce quotas atomically so concurrent requests cannot bypass them. Initial proposed limits: five new issues per approved installation per day and twenty globally per day, configurable by the owner. Duplicate/status checks do not consume a second issue allowance. Unauthenticated requests must be cheap and bounded. HTTP rate checks and pairing caps mitigate abuse but cannot guarantee that malicious traffic will never exhaust the account's free request quota.

Acceptance: unauthorized/revoked/expired installations cannot submit; other installations' report states are inaccessible; schema/size/method restrictions and concurrency/rate limits pass. No catch-all proxy or arbitrary GitHub operation exists.

## Phase 3 — GitHub integration and duplicate prevention

Register a GitHub App and install it only on `jmwhelan/Fitviewer`, with repository Issues read/write permission and only GitHub's required metadata access. Keep the private key in Worker secrets. Pin a supported GitHub API version. Cache short-lived installation tokens only as needed on the server; never return them to the car or log them. No webhook is required merely to create issues.

Use a deterministic title/body from the validated report. An optional existing `bug` label can be applied; absence of a label must not lose the report. Do not request Contents/Actions/administrative permissions. The issue author will be the GitHub App bot.

Each submission has an immutable random report ID and payload hash. Enforce a unique installation/event mapping and report-ID reservation in D1 before calling GitHub. Reusing an ID with different data is a conflict, not a new report. A repeated successful submission returns the saved issue number.

Critical failure case: GitHub may create the issue before a network timeout or a failed D1 result write. A D1 unique key alone cannot guarantee exactly-once creation across two services. Persist an in-flight/uncertain state, include a non-secret random report marker in the issue body, and reconcile against recent issues created by the App. Do not blindly retry POST creation when the result is uncertain. If reconciliation is inconclusive, show Pending/Needs review and require operator resolution. A lease expiring must not automatically authorize another issue creation.

Acceptance: mocked GitHub tests cover success, authorization failure, validation failure, throttling/Retry-After, timeout before/after creation, lost persistence, parallel sends, restarts, duplicate clicks and failed reconciliation. No test posts a real issue at this phase.

## Phase 4 — Fit Viewer log UI and report client

Update `apps/fitviewer_dashcam/app.json` and `diagnostics.js` to make each visible error row selectable using native RHMI controls, retaining paging and filters. Add Report preview, Send, Save for later/Cancel, and Report status screens. Keep informational events visible when Show all events is selected, but offer incident creation only for error rows in the first version. Previously reported errors show their issue number instead of silently posting again.

Add separate Node 8-compatible modules such as `error-report.js` (pure allowlist/template), `report-client.js` (bounded HTTPS) and `report-queue.js` (private persistence). Do not mix the internet client with the editable camera HTTP client. The service endpoint is fixed/configured per build and HTTPS-only, with no cross-host redirects or authentication in URL parameters. Validate the response and construct/accept issue links only for the fixed repository.

Reuse visibility/focus and shutdown handling. Opening a preview never sends. Stop/navigation before Send cancels preparation. Leaving during an in-flight send cancels client I/O and preserves an uncertain status, because an already received request cannot be retracted. Avoid displaying an unverified success after a lost connection. No issue-reporting action may waive existing vehicle/display/network safety rules.

Acceptance: touch/rotary selection reports the correct stable snapshot even while new events arrive or the viewer pages; preview matches payload; duplicate clicks create one reservation; hidden screens cannot initiate a send; old log migration, logging disabled, log clearing, renderer/IPC loss and shutdown do not cause unexpected uploads or playback regressions. Helper version is reported as unknown unless verified, never inferred from app version.

## Phase 5 — Offline behavior and retention

An approved report can be saved locally when the car has no internet. Start with manual retry/status checks from Pending reports, not background auto-submission or startup uploads. Queue only after explicit user approval; opening a log or receiving an error never enqueues it. A status check cannot create an issue.

Proposed local bound: ten reports, 16 KiB each, expiring after seven days. Keep only sanitized snapshots, report IDs and state; provide Cancel pending report and clear status text for offline, authentication required, rate limited, pending reconciliation and failure. Clearing logs and cancelling pending reports are separate actions and must be clearly labeled; neither can remove an already published GitHub issue.

Store minimal server metadata for duplicate prevention and auditing. Proposed retention: pending sanitized bodies up to seven days; remove the body when the issue/result is recorded; retain minimal outcome metadata for thirty days, then purge. Keep revoked/expired credential handling effective independently of report cleanup. Use bounded indexed cleanup batches. Application/service logs must not record Authorization headers, pairing proofs, keys, raw request bodies, camera metadata or payload contents. Cloudflare/GitHub may still process normal provider request metadata under their own policies.

Acceptance: failed/ambiguous sends survive app/service restart safely; queue bounds/expiry and cancellation work; airplane/offline scenarios never change Wi-Fi automatically; no credential or forbidden field appears in local logs, backend logs, issue fixtures or source packages.

## Phase 6 — Free-tier validation and owner setup gate

Benchmark cold and warm requests, particularly private-key import, JWT signing, validation and token refresh, against Workers Free's 10 ms CPU budget. Measure actual deployment behavior; waiting on GitHub is not the same as CPU use. Use indexed D1 lookups and bounded payloads. Account quotas are shared with the owner's other Workers/D1 workloads. Handle quota exhaustion as unavailable/pending without switching plans or incurring a paid upgrade silently.

Owner-provided setup items when implementation is ready:

- Confirm the Cloudflare account and permission to deploy a Worker/D1 database on the free plan.
- Create/install the repository-restricted GitHub App and supply its identifiers/private key through secure configuration, not chat, source files or build artifacts.
- Choose the endpoint name and approve initial device enrollment.
- Review the public report fields, retention, quotas and the explicit confirmation flow.

Gate A: complete local/mocked tests and present the deployment/configuration for review before creating live resources. Gate B: after setup authorization, deploy a restricted test instance and prove authentication, CPU budget and limits using synthetic requests. Do not create real issues without the next gate.

## Phase 7 — End-to-end test, packaging and rollout

Gate C: obtain explicit owner approval to create one clearly marked synthetic test issue in `jmwhelan/Fitviewer`. Confirm title/body/privacy, issue author, response handling and duplicate retry behavior. Confirm the issue disposition with the owner; do not delete or close it automatically without approval.

Run the existing app/protocol/UI/logging/controller suites on host and pinned Node 8, plus new report schema/client/queue tests. Run Worker/D1 migration/integration/concurrency tests and failure injection with a fake GitHub API. Scan sources and packages for credentials. Validate offline Store builds, matching app/helper requirements, catalog hashes and installer manifests. Only rebuild/change native helpers if implementation genuinely needs a narrow additional interface.

Gate D: publish an experimental app update after tests and deployment verification. A separate explicitly owner-approved parked MGU install validates real TLS/uplink, pairing, row selection/preview, one confirmed report, offline save/status/retry, cancellation and normal camera/playback behavior. Never claim vehicle success from host tests.

Roll back by disabling report submissions server-side/revoking device access, then using the prior app package through the normal owner-operated Store flow. Reporting outage must leave camera playback and local diagnostics usable. Preserve uncertain submission records long enough to reconcile; do not erase them and accidentally enable duplicate creation.

Definition of done: an approved error produces one traceable issue or an honest pending/error result; repeated/ambiguous requests do not blindly create duplicates; credentials/privacy/quotas are enforced on both sides; real network/setup and vehicle acceptance are documented separately. No phone, cloud service or internet becomes necessary for ordinary camera viewing.

## Source references and assumptions

Reviewed the current `diagnostics.js` allowlist and five-row log viewer, app manifest, private logging/persistence, Node 8 compatibility and MGU Store build/deployment workflow. Existing row labels are not yet per-event report actions, and the current log schema needs stable event identity/report state. This plan assumes a public fixed destination repository and owner-approved service/device setup; actual account resources, GitHub App credentials and vehicle internet/TLS have not been tested for this feature.

Official requirements checked 2026-12-04:

- [GitHub issue creation and required Issues permission](https://docs.github.com/en/rest/issues/issues#create-an-issue).
- [GitHub App installation authentication and short-lived tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation).
- [Workers Free limits](https://developers.cloudflare.com/workers/platform/limits/): 100,000 requests/day and 10 ms CPU per request; treat successful free-tier operation as a measured acceptance condition.
- [D1 free pricing/quotas](https://developers.cloudflare.com/d1/platform/pricing/): five million rows read/day, 100,000 rows written/day and 5 GB account storage. Indexed access and bounded retention remain necessary.
- [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/): encrypted secret bindings for server credentials. No server credential belongs in the distributed app.
