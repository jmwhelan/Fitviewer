# Anonymous reporting setup (0.4.22)

Updated 2026-12-11 at the owner's explicit request: reporting needs no enrollment, pairing, account or sign-in. GitHub App credentials remain server-side. No credentials are embedded in the app or sent by the new client.

Open an error in Settings → Logs, optionally browse the public preview, then explicitly approve sending or save it for later. Internet is required only for reporting requests. Nothing uploads automatically. If an outcome is uncertain, check the existing saved report's status; its stable ID prevents duplicate GitHub POSTs. Upgrading preserves report IDs/payloads/outcomes while removing obsolete local enrollment credentials.

The strict 16 KiB sanitized contract excludes free text, clips, paths, camera/network addresses, VIN and credentials. Requests retain deadlines, verified TLS and per-request MGU uplink DNS. Reporting never changes Wi-Fi or routing. Shared limits are twenty new reports per rolling 24 hours, forty recognized requests/minute and 1,000 retained report records. No trusted per-device limit is claimed for anonymous traffic. Status exposes only report ID/state/public issue number. Bodies expire after seven days or immediately after successful posting; duplicate/outcome tombstones remain.

Deploy database migration 0003 before the Worker, then publish the app. Migration retains legacy rows and old clients remain compatible. Legacy enrollment/operator tools are optional compatibility tooling, not user setup. Host tests use mocked GitHub. Production validation sends only invalid `{}` and cannot create an issue. A new synthetic public issue still requires explicit owner authorization.

The previous [live acceptance results](acceptance-2026-12-04.md) measured cold GitHub authentication at up to 14 ms against the nominal free-tier 10 ms allowance. That limitation remains; no paid upgrade occurred. On-car anonymous submission and playback acceptance are separate manual gates; no vehicle install is performed by this work.

From 0.4.25, Send and Save are available on the first preview page at the owner’s request. Page navigation remains available, but viewing every page is optional. The public-issue notice, frozen sanitized payload and explicit Send remain; opening an error never sends it.
