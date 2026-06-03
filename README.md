<p align="center">
  <img src="docs/logo.png" alt="K-Patrol" width="140" />
</p>

<h1 align="center">K-Patrol — Mobile / Operator PWA</h1>

<p align="center">
  <em>Real-time control + monitoring dashboard for the K-Patrol indoor patrol robot.</em><br/>
  <em>Ứng dụng điều khiển và giám sát robot tuần tra K-Patrol theo thời gian thực.</em>
</p>

<p align="center">
  <a href="https://nextjs.org"><img alt="Next.js" src="https://img.shields.io/badge/Next.js-14.2-black?logo=next.js" /></a>
  <a href="https://www.typescriptlang.org"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-blue?logo=typescript" /></a>
  <a href="https://tailwindcss.com"><img alt="Tailwind" src="https://img.shields.io/badge/Tailwind-3.4-38bdf8?logo=tailwindcss" /></a>
  <a href="https://mqtt.org"><img alt="MQTT" src="https://img.shields.io/badge/MQTT-5-660066?logo=mqtt" /></a>
  <a href="#pwa--offline"><img alt="PWA" src="https://img.shields.io/badge/PWA-installable-5a0fc8" /></a>
  <a href="#license"><img alt="License" src="https://img.shields.io/badge/license-MIT-green" /></a>
  <a href="CHANGELOG.md"><img alt="Release" src="https://img.shields.io/badge/release-v1.0.0-blue" /></a>
  <a href="https://github.com/KPatrol/KPatrol_MobileApp"><img alt="Repo" src="https://img.shields.io/badge/repo-KPatrol_MobileApp-181717?logo=github" /></a>
</p>

<p align="center">
  <a href="#overview--tổng-quan">Overview</a> ·
  <a href="#features">Features</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#tech-stack">Tech Stack</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#deployment">Deployment</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="#license">License</a>
</p>

---

## Overview / Tổng quan

The mobile-app is the operator console for K-Patrol — a Next.js 14 PWA that pairs with the backend over Socket.io and the robot directly over MQTT-WSS. It is the daily-driver UI for:

- Live joystick + D-Pad teleoperation
- Multi-camera streaming with PIP cockpit (draggable + resizable)
- IMU / motor / battery telemetry + 6× ToF lane visualisation
- Hybrid GPS map (NEO-6M outdoor + ip-api.com indoor) with patrol route drawing
- Patrol mission scheduling and replay
- Detection alert triage with real photo snapshots
- Operator-configurable alarm rule builder (9 event types × per-rule channels)
- Per-robot settings, peripheral controls, and quick actions

Designed for both desktop (full layout) and tablet/phone (PWA install).

> 🎓 **Academic context:** Operator console of the graduation thesis *"Phát triển hệ sinh thái tuần tra và giám sát thông minh tích hợp AIoT — K-Patrol"* by Vũ Đăng Khoa, Phenikaa University.

---

## Features

### Dashboard (`/`)
- 📡 Real-time robot status (battery, speed, mode, fault flags) with `ONLINE`/`OFFLINE`
  set in uppercase + tracking-wider for cross-room legibility
- 🛰️ Hybrid GPS map (NEO-6M hardware + ip-api.com indoor fallback) with reverse
  geocoding and `source` field auto-switching
- 📈 Telemetry charts: motor encoders, IMU (BNO08x), temperature, current draw
- 🚦 Quick action toggles (auto-patrol, eco, night, lights, lock, record, silent)
- 🛡️ Safety/IMU display panel
- 🔌 Peripheral rail: relay 5V, buzzer, lamp, OLED eye state controls (via D1 R32)
- 🗺️ Patrol panel with waypoint drawing

### Views
- **Control** — Joystick + D-Pad, speed slider, emergency stop, **PIP cockpit**
  (draggable + resizable camera preview, persisted in `localStorage`)
- **Camera** — Multi-source video, gradient backdrops behind pills, snapshot, recording
- **Patrol** — Plan / start / replay autonomous patrols, route view
- **Alerts** — Detection alert cards with real photo thumbnail + modal, **dismiss
  per-card**, falls back to branded `sample_person.jpg`/`sample_fire.jpg`
- **Alarm rules** — 9-event rule builder (person / fire / battery_low / battery_critical
  / tipover / schedule / system_error / any_safety / manual_test) with
  continuous-duration debounce, time-of-day window, light/buzzer pattern dropdowns,
  and per-rule notification channels (owner / admins / email CSV / Zalo IDs)
- **History** — Time-filtered logs of sessions, alerts, telemetry
- **Settings** — Robot, network, MQTT, operator preferences

### Auth & multi-robot
- 🔐 Login / register / forgot-password flows with rate-limited backend
- 🤖 Robot picker — `/robots/*` routes for per-robot drill-down
- 🪪 JWT-based session via `useAuth` + Socket.io scoped rooms
  (`dashboard:<userId>` + `robot:<robotId>`)
