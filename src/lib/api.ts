/**
 * K-Patrol Backend API Client
 * 
 * Base URL:
 *  - Docker/Production: port 4001 (mapped from container port 4000)
 *  - Local dev: port 3002 (from backend/src/main.ts)
 * 
 * Robot Events endpoints are PUBLIC — use robot serial number as identifier.
 * Other endpoints (robots, notifications) require JWT auth.
 */

// ── Config ──────────────────────────────────────────────────────────────────

// Same-origin in production: nginx proxies /api/* → backend (see nginx/nginx.conf
// :8001 server). This avoids cross-origin CORS preflight + cookie complexity on
// monitor.khoavd.online. Local dev still hits backend directly on :4001.
function resolveApiBase(): string {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  if (typeof window === 'undefined') return 'http://localhost:4001';
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') {
    return `${window.location.protocol}//${host}:4001`;
  }
  return ''; // same-origin
}

// Exported so the Socket.IO client (useBackendDashboardSocket) can reuse the
// same resolution: '' (same-origin) in prod, http://localhost:4001 in dev.
export const API_BASE = resolveApiBase();

export const API_URL = `${API_BASE}/api`;

// Default robot serial number — overridable at runtime via setActiveRobotSerial()
export const ROBOT_SERIAL = process.env.NEXT_PUBLIC_ROBOT_SERIAL ?? 'KPATROL-001';

let _activeRobotSerial: string = ROBOT_SERIAL;

/** Call this when the user selects a different robot. */
export function setActiveRobotSerial(serial: string) {
  _activeRobotSerial = serial;
}

function getSerial() {
  return _activeRobotSerial;
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface RobotEvent {
  id: string;
  robotId: string;
  eventType: 'movement' | 'alert' | 'system' | 'patrol' | 'connection' | 'error' | 'safety' | 'navigation';
  title: string;
  description: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  data?: Record<string, any>;
  createdAt: string;
}

export interface RobotEventPage {
  items: RobotEvent[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface RobotEventStats {
  total: number;
  movements: number;
  alerts: number;
  patrols: number;
  errors: number;
  connections: number;
}

export interface RobotConfig {
  id: string;
  name: string;
  serialNumber: string;
  safetyEnabled: boolean;
  dangerDistance: number;
  cautionDistance: number;
  slowDistance: number;
  defaultSpeed: number;
  status: string;
  batteryLevel: number | null;
  lastSeen: string | null;
}

// ── Fetch helper ─────────────────────────────────────────────────────────────

export class ApiError extends Error {
  constructor(public status: number, message: string, public detail?: any) {
    super(message);
  }
}

async function apiFetch<T>(
  path: string,
  options?: RequestInit,
): Promise<T | null> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });

    if (!res.ok) {
      console.warn(`[API] ${res.status} ${path}`);
      // Surface auth failures so AuthProvider can refresh or force logout
      // instead of silently degrading to an empty list (which made the
      // "robot không hiện sau khi đăng nhập" bug invisible).
      if ((res.status === 401 || res.status === 403) && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('kpatrol:unauthorized', { detail: { path, status: res.status } }),
        );
      }
      return null;
    }

    return (await res.json()) as T;
  } catch (err) {
    console.warn('[API] Backend unavailable:', (err as Error).message);
    return null;
  }
}

async function apiFetchStrict<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (!res.ok) {
    let body: any = null;
    try { body = await res.json(); } catch {}
    const msg = body?.message || body?.error || `Lỗi ${res.status}`;
    throw new ApiError(res.status, Array.isArray(msg) ? msg.join(', ') : String(msg), body);
  }

  return (await res.json()) as T;
}

// ── Robot Events API (Requires JWT — locked down 2026-05-15) ───────────────

// Client-side dedup + throttle for `log()`.
// Why: MQTTProvider calls log() on every chatty Pi message (HEARTBEAT, LOG,
// SAFETY, ...). Without throttling, nginx's api zone (30r/s, burst 20) saturates
// and every subsequent POST 429s — visible as a wall of red in DevTools.
const _logDedupCache = new Map<string, number>(); // key -> last-sent ms
const _LOG_DEDUP_WINDOW_MS = 5000;          // drop identical events <5s apart
const _LOG_RATE_WINDOW_MS = 1000;
const _LOG_RATE_MAX = 5;                    // ≤5 posts/sec from this tab
let _logRateBucket: number[] = [];

