# Changelog — K-Patrol Mobile App

All notable changes to this repository are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project follows
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Planned
- WebRTC video player (replace MJPEG `<img>` for lower latency)
- Patrol analytics tab (heatmaps, coverage %, dwell breakdown)
- Voice intercom (push-to-talk button)
- Multi-robot side-by-side dashboard
- Native mobile push (FCM + APNs)

## [1.0.0] — 2026-05-25

Graduation-thesis release: the operator console for the K-Patrol V10 prototype demo.

### Added

#### Alarm rule UI
- `AlarmRulesView`: 9-event rule builder (`person` / `fire` / `battery_low` /
  `battery_critical` / `tipover` / `schedule` / `system_error` / `any_safety` /
  `manual_test`) with continuous-duration debounce, time-of-day window picker,
  light + buzzer pattern dropdowns, and per-rule notification channels
  (owner / admins / email CSV / Zalo IDs).
- `AlarmProvider` + `useAlarmSocket`: subscribes to backend Socket.io
  `alarm_triggered` events, surfaces a global toast, persists in store.
- `MQTTProvider.dismissDetectionAlert(ts, kind)`: lets users clear individual
  fire/person cards from `AlertView` without dropping the underlying telemetry.

#### Alert view polish
- Replaced SVG placeholders with `sample_person.jpg` / `sample_fire.jpg`
  thumbnails + modal preview + empty state.
- Per-card dismiss button calling `dismissDetectionAlert`.

#### Control view — PIP cockpit
- Camera preview is now a draggable + resizable picture-in-picture
  (header is the drag handle, corner grip is the resize handle).
- `z-[9500]` so PIP floats over the joystick layer.
- Layout persisted in `localStorage` key `kpatrol.cockpit.pip.layout.v1`.
- Default position `top-24 left-3`.

#### Camera view
- Removed the four corner reticles (they overlapped pills/buttons).
- Top/bottom `h-16` gradient backdrops behind the action pills.

#### Dashboard
- `PeripheralRail` + `PeripheralPanel`: live state + manual control for relay /
  buzzer / lamp / OLED eyes (subscribes to MQTT `/periph/state`, publishes to
  `/periph/cmd`).
- Hybrid GPS in `PhenikaaMapInner` + `GPSMapInner`: NEO-6M hardware (outdoor)
  + ip-api.com network (indoor) with `source` field auto-switching.
- Popup label: `KPatrol · Vị trí thực` (no "Demo").
- `effectiveAccuracy()` clamp: 100 m manual / 80-200 m wifi-ip.
- `ONLINE`/`OFFLINE` in robots page is uppercase + `font-bold tracking-wider`
  for cross-room legibility.

#### Layout + safety
- `RootErrorBoundary`: catches render crashes in nested providers without
  unmounting the whole shell.
- `GlobalAutoCancelFAB`: header drag-cancel for jam recovery — calls
  `emergencyStop` + clears pending intent on long-press.
- `/privacy` + `/terms` pages: required for PWA store listing + email footer
  compliance.

#### Auth + streaming
- `useStreamToken`: short-lived JWT for MJPEG / Socket.io streams so the
  long-lived access token never reaches `<img>` src attributes (GET URLs leak
  into browser history + server logs).
- `useAuth`: surface refresh failures to `RootErrorBoundary`.

#### Misc polish
- `Badge` scaled one notch for legibility from across the room.
- `MQTTStatus` extra micro-states for `reconnecting` and `subscribed`.
- `stream-config` + `mqtt-config`: env-driven base URLs.
- `RobotProvider` / `robotStore`: `ONLINE`-state flip pushed via the backend
  socket bridge (paired with backend `e2768d5`).

### Changed

- `.env.example`: documented MQTT broker + support email + PWA naming envs.
- Vietnamese i18n strings refreshed; English bundle intentionally trailing.

### Security

- All credentials (`.env.local`) gitignored; only `.env.example` template tracked.
- `useStreamToken` prevents long-lived JWT exposure in browser history /
  server access logs.

---

[Unreleased]: https://github.com/KPatrol/KPatrol_MobileApp/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/KPatrol/KPatrol_MobileApp/releases/tag/v1.0.0