- 🎫 Short-lived stream token (`useStreamToken`) for MJPEG `<img>` src so the
  long-lived access token never leaks to GET URLs

### PWA / offline
- 📲 Add-to-home-screen with platform-specific manifest
- 🛠️ Service worker registration with workbox-style runtime caching
- 🌐 Network-aware fallbacks (skeleton states + Sonner toaster offline indicator)
- 🛟 RootErrorBoundary catches render crashes in nested providers without
  unmounting the whole shell

### Legal / store
- `/privacy` + `/terms` pages required for PWA store listing + email footer compliance

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│  Mobile-app (Next.js 14 PWA)                                     │
│                                                                  │
│  ┌─────────────────────┐    ┌──────────────────────────────┐     │
│  │ Socket.io (backend) │    │ MQTT-WSS (EMQX broker)       │     │
│  │  • dashboard:<uid>  │    │  • robot/+/telemetry         │     │
│  │  • robot:<rid>      │    │  • robot/+/safety/+          │     │
│  │  • alarm_triggered  │    │  • robot/+/detection         │     │
│  └─────────┬───────────┘    └─────────────┬────────────────┘     │
│            │                              │                      │
│  ┌─────────▼──────────────────────────────▼───────────┐          │
│  │  Providers                                          │          │
│  │  • RobotProvider · MQTTProvider · AlarmProvider     │          │
│  │  • AuthProvider · ServiceWorkerRegister             │          │
│  └─────────┬───────────────────────────────────────────┘          │
│            │ Zustand stores                                       │
│  ┌─────────▼──────────────────────────────────────────┐           │
│  │  Views — Control · Camera · Patrol · Alerts ·       │           │
│  │  AlarmRules · History · Settings · Dashboard        │           │
│  └─────────────────────────────────────────────────────┘           │
└──────────────────────────────────────────────────────────────────┘
```

---

## Tech Stack

| Layer | Library / Tool |
|-------|---------------|
| Framework | Next.js 14.2 (App Router) |
| Language | TypeScript 5 |
| Styling | Tailwind CSS 3.4 + `class-variance-authority` |
| UI primitives | Radix UI (Dialog, Dropdown, Tabs, Tooltip, Slider, Switch, Progress) |
| State | Zustand 4 (`robotStore`, `patrolRouteStore`, alarm store) |
| Realtime | Socket.io client 4.7, MQTT.js 5 (WSS) |
| Charts | Recharts 2.12 |
| Maps | MapLibre GL 5, Leaflet 1.9, react-leaflet, react-map-gl |
| Animation | Framer Motion 11 |
| Icons | Lucide React |
| Notifications | Sonner toaster |
| Testing | Vitest 1.4, Testing Library, jsdom |

---

## Project Structure

```
mobile-app/
├── public/
│   ├── alerts/                         # sample_person.jpg, sample_fire.jpg (alert fallback)
│   ├── icons/ · manifest.webmanifest  # PWA assets
├── src/
│   ├── app/
│   │   ├── layout.tsx                 # Root shell + providers + RootErrorBoundary
│   │   ├── page.tsx · robots/         # Dashboard + per-robot drill-down
│   │   ├── login/ · register/ · forgot-password/
│   │   ├── privacy/ · terms/          # Legal pages (PWA + email compliance)
│   ├── components/
│   │   ├── dashboard/                 # GPSMapCard/Inner, PatrolPanel, QuickActions,
│   │   │                              # SafetyIMUDisplay, PeripheralRail
│   │   ├── peripherals/               # PeripheralPanel (relay/buzzer/lamp/eyes)
│   │   ├── views/                     # Control (PIP cockpit), Camera, Alerts (real photos
│   │   │                              # + dismiss), AlarmRulesView (9-event builder)
│   │   ├── map/                       # PhenikaaMapInner (hybrid GPS + accuracy clamp)
│   │   ├── layout/                    # Header, Sidebar, GlobalAutoCancelFAB
│   │   ├── ui/                        # Badge, MQTTStatus, primitives
│   │   ├── RootErrorBoundary.tsx
│   │   └── ServiceWorkerRegister.tsx
│   ├── hooks/
│   │   ├── useAuth.ts · useSocket.ts
│   │   ├── useAlarmSocket.ts          # Subscribes to alarm_triggered events
│   │   └── useStreamToken.ts          # Short-lived JWT for MJPEG <img>
│   ├── lib/
│   │   ├── api.ts                     # AlarmRule + AlarmRuleInput types (notify*)
│   │   ├── mqtt-config.ts · stream-config.ts · quick-actions.ts · i18n.ts
│   ├── providers/
│   │   ├── AlarmProvider.tsx          # Global alarm toast + persist
│   │   ├── MQTTProvider.tsx           # Includes dismissDetectionAlert(ts, kind)
│   │   ├── RobotProvider.tsx
│   ├── store/
│       ├── robotStore.ts
│       └── patrolRouteStore.ts
├── next.config.js · tailwind.config.ts · vitest.config.ts
└── package.json
```

---

## Quick Start

```bash
pnpm install