function _logShouldDrop(key: string): boolean {
  const now = Date.now();
  const last = _logDedupCache.get(key);
  if (last !== undefined && now - last < _LOG_DEDUP_WINDOW_MS) return true;
  _logRateBucket = _logRateBucket.filter(t => now - t < _LOG_RATE_WINDOW_MS);
  if (_logRateBucket.length >= _LOG_RATE_MAX) return true;
  _logDedupCache.set(key, now);
  _logRateBucket.push(now);
  // GC: prune old dedup entries occasionally
  if (_logDedupCache.size > 200) {
    _logDedupCache.forEach((t, k) => {
      if (now - t > _LOG_DEDUP_WINDOW_MS * 2) _logDedupCache.delete(k);
    });
  }
  return false;
}

export const robotEventsApi = {
  /**
   * Log a new robot event to backend (fire-and-forget).
   * Throttled + deduped client-side to protect the api rate-limit zone.
   */
  async log(event: {
    eventType: RobotEvent['eventType'];
    title: string;
    description: string;
    severity?: RobotEvent['severity'];
    data?: Record<string, any>;
  }): Promise<RobotEvent | null> {
    const key = `${event.eventType}|${event.title}|${event.description}`;
    if (_logShouldDrop(key)) return null;
    return apiFetch<RobotEvent>('/robot-events', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        robotSerial: getSerial(),
        ...event,
      }),
    });
  },

  /**
   * Fetch paginated event history
   */
  async getHistory(opts: {
    eventType?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<RobotEvent[]> {
    const { eventType, limit = 50, offset = 0 } = opts;
    const page = Math.floor(offset / limit) + 1;
    const params = new URLSearchParams({
      robotSerial: getSerial(),
      page: String(page),
      limit: String(limit),
    });
    if (eventType && eventType !== 'all') {
      params.set('eventType', eventType);
    }
    const result = await apiFetch<RobotEventPage>(`/robot-events?${params}`, {
      headers: authHeaders(),
    });
    return result?.items ?? [];
  },

  /**
   * Get event statistics
   */
  async getStats(): Promise<RobotEventStats | null> {
    return apiFetch<RobotEventStats>(
      `/robot-events/stats?robotSerial=${getSerial()}`,
      { headers: authHeaders() },
    );
  },

  /**
   * Clear all events
   */
  async clearAll(): Promise<boolean> {
    const result = await apiFetch<{ count: number }>(
      `/robot-events?robotSerial=${getSerial()}`,
      { method: 'DELETE', headers: authHeaders() },
    );
    return result !== null;
  },

  /**
   * Delete a single event
   */
  async deleteOne(id: string): Promise<boolean> {
    const result = await apiFetch<{ count: number }>(
      `/robot-events/${id}?robotSerial=${getSerial()}`,
      { method: 'DELETE', headers: authHeaders() },
    );
    return result !== null;
  },
};

// ── Notifications API (Requires JWT) ─────────────────────────────────────────

let _authToken: string | null = null;

export function setAuthToken(token: string | null) {
  _authToken = token;
}

function authHeaders(): Record<string, string> {
  return _authToken ? { Authorization: `Bearer ${_authToken}` } : {};
}

export const notificationsApi = {
  async getAll(page = 1, limit = 20) {
    return apiFetch<any>(`/notifications?page=${page}&limit=${limit}`, {
      headers: authHeaders(),
    });
  },

  async getUnread() {
    return apiFetch<any[]>('/notifications/unread', {
      headers: authHeaders(),
    });
  },

  async markRead(id: string) {
    return apiFetch<any>(`/notifications/${id}/read`, {
      method: 'POST',
      headers: authHeaders(),
    });
  },

  async markAllRead() {
    return apiFetch<any>('/notifications/read-all', {
      method: 'POST',
      headers: authHeaders(),
    });
  },

  async deleteAll() {
    return apiFetch<any>('/notifications', {
      method: 'DELETE',
      headers: authHeaders(),
    });
  },
};

// ── Robots API (Requires JWT) ─────────────────────────────────────────────────

export interface Robot {
  id: string;
  name: string;
  serialNumber: string;
  description?: string;
  status: string;
  batteryLevel: number | null;
  lastSeen: string | null;
  safetyEnabled: boolean;
  dangerDistance: number;
  defaultSpeed: number;
  userId: string;
  createdAt: string;
}

export const robotsApi = {
  async getAll(): Promise<Robot[]> {
    return (await apiFetch<Robot[]>('/robots', { headers: authHeaders() })) ?? [];
  },

  async getOne(id: string): Promise<Robot | null> {
    return apiFetch<Robot>(`/robots/${id}`, { headers: authHeaders() });
  },

  async create(data: { name: string; serialNumber: string; description?: string }): Promise<Robot> {
    return apiFetchStrict<Robot>('/robots', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(data),
    });
  },

  async update(id: string, data: Partial<Robot>): Promise<Robot | null> {
    return apiFetch<Robot>(`/robots/${id}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify(data),
    });
  },

  async remove(id: string): Promise<boolean> {
    return (await apiFetch<any>(`/robots/${id}`, { method: 'DELETE', headers: authHeaders() })) !== null;
  },

  // Short-lived HMAC-signed JWT (scope=mjpeg, TTL ~60s) for MJPEG stream/snapshot
  // URLs. Returned token must be appended as `?token=<jwt>` to STREAM_CONFIG URLs.
  async getStreamToken(id: string): Promise<StreamTokenResponse | null> {
    return apiFetch<StreamTokenResponse>(`/robots/${id}/stream-token`, {
      headers: authHeaders(),
    });
  },

  // V5.7: route a Web → Pi MQTT publish through the backend instead of
  // direct MQTT-WSS from the browser. Why: the browser's MQTT connection
  // also receives ~40 msg/s of QoS-1 telemetry (IMU, ODOM, …) and the
  // PUBACK queue head-of-line blocks outbound publishes for 500 ms-1 s.
  // The backend holds its own TCP connection to the broker, doesn't carry
  // telemetry traffic, and is on the local Docker network → publishes hit
  // the broker in single-digit ms.
  //
  // Allowed suffixes (server-side whitelist):
  //   command, motor, speed, emergency, light, main_light,
  //   safety_config, nav_command, gps_route, buzzer, light_pattern,
  //   odom_reset
  async forwardCommand(
    id: string,
    suffix: string,
    payload: unknown,
    qos: 0 | 1 | 2 = 0,
  ): Promise<{ ok: boolean; suffix: string } | null> {
    // encodeURIComponent so suffix containing '/' (e.g. "alarm/rules" if we
    // ever expand) survives the route — Nest's wildcard param handles it.
    return apiFetch<{ ok: boolean; suffix: string }>(
      `/robots/${id}/forward/${suffix}`,
      {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ payload, qos }),
      },
    );
  },

  // V5.6: send a command to the D1 R32 peripheral hub (warning light/horn,
  // OLED status text, polarity flip, time sync). Backend forwards onto MQTT
  // — the observable effect arrives back via the `robot:peripherals`
  // Socket.IO event listened to by AlarmProvider.
  async peripheralCommand(
    id: string,
    body:
      | { action: 'relay'; state: 'on' | 'off' | 'toggle' | 'test' }
      | { action: 'polarity'; active_low: boolean }
      | { action: 'oled'; text: string }
      | { action: 'time_sync' }
      | { action: 'request_status' }
      | { action: 'keepalive' },
  ): Promise<{ ok: boolean; action: string } | null> {
    return apiFetch<{ ok: boolean; action: string }>(
      `/robots/${id}/peripherals/command`,
      {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(body),
      },
    );
  },

  // V5.15c15 (2026-05-27): persist + push the daily auto-on schedule for
  // the main 12 V lamp. Backend writes the three columns and publishes a
  // retained MQTT payload so the Pi picks it up immediately and survives
  // reboots.
  async updateLightSchedule(
    id: string,
    body: { enabled: boolean; start?: string | null; end?: string | null },
  ): Promise<{ ok: boolean; enabled: boolean; start: string | null; end: string | null } | null> {
    return apiFetch<{ ok: boolean; enabled: boolean; start: string | null; end: string | null }>(
      `/robots/${id}/light-schedule`,
      {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(body),
      },
    );
  },

  async getConfig(id: string): Promise<{
    mainLightScheduleEnabled?: boolean;
    mainLightScheduleStart?: string | null;
    mainLightScheduleEnd?: string | null;
  } | null> {
    return apiFetch(`/robots/${id}/config`, { headers: authHeaders() });
  },
};

export interface StreamTokenResponse {
  token: string;
  expiresIn: number;
}

// ── Detection Alerts API (Requires JWT) ──────────────────────────────────────
// Backend persists every detection alert ingested from MQTT into the `Alert`
// table; this client surface lets the UI backfill history when MQTT only
// delivers live events.

export type PrismaAlertType =
  | 'PERSON_DETECTED'
  | 'FIRE_DETECTED'
  | 'MOTION_DETECTED'
  | 'LOW_BATTERY'
  | 'CONNECTION_LOST'
  | 'OBSTACLE_DETECTED'
  | 'SYSTEM_ERROR'
  | 'SAFETY_DANGER'
  | 'SAFETY_CAUTION'
  | 'IMU_ERROR';

export interface PrismaAlert {
  id: string;
  robotId: string;
  type: PrismaAlertType;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  confidence: number | null;
  bboxX: number | null;
  bboxY: number | null;
  bboxW: number | null;
  bboxH: number | null;
  frameWidth: number | null;
  frameHeight: number | null;
  snapshotB64: string | null;
  externalId: number | null;
  data: Record<string, any> | null;
  createdAt: string;
}

export const robotAlertsApi = {
  /** Fetch unacknowledged alerts for a robot (newest first). */
  async list(robotId: string): Promise<PrismaAlert[]> {
    return (
      (await apiFetch<PrismaAlert[]>(`/robots/${robotId}/alerts`, {
        headers: authHeaders(),
      })) ?? []
    );
  },

  async acknowledge(alertId: string): Promise<boolean> {
    return (
      (await apiFetch<any>(`/robots/alerts/${alertId}/acknowledge`, {
        method: 'PUT',
        headers: authHeaders(),
      })) !== null
    );
  },
};

// ── Alarm Rules API (Requires JWT) ───────────────────────────────────────────
// Operator-configured event→light/buzzer rules. The backend republishes the
// rule set to `kpatrol/{serial}/alarm/rules` (retained) on every CRUD, and the
// Pi-side AlarmController fires the configured pattern once the bound event
// has been observed continuously for `continuousDurationS` seconds inside any
// of the rule's time windows.

export type AlarmEventType =
  | 'person'
  | 'fire'
  | 'battery_low'
  | 'battery_critical'
  | 'tipover'
  | 'schedule'
  | 'system_error'
  | 'any_safety';

export type AlarmLightPattern =
  | 'OFF'
  | 'WARN_BLINK'
  | 'WARN_STROBE'
  | 'BOTH_BLINK'
  | 'SOS';

export type AlarmBuzzerPattern = 'OFF' | 'ON' | 'BEEP' | 'ALARM' | 'SOS';

export interface AlarmTimeWindow {
  start: string; // 'HH:MM'
  end: string;   // 'HH:MM'
  weekdays: number[]; // [] = every day, 0=Sun..6=Sat
}

export interface AlarmRule {
  id: string;
  robotId: string;
  name: string;
  eventType: AlarmEventType;
  enabled: boolean;
  continuousDurationS: number;
  cooldownS: number;
  lightPattern: AlarmLightPattern;
  buzzerPattern: AlarmBuzzerPattern;
  windows: AlarmTimeWindow[];
  // V5.15c9: notification dispatch toggles. Optional on read so older
  // backends (pre-migration) returning the row without these columns
  // still type-check on the PWA side.
  notifyOwner?: boolean;
  notifyAdmins?: boolean;
  notifyEmail?: string | null;
  notifyZaloIds?: string[] | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlarmRuleInput {
  name: string;
  eventType: AlarmEventType;
  enabled?: boolean;
  continuousDurationS?: number;
  cooldownS?: number;
  lightPattern?: AlarmLightPattern;
  buzzerPattern?: AlarmBuzzerPattern;
  windows?: AlarmTimeWindow[];
  // V5.15c9: notification dispatch toggles, all optional.
  notifyOwner?: boolean;
  notifyAdmins?: boolean;
  notifyEmail?: string;
  notifyZaloIds?: string[];
}

export interface AlarmTrigger {
  id: string;
  robotId: string;
  ruleId: string | null;
  ruleName: string | null;
  eventType: string;
  lightPattern: string;
  buzzerPattern: string;
  firedAt: string;
  data: Record<string, any> | null;
}

export interface AlarmVocabulary {
  eventTypes: readonly AlarmEventType[];
  lightPatterns: readonly AlarmLightPattern[];
  buzzerPatterns: readonly AlarmBuzzerPattern[];
}

export const alarmsApi = {
  async vocabulary(): Promise<AlarmVocabulary | null> {
    return apiFetch<AlarmVocabulary>('/robots/alarm-rules/vocabulary', {
      headers: authHeaders(),
    });
  },

  async list(robotId: string): Promise<AlarmRule[]> {
    return (
      (await apiFetch<AlarmRule[]>(`/robots/${robotId}/alarm-rules`, {
        headers: authHeaders(),
      })) ?? []
    );
  },

  async create(robotId: string, dto: AlarmRuleInput): Promise<AlarmRule> {
    return apiFetchStrict<AlarmRule>(`/robots/${robotId}/alarm-rules`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(dto),
    });
  },

  async update(
    robotId: string,
    ruleId: string,
    dto: Partial<AlarmRuleInput>,
  ): Promise<AlarmRule> {
    return apiFetchStrict<AlarmRule>(
      `/robots/${robotId}/alarm-rules/${ruleId}`,
      {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(dto),
      },
    );
  },

  async remove(robotId: string, ruleId: string): Promise<boolean> {
    return (
      (await apiFetch<any>(`/robots/${robotId}/alarm-rules/${ruleId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      })) !== null
    );
  },

  async listTriggers(robotId: string, limit = 50): Promise<AlarmTrigger[]> {
    return (
      (await apiFetch<AlarmTrigger[]>(
        `/robots/${robotId}/alarm-triggers?limit=${limit}`,
        { headers: authHeaders() },
      )) ?? []
    );
  },
};

