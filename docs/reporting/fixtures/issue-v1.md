# [Fit Viewer 0.4.11] unsupported [recording]

## Fit Viewer error report

Reporting app: 0.4.11
Original event app: 0.4.10
Verified helper version: unknown

Head-unit timestamps may be inaccurate; context is in recorded append order.

### Selected error
```json
{
  "time": "2026-12-04T12:00:03.000Z",
  "elapsedMs": 3000,
  "code": "unsupported",
  "level": "error",
  "appVersion": "0.4.10",
  "mode": "recording",
  "stage": "prepare",
  "detail": "unsupported_video",
  "codec": "h264",
  "width": 2560,
  "height": 1440
}
```

### Preceding context (up to five events)
```json
[
  {
    "time": "2026-12-04T12:00:01.000Z",
    "elapsedMs": 1000,
    "code": "playback_start",
    "level": "info",
    "appVersion": "0.4.10",
    "mode": "recording"
  },
  {
    "time": "2026-12-04T12:00:02.000Z",
    "elapsedMs": 2000,
    "code": "helper_connected",
    "level": "info",
    "appVersion": "0.4.10",
    "mode": "recording"
  }
]
```

<!-- fitviewer-report:v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa -->