cp .env.example .env.local
#   NEXT_PUBLIC_API_URL=http://localhost:4000
#   NEXT_PUBLIC_WS_URL=ws://localhost:4000
#   NEXT_PUBLIC_MQTT_BROKER=wss://localhost:8084/mqtt
#   NEXT_PUBLIC_MQTT_USERNAME=<MQTT_USERNAME>
#   NEXT_PUBLIC_MQTT_PASSWORD=...
#   NEXT_PUBLIC_SUPPORT_EMAIL=khoa.vu@alphaasimov.com

# Develop on http://localhost:3000
pnpm dev

# Production
pnpm build && pnpm start
```

### Environment variables

| Key | Required | Description |
|-----|----------|-------------|
| `NEXT_PUBLIC_API_URL` | yes | Backend REST base URL |
| `NEXT_PUBLIC_WS_URL` | yes | Backend Socket.io URL |
| `NEXT_PUBLIC_MQTT_BROKER` | yes | EMQX MQTT broker (WSS) |
| `NEXT_PUBLIC_MQTT_USERNAME` / `PASSWORD` | yes | Broker auth |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | optional | Contact mailto link |

---

## Testing

```bash
pnpm test         # vitest run (one-shot)
pnpm test:watch   # vitest watch mode
```

Tests live next to the code they cover (`*.test.ts(x)`) and run in `jsdom` with `@testing-library/react`.

---

## Deployment

### Docker

```bash
docker build -f Dockerfile.docker -t kpatrol-mobile .
docker run -p 3000:3000 --env-file .env.local kpatrol-mobile
```

### Compose (recommended)

The repository root [docker-compose.yml](../docker-compose.yml) wires this app together with the backend, Postgres, Redis, EMQX, and web-commerce. From the repo root:

```bash
make up           # Start the full stack
make logs         # Tail logs
```

Local Mac endpoint: `http://localhost:8001` (production stack) or `http://localhost:3000` (dev).

### Vercel / Netlify / Cloudflare Pages

Standard Next.js build. Set the env vars above in the platform dashboard. For PWA installability the site must be served over HTTPS with the manifest reachable at `/manifest.webmanifest`.

---

## Scripts

| Script | Action |
|--------|--------|
| `pnpm dev` | Dev server on port 3000 |
| `pnpm build` | Production build |
| `pnpm start` | Run production server |
| `pnpm lint` | ESLint via `next lint` |
| `pnpm test` | Vitest run |
| `pnpm clean` | Remove `.next`, `node_modules` |

---

## Roadmap

### v1.1 (next minor)
- [ ] WebRTC video player (replace MJPEG `<img>` for lower latency)
- [ ] Patrol analytics tab (heatmaps, coverage %, dwell breakdown)
- [ ] Voice intercom (push-to-talk button on Control view)
- [ ] Multi-robot side-by-side dashboard (currently one-at-a-time)
- [ ] Theme switcher (currently dark cyan only) + high-contrast accessibility mode

### v1.2
- [ ] Native mobile push notifications (FCM + APNs via web-push fallback)
- [ ] Offline patrol route editor (IndexedDB queue + sync on reconnect)
- [ ] Localised i18n strings for English (currently Vietnamese-first)
- [ ] Operator role hierarchy UI (super-admin / admin / operator / viewer)
- [ ] In-app changelog viewer (pulls from this CHANGELOG.md)

### Long term
- [ ] React Native shell for App Store / Play Store distribution
- [ ] Watch face for Apple Watch + Wear OS (one-tap emergency stop)
- [ ] Voice commands (Web Speech API + local intent matching)
- [ ] AR overlay on camera view (label detected objects in 3D)

---

## Related repositories

| Component | Repo |
|-----------|------|
| Backend API + WebSocket | [KPatrol_Backend](https://github.com/KPatrol/KPatrol_Backend) |
| Robot firmware + Pi controller | [Robot_WS](https://github.com/KPatrol/Robot_WS) |
| Marketing site | [KPatrol_WebCommerce](https://github.com/KPatrol/KPatrol_WebCommerce) |

---

## Author

**Vũ Đăng Khoa** · MSSV 22010357 · K16, Lớp CNTT4
Khoa Hệ thống Thông tin · Trường Công nghệ Thông tin · Phenikaa University
✉️ khoa.vu@alphaasimov.com

---

## License

MIT License — © K-Patrol / Vu Dang Khoa, 2026.
