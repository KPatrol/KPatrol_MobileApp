'use client';

import { createContext, useContext, useEffect, useState, useCallback, ReactNode, useRef } from 'react';
import {
  MQTT_CONFIG,
  getTopics,
  getRobotWildcard,
  RobotTopics,
  CommandType,
  MQTTCommand,
  MQTTStatus,
  MQTTEncoders,
  MQTTMotors,
  MotorPosition,
  SafetyStatus,
  IMUData,
  SafetyConfigCommand,
  NavStatus,
  NavMode,
  GPSWaypoint,
  GPSRouteAction,
  GPSRouteCommand,
  GPSStatusPayload,
  BuzzerPattern,
  LightPattern,
  SensorsData,
  CameraStatus,
  CameraCommand,
  MarkersPayload,
  MarkerData,
  DetectionAlert,
  GPSData,
} from '@/lib/mqtt-config';
import { useRobotStore } from '@/store/robotStore';
import { robotEventsApi, robotAlertsApi, PrismaAlert, robotsApi } from '@/lib/api';
import { useRobotContext } from './RobotProvider';
import { useAuthContext } from './AuthProvider';
import { useRobotSafetySocket } from '@/hooks/useRobotSafetySocket';

// Map Prisma Alert enum → mobile-app DetectionKind. Returns null for alert
// types that don't fit the detection-alert UX (LOW_BATTERY, IMU_ERROR, …);
// caller should skip those when backfilling.
function alertTypeToKind(type: PrismaAlert['type']): DetectionAlert['kind'] | null {
  switch (type) {
    case 'PERSON_DETECTED': return 'person';
    case 'FIRE_DETECTED':   return 'fire';
    case 'MOTION_DETECTED': return 'motion';
    default:                return null;
  }
}

function mapPrismaAlertToDetection(
  row: PrismaAlert,
  fallbackSerial: string,
): DetectionAlert | null {
  const kind = alertTypeToKind(row.type);
  if (!kind) return null;
  const bbox: [number, number, number, number] = [
    row.bboxX ?? 0,
    row.bboxY ?? 0,
    row.bboxW ?? 0,
    row.bboxH ?? 0,
  ];
  const frame_size: [number, number] | undefined =
    row.frameWidth != null && row.frameHeight != null
      ? [row.frameWidth, row.frameHeight]
      : undefined;
  const tsSeconds = Math.floor(new Date(row.createdAt).getTime() / 1000);
  return {
    kind,
    confidence: row.confidence ?? 0,
    bbox,
    ts: tsSeconds,
    snapshot: (row.data && typeof row.data.snapshot === 'string') ? row.data.snapshot : '',
    robot: fallbackSerial,
    frame_size,
    snapshot_b64: row.snapshotB64 ?? undefined,
    id: row.externalId ?? undefined,
  };
}

// Types
interface MQTTContextValue {
  isConnected: boolean;
  isRobotOnline: boolean;
  isMotorControllerOnline: boolean;
  isEncoderReaderOnline: boolean;
  robotStatus: MQTTStatus | null;
  encoders: MQTTEncoders | null;
  motors: MQTTMotors | null;
  lastHeartbeat: number | null;
  connectionError: string | null;
  currentSpeed: number;
  lightState: boolean;        // Warning Light (Đèn cảnh báo)
  mainLightState: boolean;    // Main Light (Đèn chính)

  // V3: Safety & IMU
  safetyStatus: SafetyStatus | null;
  imuData: IMUData | null;
  safetyEnabled: boolean;

  // V5.3: Autonomous navigation (5 modes)
  navStatus: NavStatus | null;
  // V5.15c4: hoisted from ControlView so the mode + intent-lock survive
  // view switches. PWA used to keep navMode in a useState inside the
  // ControlView; navigating to another view unmounted that component,
  // dropping the local state. On remount the value re-initialised from
  // navStatus.mode which Pi might still be publishing as AUTO_LINE_FOLLOW
  // for ~1 s after the operator hit CANCEL — making the cancel "stick"
  // only sometimes.
  navMode: string;
  setNavMode: (mode: string) => void;
  gpsStatus: GPSStatusPayload | null;
  gpsRoute: GPSWaypoint[];        // last route sent to robot
  buzzerPattern: BuzzerPattern;   // last pattern requested
  lightPattern: LightPattern;     // last pattern requested

  // Actions
  connect: () => void;
  disconnect: () => void;
  sendCommand: (command: CommandType, speed?: number) => void;
  sendMotorCommand: (motor: MotorPosition, direction: 'F' | 'B' | 'S') => void;
  setSpeed: (speed: number) => void;
  emergencyStop: () => void;
  resetEncoders: () => void;
  setLight: (state: boolean) => void;        // Warning Light
  toggleLight: () => void;                   // Warning Light
  setMainLight: (state: boolean) => void;    // Main Light
  toggleMainLight: () => void;               // Main Light

  // V3: Safety Actions
  setSafetyEnabled: (enabled: boolean) => void;
  toggleSafety: () => void;

  // V5.3: Navigation actions
  sendNavCommand: (mode: NavMode | string, options?: Record<string, any>) => void;
  sendGpsRoute: (action: GPSRouteAction, waypoints?: GPSWaypoint[], opts?: { loop?: boolean }) => void;
  sendBuzzerPattern: (pattern: BuzzerPattern) => void;
  sendLightPattern: (pattern: LightPattern) => void;

  // V10: AI Anomaly Detection
  detectionAlerts: DetectionAlert[];
  clearDetectionAlerts: () => void;
  dismissDetectionAlert: (ts: number, kind: string) => void;

  // V5.2: Outdoor GPS (NEO-6M)
  gpsData: GPSData | null;

  // Camera
  sendCameraCommand: (action: CameraCommand['action'], options?: Partial<Omit<CameraCommand, 'action' | 'timestamp'>>) => void;

  // Sensor + Camera + Marker states
  sensorsData: SensorsData | null;
  cameraStatus: CameraStatus | null;
  markersData: MarkerData[];

  // Utility
  publish: (topic: string, message: string | object) => void;
}

const MQTTContext = createContext<MQTTContextValue | null>(null);

interface MQTTProviderProps {
  children: ReactNode;
}

export function MQTTProvider({ children }: MQTTProviderProps) {
  const [isConnected, setIsConnected] = useState(false);
  const [isRobotOnline, setIsRobotOnline] = useState(false);
  const [isMotorControllerOnline, setIsMotorControllerOnline] = useState(false);
  const [isEncoderReaderOnline, setIsEncoderReaderOnline] = useState(false);
  const [robotStatus, setRobotStatus] = useState<MQTTStatus | null>(null);
  const [encoders, setEncoders] = useState<MQTTEncoders | null>(null);
  const [motors, setMotors] = useState<MQTTMotors | null>(null);
  const [lastHeartbeat, setLastHeartbeat] = useState<number | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [currentSpeedState, setCurrentSpeedState] = useState(150);
  const [lightState, setLightState] = useState(false);         // Warning Light
  const [mainLightState, setMainLightState] = useState(false); // Main Light

  // V3: Safety & IMU state
  const [safetyStatus, setSafetyStatus] = useState<SafetyStatus | null>(null);
  const [imuData, setImuData] = useState<IMUData | null>(null);
  const [safetyEnabled, setSafetyEnabledState] = useState(true);
  // Newest-wins merge guard: safety can arrive from two paths (direct MQTT-
  // over-WSS and the backend Socket.IO `/robot` bridge). The Pi stamps each
  // frame with epoch-ms in `timestamp`. We accept whichever path delivers a
  // frame first and drop the duplicate, so toasts and store updates fire once.
  const lastSafetyTsRef = useRef<number>(0);
  // Zone-edge tracker: Pi publishes safety at 5 Hz. logAlert/logEvent must
  // fire only on zone transitions, not every 200 ms, or the toast pipeline
  // floods and the radar UI feels unresponsive ("phản hồi rất chậm").
  const lastSafetyZoneRef = useRef<SafetyStatus['zone'] | null>(null);

  // Merge safety frames from either delivery path (direct MQTT or `/robot`
  // socket bridge). Drop older/duplicate timestamps; fire zone alerts only
  // on transitions so the 5 Hz cadence doesn't flood the toast pipeline.
  const applyMergedSafety = useCallback((safety: SafetyStatus | null | undefined) => {
    if (!safety || typeof safety !== 'object') return;
    // Pi-side payload may omit top-level `timestamp`. Without a fallback the
    // dedupe branch never trips AND the merge can't distinguish stale duplicates
    // delivered on both delivery paths (direct MQTT + Socket.IO bridge). Stamp
    // arrival time so dedupe always has a monotonic clock.
    const ts = typeof safety.timestamp === 'number' && safety.timestamp > 0
      ? safety.timestamp
      : Date.now();
    if (ts <= lastSafetyTsRef.current) return;
    lastSafetyTsRef.current = ts;
    setSafetyStatus(safety);
    // V5.14: intent lock. After the user toggles the safety button, the
    // round-trip PWA→REST→broker→Pi→broker→PWA is ~200-1500 ms. During
    // that window the Pi is still broadcasting its old `enabled` state at
    // 5 Hz, which used to snap the UI toggle back and make the operator
    // think their click did nothing. Honour incoming `enabled` only after
    // the intent lock clears — local optimistic state wins meanwhile.
    if (
      safety.enabled !== undefined
      && Date.now() > safetyIntentUntilRef.current
    ) {
      setSafetyEnabledState(safety.enabled);
    }

    const zone = safety.zone ?? 'safe';
    if (zone === lastSafetyZoneRef.current) return;
    lastSafetyZoneRef.current = zone;
    if (zone === 'danger') {
      useRobotStore.getState().addHistoryItem({
        type: 'safety' as any,
        title: 'Vùng NGUY HIỂM',
        description: `Phát hiện vật cản cực gần: ${safety.min_distance}mm`,
        details: { zone, min_distance: safety.min_distance, tof: safety.tof },
      });
      robotEventsApi.log({
        eventType: 'safety',
        title: 'Vùng NGUY HIỂM',
        description: `Phát hiện vật cản cực gần: ${safety.min_distance}mm`,
        severity: 'error',
        data: { zone, min_distance: safety.min_distance },
      });
      useRobotStore.getState().addAlert({
        type: 'error',
        title: 'Nguy hiểm - Vật cản!',
        message: `Phát hiện vật cản: ${safety.min_distance}mm - Robot đã dừng khẩn cấp`,
      });
    } else if (zone === 'caution') {
      useRobotStore.getState().addHistoryItem({
        type: 'safety' as any,
        title: 'Vùng THẬN TRỌNG',
        description: `Vật cản gần: ${safety.min_distance}mm, tốc độ 50%`,
        details: { zone, min_distance: safety.min_distance },
      });
      robotEventsApi.log({
        eventType: 'safety',
        title: 'Vùng THẬN TRỌNG',
        description: `Vật cản gần: ${safety.min_distance}mm`,
        severity: 'warning',
        data: { zone, min_distance: safety.min_distance },
      });
    }
  }, []);

  // V5.3: Autonomous navigation state
  const [navStatus, setNavStatus] = useState<NavStatus | null>(null);
  // V5.15c4: hoisted navMode + intent lock. Local optimistic value lives
  // here so the mode "sticks" across ControlView ↔ PatrolRouteView ↔
  // DashboardView remounts; `navModeIntentUntilRef` keeps the optimistic
  // value authoritative for 2 s after a user toggle even if Pi is still
  // broadcasting the previous mode during the REST→broker→Pi round-trip.
  const [navMode, setNavModeState] = useState<string>('MANUAL');
  const navModeIntentUntilRef = useRef(0);
  const [gpsStatus, setGpsStatus] = useState<GPSStatusPayload | null>(null);
  const [gpsRoute, setGpsRoute] = useState<GPSWaypoint[]>([]);
  const [buzzerPattern, setBuzzerPattern] = useState<BuzzerPattern>('OFF');
  const [lightPattern, setLightPattern] = useState<LightPattern>('OFF');

  // Sensors, Camera, Markers states
  const [sensorsData, setSensorsData] = useState<SensorsData | null>(null);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus | null>(null);
  const [markersData, setMarkersData] = useState<MarkerData[]>([]);

  // V10: AI anomaly detection — rolling buffer of latest 50 alerts
  const [detectionAlerts, setDetectionAlerts] = useState<DetectionAlert[]>([]);

  // V5.2: Outdoor GPS (NEO-6M)
  const [gpsData, setGpsData] = useState<GPSData | null>(null);

  const clientRef = useRef<any>(null);
  // Single stale-message watchdog. Any Pi-originated topic (heartbeat, status,
  // safety, motors, encoders, imu, sensors, nav) resets this timer; if 15s
  // pass with zero traffic we declare the robot OFFLINE in the UI. Without
  // this the STATUS handler would latch isRobotOnline=true permanently because
  // the Pi no longer publishes heartbeat (broker LWT path; see kpatrol-robot-
  // online-bug-fix). 15s is ~7× the 2Hz status cadence — survives jitter,
  // surfaces a real power-off within ~30s end-to-end.
  const robotAliveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const currentSpeed = useRef<number>(150);
  // Current robot serial — drives topic routing
  const topicsRef = useRef<RobotTopics>(getTopics('KPATROL-001'));

  // Refresh the alive watchdog. Called from every Pi-originated topic so the
  // PWA flips offline within ~15s after the Pi stops publishing — not just
  // when heartbeat traffic dies (heartbeat is no longer published from the
  // browser side, and the Pi's LWT is the only authoritative offline signal).
  const bumpRobotAlive = useCallback(() => {
    if (robotAliveTimeoutRef.current) clearTimeout(robotAliveTimeoutRef.current);
    robotAliveTimeoutRef.current = setTimeout(() => {
      setIsRobotOnline(false);
      setIsMotorControllerOnline(false);
      setIsEncoderReaderOnline(false);
    }, 15_000);
  }, []);

  // Pull selected robot serial from RobotProvider
  const { selectedRobot } = useRobotContext();
  const { token, isAuthenticated } = useAuthContext();
  const activeSerial = selectedRobot?.serialNumber ?? 'KPATROL-001';
  const activeRobotId = selectedRobot?.id ?? null;

  // Socket.IO `/robot` bridge: backend re-emits MQTT safety frames over the
  // same origin as the REST API. Mobile data + corporate proxies routinely
  // stall the direct MQTT-over-WSS connection at 5 Hz — this socket path
  // keeps the radar responsive even when the direct path is degraded. The
  // newest-timestamp-wins merge in applyMergedSafety drops duplicates.
  useRobotSafetySocket({
    token,
    robotId: activeRobotId,
    enabled: isAuthenticated && Boolean(token) && Boolean(activeRobotId),
    onSafety: (safety) => {
      // Treat Socket.IO safety frames as proof-of-life. The direct MQTT-over-WSS
      // path at :8083 frequently stalls behind localhost/corporate proxies; if
      // that channel is the only thing bumping the watchdog, the radar UI flips
      // OFFLINE within 15s even though the backend bridge is delivering at 5Hz.
      applyMergedSafety(safety);
      setIsRobotOnline(true);
      bumpRobotAlive();
    },
  });
  // Keep refs so async callbacks (connect, re-subscribe, REST command
  // wrappers) always read the *latest* selection without re-creating the
  // sendCommand callback chain every time the operator picks a different
  // robot from the dropdown.
  const activeSerialRef = useRef<string>(activeSerial);
  const activeRobotIdRef = useRef<string | null>(activeRobotId);

  // Recompute topics whenever serial changes
  useEffect(() => {
    activeSerialRef.current = activeSerial;
    topicsRef.current = getTopics(activeSerial);
  }, [activeSerial]);

  useEffect(() => {
    activeRobotIdRef.current = activeRobotId;
  }, [activeRobotId]);

  // Backfill detection alerts from backend REST when robot selection changes.
  // MQTT only carries *live* alerts — if the Pi has been offline since the
  // page was opened, the user would see an empty Alerts view despite the DB
  // having rows. Pulling /robots/:id/alerts seeds the rolling buffer with
  // unacknowledged history; live MQTT messages continue to prepend new ones.
  useEffect(() => {
    if (!activeRobotId) return;
    let cancelled = false;
    void (async () => {
      const rows = await robotAlertsApi.list(activeRobotId);
      if (cancelled || rows.length === 0) return;
      const mapped = rows
        .map((r) => mapPrismaAlertToDetection(r, activeSerial))
        .filter((a): a is DetectionAlert => a !== null);
      if (mapped.length === 0) return;
      // Merge with live buffer; dedup by externalId when present, else by ts+kind.
      setDetectionAlerts((prev) => {
        const seen = new Set<string>();
        const keyOf = (a: DetectionAlert) =>
          a.id != null ? `id:${a.id}` : `${a.kind}@${a.ts}`;
        const out: DetectionAlert[] = [];
        for (const a of prev) {
          const k = keyOf(a);
          if (!seen.has(k)) { seen.add(k); out.push(a); }
        }
        for (const a of mapped) {
          const k = keyOf(a);
          if (!seen.has(k)) { seen.add(k); out.push(a); }
        }
        out.sort((x, y) => y.ts - x.ts);
        return out.slice(0, 50);
      });
    })();
    return () => { cancelled = true; };
  }, [activeRobotId, activeSerial]);

  // Connect to MQTT broker
  const connect = useCallback(async () => {
    if (typeof window === 'undefined') return;

    try {
      // Dynamic import mqtt library
      const mqttModule = await import('mqtt');
      const mqtt = mqttModule.default || mqttModule;

      // Use WSS same-origin when page is HTTPS to avoid mixed-content block
      const isHttps = window.location.protocol === 'https:';
      const wsUrl = isHttps
        ? `wss://${window.location.host}/mqtt`
        : `ws://${MQTT_CONFIG.host}:${MQTT_CONFIG.wsPort}/mqtt`;

      console.log('[MQTT] Connecting to:', wsUrl);

      // Handle different mqtt.js export formats
      const connectFn = mqtt.connect || (mqtt as any).default?.connect;
      if (!connectFn) {
        throw new Error('MQTT connect function not found');
      }

      const client = connectFn(wsUrl, {
        clientId: MQTT_CONFIG.clientId,
        username: MQTT_CONFIG.username,
        password: MQTT_CONFIG.password,
        keepalive: MQTT_CONFIG.keepalive,
        clean: MQTT_CONFIG.clean,
        reconnectPeriod: MQTT_CONFIG.reconnectPeriod,
        connectTimeout: MQTT_CONFIG.connectTimeout,
        protocolVersion: 4, // MQTT 3.1.1
      });

      clientRef.current = client;

      client.on('connect', () => {
        console.log('[MQTT] Connected successfully');
        setIsConnected(true);
        setConnectionError(null);

        // Subscribe using wildcard for the active robot: kpatrol/{serial}/#
        //
        // QoS=0 is intentional here despite the config's qos=1 default:
        //   - This is a wildcard subscription that fans in everything the Pi
        //     publishes (HB, IMU @20 Hz, ODOM @20 Hz, ENCODERS, STATUS, …),
        //     ~40 messages/sec at steady state.
        //   - At QoS=1 every one of those frames forces the browser to PUBACK
        //     over WSS before the broker will push the next one. The PUBACK
        //     queue starves the outbound channel, which is why publish-from-
        //     browser commands (motor / speed) felt sluggish while the backend
        //     REST path (relay) — a separate TCP connection that doesn't carry
        //     this telemetry — felt instant.
        //   - We can afford to lose the occasional 20 Hz telemetry frame; the
        //     next one arrives in ≤50 ms. Retained STATUS messages still get
        //     redelivered on (re)connect at QoS=0.
        const serial = activeSerialRef.current;
        const wildcard = getRobotWildcard(serial);
        client.subscribe(wildcard, { qos: 0 }, (err: any) => {
          if (err) {
            console.error(`[MQTT] Subscribe error for ${wildcard}:`, err);
          } else {
            console.log(`[MQTT] Subscribed to ${wildcard} at QoS 0`);
          }
        });

        // NOTE: do NOT publish heartbeat from the browser. The heartbeat topic
        // is owned by the Pi controller — the backend listens to it to mark
        // robots ONLINE/OFFLINE. A web heartbeat would impersonate the robot
        // and keep status pinned ONLINE even after the Pi is powered off.
      });

      client.on('message', (topic: string, message: Buffer) => {
        try {
          const payload = JSON.parse(message.toString());
          handleMessage(topic, payload, topicsRef.current);
        } catch (e) {
          console.warn('[MQTT] Failed to parse message:', message.toString());
        }
      });

      client.on('error', (error: any) => {
        console.error('[MQTT] Connection error:', error);
        setConnectionError(error.message || 'Connection failed');
      });

      client.on('close', () => {
        console.log('[MQTT] Connection closed');
        setIsConnected(false);
      });

      client.on('offline', () => {
        console.log('[MQTT] Client offline');
        setIsConnected(false);
      });

      client.on('reconnect', () => {
        console.log('[MQTT] Reconnecting...');
      });

    } catch (error: any) {
      console.error('[MQTT] Failed to initialize:', error);
      setConnectionError(error.message || 'Failed to initialize MQTT');
    }
  }, []);

  // Re-subscribe when robot serial changes (while already connected)
  const prevSerialRef = useRef<string>(activeSerial);
  useEffect(() => {
    const client = clientRef.current;
    if (!client || !isConnected) return;
    const oldWildcard = getRobotWildcard(prevSerialRef.current);
    const newWildcard = getRobotWildcard(activeSerial);
    if (oldWildcard === newWildcard) return;

    client.unsubscribe(oldWildcard, (err: any) => {
      if (err) console.warn(`[MQTT] Unsubscribe error for ${oldWildcard}:`, err);
      else console.log(`[MQTT] Unsubscribed from ${oldWildcard}`);
    });

    client.subscribe(newWildcard, { qos: MQTT_CONFIG.qos }, (err: any) => {
      if (err) console.error(`[MQTT] Subscribe error for ${newWildcard}:`, err);
      else console.log(`[MQTT] Re-subscribed to ${newWildcard}`);
    });

    // Reset per-robot caches — UI state must clear on robot switch so we don't
    // render stale ON/OFF from the previous robot before its first STATUS arrives.
    setNavStatus(null);
    setGpsStatus(null);
    setGpsRoute([]);
    setBuzzerPattern('OFF');
    setLightPattern('OFF');
    setLightState(false);
    setMainLightState(false);
    setRobotStatus(null);

    prevSerialRef.current = activeSerial;
  }, [activeSerial, isConnected]); // eslint-disable-line react-hooks/exhaustive-deps

  // Handle incoming messages — bridges MQTT → Zustand store + backend API
  const handleMessage = useCallback((topic: string, payload: any, T: RobotTopics) => {
    // Helper: log event to local store + backend API (fire-and-forget)
    const logEvent = (
      eventType: 'movement' | 'alert' | 'system' | 'patrol' | 'connection' | 'error' | 'safety' | 'navigation',
      title: string,
      description: string,
      severity: 'info' | 'success' | 'warning' | 'error' = 'info',
      data?: Record<string, any>,
    ) => {
      useRobotStore.getState().addHistoryItem({ type: eventType as any, title, description, details: data });
      robotEventsApi.log({ eventType, title, description, severity, data });
    };

    const logAlert = (
      type: 'info' | 'warning' | 'error' | 'success',
      title: string,
      message: string,
    ) => {
      useRobotStore.getState().addAlert({ type, title, message });
    };

    switch (topic) {
      case T.HEARTBEAT:
        setLastHeartbeat(Date.now());
        if (payload.clientId?.startsWith('kpatrol_pi')) {
          const wasOnline = isRobotOnline;
          const nowOnline = payload.status === 'online';
          setIsRobotOnline(nowOnline);

          if (payload.esp32_motor !== undefined) setIsMotorControllerOnline(payload.esp32_motor);
          if (payload.esp32_encoder !== undefined) setIsEncoderReaderOnline(payload.esp32_encoder);

          if (!wasOnline && nowOnline) {
            logEvent('connection', 'Robot kết nối', 'Pi đã kết nối với MQTT broker', 'success', { clientId: payload.clientId });
            logAlert('success', 'Robot Online', 'Robot K-Patrol đã kết nối thành công');
          } else if (wasOnline && !nowOnline) {
            logEvent('connection', 'Robot mất kết nối', 'Pi đã ngắt kết nối MQTT broker', 'warning');
            logAlert('warning', 'Robot Offline', 'Mất kết nối với robot');
          }

          bumpRobotAlive();
        }
        break;

      case T.STATUS: {
        const status = payload as MQTTStatus;
        setRobotStatus(status);
        setIsRobotOnline(true);
        setIsMotorControllerOnline(status.esp32_motor ?? false);
        setIsEncoderReaderOnline(status.esp32_encoder ?? false);
        if (status.motors) setMotors(status.motors);
        if (status.encoders) setEncoders(status.encoders);
        if (status.lightState !== undefined) setLightState(status.lightState);
        if (status.mainLightState !== undefined) setMainLightState(status.mainLightState);
        if ((status as any).safety) {
          applyMergedSafety((status as any).safety as SafetyStatus);
        }
        if ((status as any).imu) setImuData((status as any).imu);
        if (status.battery !== undefined && status.battery < 20) {
          logAlert('warning', 'Pin yếu', `Pin robot chỉ còn ${status.battery}%`);
        }
        bumpRobotAlive();
        break;
      }

      case T.MOTORS:
        setMotors(payload as MQTTMotors);
        setRobotStatus(prev => prev ? { ...prev, motors: payload } : null);
        bumpRobotAlive();
        break;

      case T.ENCODERS:
        setEncoders(payload as MQTTEncoders);
        setRobotStatus(prev => prev ? { ...prev, encoders: payload } : null);
        bumpRobotAlive();
        break;

      // V5.2: Outdoor GPS (NEO-6M)
      case T.GPS: {
        const gps = payload as GPSData;
        setGpsData(gps);
        break;
      }

      case T.BATTERY: {
        // Pi battery topic payload: { level: "low"|"critical", pct: number, robot, ts }
        // - `pct` is the numeric percentage (LFP 4S, 0..100)
        // - `level` is the threshold-crossing event name (only emitted on transitions)
        const pct: number | undefined =
          typeof payload.pct === 'number' ? payload.pct
            : typeof payload.percent === 'number' ? payload.percent
            : undefined;
        const level: string | undefined =
          typeof payload.level === 'string' ? payload.level : undefined;
        if (pct !== undefined) {
          setRobotStatus(prev => prev ? { ...prev, battery: pct } : null);
        }
        if (level === 'critical') {
          logEvent('system', 'Pin nguy cấp', `Pin robot ${pct ?? '—'}% — về dock ngay`, 'error', { battery: pct, level });
          logAlert('error', 'Pin nguy cấp', `Pin LFP còn ${pct ?? '—'}% — robot cần sạc ngay`);
        } else if (level === 'low') {
          logEvent('system', 'Pin yếu', `Dung lượng pin: ${pct ?? '—'}%`, 'warning', { battery: pct, level });
          logAlert('warning', 'Pin yếu', `Pin LFP còn ${pct ?? '—'}%, hãy lên kế hoạch sạc`);
        } else if (level) {
          console.warn(`[MQTT] battery level not recognised: ${level} (pct=${pct ?? 'n/a'})`);
        }
        break;
      }

      case T.POSITION:
        setRobotStatus(prev => prev ? { ...prev, position: payload } : null);
        break;

      case T.LOG:
        // Pi log topic is high-volume informational chatter — keep in console
        // and local store, but don't persist every line to backend (was the
        // primary cause of /robot-events 429 storms).
        console.log('[Robot Log]:', payload.message);
        if (payload.message) {
          useRobotStore.getState().addHistoryItem({
            type: 'system' as any,
            title: 'Robot Log',
            description: payload.message,
            details: { raw: payload },
          });
        }
        break;

      case T.ERROR:
        console.error('[Robot Error]:', payload.message);
        if (payload.message) {
          logEvent('error', 'Lỗi hệ thống', payload.message, 'error', { raw: payload });
          logAlert('error', 'Lỗi Robot', payload.message);
        }
        break;

      // V3: Safety data. The merging setter handles zone-edge dedupe and
      // newest-wins arbitration with the Socket.IO `/robot` bridge fallback.
      case T.SAFETY: {
        applyMergedSafety(payload as SafetyStatus);
        bumpRobotAlive();
        break;
      }

      // V3: IMU
      case T.IMU:
        setImuData(payload as IMUData);
        bumpRobotAlive();
        break;

      // Sensors (ToF distances + temperature)
      case T.SENSORS:
        setSensorsData(payload as SensorsData);
        bumpRobotAlive();
        break;

      // Camera status from Pi
      case T.CAMERA_STATUS:
        setCameraStatus(payload as CameraStatus);
        break;

      // V7: ArUco marker detections from camera-stream
      case T.MARKERS:
        if (Array.isArray((payload as MarkersPayload).markers)) {
          setMarkersData((payload as MarkersPayload).markers);
        }
        break;

      // V10: AI anomaly detection (person / fire / motion)
      case T.ALERT: {
        const alert = payload as DetectionAlert;
        if (!alert.kind) break;
        setDetectionAlerts(prev => [alert, ...prev].slice(0, 50));

        const kindLabel: Record<string, string> = {
          person: 'Phát hiện người',
          fire: 'Cảnh báo cháy',
          motion: 'Chuyển động bất thường',
        };
        const title = kindLabel[alert.kind] ?? `Phát hiện ${alert.kind}`;
        const pct = Math.round((alert.confidence ?? 0) * 100);
        const description = `${title} (độ chính xác ${pct}%) — ${alert.snapshot ?? 'chưa có ảnh'}`;
        const severity: 'info' | 'warning' | 'error' =
          alert.kind === 'fire' ? 'error' : alert.kind === 'person' ? 'warning' : 'info';

        logEvent('alert', title, description, severity, alert as any);
        logAlert(severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'info', title, description);
        break;
      }

      // V5.3: Navigation status — current mode + GPS waypoint progress
      case T.NAV_STATUS: {
        const ns = payload as NavStatus;
        setNavStatus(ns);
        // V5.15c4: keep navMode in sync with Pi unless the user just
        // toggled it (intent lock). Without the lock, an in-flight
        // CANCEL would get clobbered by the next nav_status broadcast
        // arriving before Pi finishes the mode transition.
        if (ns?.mode && Date.now() >= navModeIntentUntilRef.current) {
          setNavModeState(ns.mode);
        }
        break;
      }

      // V5.3: GPS route action acknowledgment (set/start/stop)
      case T.GPS_STATUS: {
        const gs = payload as GPSStatusPayload;
        setGpsStatus(gs);
        if (gs.action && gs.ok === false && gs.error) {
          logAlert('error', `GPS route: ${gs.action}`, gs.error);
        }
        break;
      }

      default:
        break;
    }
  }, [isRobotOnline, applyMergedSafety]);

  // Disconnect
  const disconnect = useCallback(() => {
    if (clientRef.current) {
      clientRef.current.end();
      clientRef.current = null;
      setIsConnected(false);
    }
  }, []);

  // Publish message. Caller can pin QoS per-call; defaults to MQTT_CONFIG.qos
  // (1) for backward compat with light/safety/nav commands that must not be
  // lost. Motor + speed paths override to 0 for sub-100 ms latency over WSS —
  // the browser doesn't have to wait for a PUBACK before sending the next
  // joystick frame, and at 10–20 Hz joystick cadence a dropped frame is
  // invisible (the next one arrives in 50–100 ms anyway).
  const publish = useCallback(
    (topic: string, message: string | object, options?: { qos?: 0 | 1 | 2 }) => {
      if (!clientRef.current || !isConnected) {
        console.warn('[MQTT] Cannot publish: not connected');
        return;
      }
      const payload = typeof message === 'string' ? message : JSON.stringify(message);
      const qos = (options?.qos ?? MQTT_CONFIG.qos) as 0 | 1 | 2;
      clientRef.current.publish(topic, payload, { qos });
    },
    [isConnected],
  );

  // V5.7: high-cadence motor commands route through the backend REST
  // gateway (`robotsApi.forwardCommand`) instead of publishing direct over
  // MQTT-WSS. The browser's MQTT connection has to share its outbound
  // channel with ~40 msg/s of QoS-1 telemetry PUBACKs, which serialised
  // motor sends behind 500 ms-1 s of head-of-line blocking. The backend
  // holds a separate TCP MQTT connection on the local Docker network and
  // doesn't carry any of that noise, so motor frames hit the broker in
  // single-digit ms. Same pipeline as the relay endpoint that already
  // felt instant.
  //
  // Fire-and-forget — we don't await. The REST helper returns a Promise,
  // but the operator doesn't need to wait for HTTP 200 to issue the next
  // joystick frame.
  const forwardCmd = useCallback((suffix: string, payload: unknown, qos: 0 | 1 = 0) => {
    const robotId = activeRobotIdRef.current;
    if (!robotId) return;
    void robotsApi.forwardCommand(robotId, suffix, payload, qos);
  }, []);

  // Send movement command
  const sendCommand = useCallback((command: CommandType, speed?: number) => {
    const mqttCommand: MQTTCommand = {
      type: command,
      speed: speed ?? currentSpeed.current,
      timestamp: Date.now(),
    };

    // QoS=0 for joystick / dpad frames — at 10–20 Hz a dropped packet is
    // invisible (the next one is <100 ms behind) and skipping PUBACK gives
    // the lowest possible round-trip on the backend's TCP MQTT link.
    forwardCmd('command', mqttCommand, 0);

    const movementLabels: Partial<Record<CommandType, string>> = {
      F: 'Tiến thẳng', B: 'Lùi', SL: 'Trượt trái', SR: 'Trượt phải',
      L: 'Xoay trái', R: 'Xoay phải', DL: 'Chéo trái', DR: 'Chéo phải', S: 'Dừng',
    };
    if (movementLabels[command]) {
      useRobotStore.getState().addHistoryItem({
        type: 'movement',
        title: movementLabels[command]!,
        description: `Lệnh: ${command}, Tốc độ: ${speed ?? currentSpeed.current}`,
        details: { command, speed: speed ?? currentSpeed.current },
      });
    }
  }, [forwardCmd]);

  // Set speed
  const setSpeed = useCallback((speed: number) => {
    currentSpeed.current = Math.max(0, Math.min(255, speed));
    setCurrentSpeedState(currentSpeed.current);
    // QoS=0 — speed is also bundled into every COMMAND frame, so a lost
    // standalone SPEED just defers the change by one joystick tick.
    forwardCmd('speed', { speed: currentSpeed.current, timestamp: Date.now() }, 0);
  }, [forwardCmd]);

  // Emergency stop — QoS=1 for both publishes (must not be lost).
  const emergencyStop = useCallback(() => {
    const emergencyCommand: MQTTCommand = {
      type: 'S',
      speed: 0,
      timestamp: Date.now(),
    };

    forwardCmd('emergency', emergencyCommand, 1);
    forwardCmd('command', emergencyCommand, 1);
    console.log('[MQTT] EMERGENCY STOP sent!');

    useRobotStore.getState().addHistoryItem({
      type: 'alert',
      title: 'Emergency Stop',
      description: 'Kích hoạt dừng khẩn cấp — Robot đã dừng hoàn toàn',
    });
    useRobotStore.getState().addAlert({
      type: 'error',
      title: 'Dừng khẩn cấp',
      message: 'Đã kích hoạt dừng khẩn cấp - Robot đã dừng hoàn toàn',
    });
    robotEventsApi.log({
      eventType: 'alert',
      title: 'Emergency Stop',
      description: 'Kích hoạt dừng khẩn cấp',
      severity: 'error',
    });
  }, [forwardCmd]);

  // Send individual motor command
  const sendMotorCommand = useCallback((motor: MotorPosition, direction: 'F' | 'B' | 'S') => {
    const command = `${motor}_${direction}` as CommandType;
    const mqttCommand: MQTTCommand = {
      type: command,
      speed: currentSpeed.current,
      timestamp: Date.now(),
    };
    forwardCmd('motor', mqttCommand, 0);
  }, [forwardCmd]);

  // Reset encoders — QoS=1 (must reach the Pi; we don't want the encoder
  // counter drifting because a single packet was dropped on the wire).
  const resetEncoders = useCallback(() => {
    forwardCmd('command', { type: 'RESET_ENCODERS', timestamp: Date.now() }, 1);
  }, [forwardCmd]);

  // Light control — Warning Light. QoS=1 because the operator expects the
  // physical light to follow the click reliably (a missed OFF could leave
  // the relay engaged). Keep optimistic UI off — trust the STATUS topic.
  const setLight = useCallback((state: boolean) => {
    const command = state ? 'LIGHT_ON' : 'LIGHT_OFF';
    forwardCmd('light', { type: command, timestamp: Date.now() }, 1);
  }, [forwardCmd]);

  const toggleLight = useCallback(() => {
    forwardCmd('light', { type: 'LIGHT_T', timestamp: Date.now() }, 1);
  }, [forwardCmd]);

  const setMainLight = useCallback((state: boolean) => {
    const command = state ? 'MAIN_ON' : 'MAIN_OFF';
    forwardCmd('main_light', { type: command, timestamp: Date.now() }, 1);
  }, [forwardCmd]);

  const toggleMainLight = useCallback(() => {
    forwardCmd('main_light', { type: 'MAIN_T', timestamp: Date.now() }, 1);
  }, [forwardCmd]);

  // V3: Safety control
  const safetyEnabledRef = useRef(safetyEnabled);
  useEffect(() => { safetyEnabledRef.current = safetyEnabled; }, [safetyEnabled]);
  const safetyToggleLockRef = useRef(false);
  // V5.14: deadline (epoch ms) until which incoming Pi safety broadcasts
  // are ignored for their `enabled` field. Bumped every time the user
  // changes the toggle so Pi's still-old 5 Hz state update doesn't snap
  // the UI back before the round-trip completes.
  const safetyIntentUntilRef = useRef(0);

  const setSafetyEnabled = useCallback((enabled: boolean) => {
    const command: SafetyConfigCommand = { enabled, timestamp: Date.now() };
    forwardCmd('safety_config', command, 1);
    setSafetyEnabledState(enabled);
    safetyEnabledRef.current = enabled;
    // Hold the local optimistic value for 2 s — covers worst-case
    // REST → backend → MQTT → Pi → MQTT → PWA round-trip plus the next
    // publish_safety tick (~200 ms).
    safetyIntentUntilRef.current = Date.now() + 2000;
  }, [forwardCmd]);

  const toggleSafety = useCallback(() => {
    // In-flight guard: ignore rapid double-clicks that race the firmware ACK.
    if (safetyToggleLockRef.current) return;
    safetyToggleLockRef.current = true;
    setSafetyEnabled(!safetyEnabledRef.current);
    setTimeout(() => { safetyToggleLockRef.current = false; }, 400);
  }, [setSafetyEnabled]);

  // V5: Navigation command (mode switch + clear_emergency)
  const sendNavCommand = useCallback((mode: NavMode | string, options: Record<string, any> = {}) => {
    forwardCmd('nav_command', { mode, ...options, timestamp: Date.now() }, 1);
    // V5.15c4: mirror the user's intent into provider state + arm the
    // 2 s lock so a stale Pi broadcast can't snap the UI back. Anything
    // recognisable as a mode string updates navMode; pure verbs like
    // "clear_emergency" leave it alone so the FSM still gets the intent
    // but the mode indicator stays where it was.
    const m = String(mode).toUpperCase();
    if (m === 'MANUAL' || m.startsWith('AUTO_') || m === 'EMERGENCY') {
      setNavModeState(m);
      navModeIntentUntilRef.current = Date.now() + 2000;
    }
  }, [forwardCmd]);

  // Convenience: direct setter exposed to consumers that want to flip the
  // UI optimistically *without* sending a command (e.g. the CANCEL button
  // in any view, which calls sendNavCommand internally anyway).
  const setNavMode = useCallback((mode: string) => {
    sendNavCommand(mode);
  }, [sendNavCommand]);

  // V5.3: GPS waypoint route — set / start / stop. QoS=1 because losing
  // the `set` payload would leave the robot routing on a stale list.
  const sendGpsRoute = useCallback(
    (action: GPSRouteAction, waypoints?: GPSWaypoint[], opts: { loop?: boolean } = {}) => {
      const cmd: GPSRouteCommand = { action, timestamp: Date.now() };
      if (action === 'set' && waypoints) {
        cmd.waypoints = waypoints;
        cmd.loop = opts.loop ?? false;
        setGpsRoute(waypoints);
      }
      forwardCmd('gps_route', cmd, 1);
    },
    [forwardCmd],
  );

  // V5.3: Buzzer pattern (firmware non-blocking state machine)
  const sendBuzzerPattern = useCallback(
    (pattern: BuzzerPattern) => {
      forwardCmd('buzzer', { pattern, timestamp: Date.now() }, 1);
      setBuzzerPattern(pattern);
    },
    [forwardCmd],
  );

  // V5.3: Light pattern (firmware non-blocking state machine)
  const sendLightPattern = useCallback(
    (pattern: LightPattern) => {
      forwardCmd('light_pattern', { pattern, timestamp: Date.now() }, 1);
      setLightPattern(pattern);
    },
    [forwardCmd],
  );

  // V10: Clear detection alerts
  const clearDetectionAlerts = useCallback(() => {
    setDetectionAlerts([]);
  }, []);

  // V5.15c9: dismiss one alert. We match on (ts, kind) — the Pi emits
  // per-kind cooldowns so two alerts of the same kind within ~3 s are
  // already impossible at the source. No backend round-trip; this is a
  // client-side hide so the demo can curate the feed without losing
  // genuine telemetry on the persistence layer.
  const dismissDetectionAlert = useCallback((ts: number, kind: string) => {
    setDetectionAlerts(prev => prev.filter(a => !(a.ts === ts && a.kind === kind)));
  }, []);

  // Camera control
  const sendCameraCommand = useCallback(
    (action: CameraCommand['action'], options: Partial<Omit<CameraCommand, 'action' | 'timestamp'>> = {}) => {
      const cmd: CameraCommand = { action, ...options, timestamp: Date.now() };
      publish(topicsRef.current.CAMERA_COMMAND, cmd);
      console.log('[MQTT] Camera command sent:', action, options);
    },
    [publish],
  );

  // Auto-connect on mount
  useEffect(() => {
    connect();

    return () => {
      if (robotAliveTimeoutRef.current) {
        clearTimeout(robotAliveTimeoutRef.current);
      }
      disconnect();
    };
  }, []);

  // NOTE: the browser does NOT publish a heartbeat. The heartbeat topic is
  // owned by the Pi controller (see MQTTProvider connect handler comment).

  const value: MQTTContextValue = {
    isConnected,
    isRobotOnline,
    isMotorControllerOnline,
    isEncoderReaderOnline,
    robotStatus,
    encoders,
    motors,
    lastHeartbeat,
    connectionError,
    currentSpeed: currentSpeedState,
    lightState,
    mainLightState,
    // V3: Safety & IMU
    safetyStatus,
    imuData,
    safetyEnabled,
    // V5.3: Nav + GPS + Buzzer + Light state
    navStatus,
    navMode,
    setNavMode,
    gpsStatus,
    gpsRoute,
    buzzerPattern,
    lightPattern,
    // Actions
    connect,
    disconnect,
    sendCommand,
    sendMotorCommand,
    setSpeed,
    emergencyStop,
    resetEncoders,
    setLight,
    toggleLight,
    setMainLight,
    toggleMainLight,
    // V3: Safety controls
    setSafetyEnabled,
    toggleSafety,
    // V5.3: Nav + GPS + Buzzer + Light actions
    sendNavCommand,
    sendGpsRoute,
    sendBuzzerPattern,
    sendLightPattern,
    // Camera
    sendCameraCommand,
    // Sensor + camera + marker states
    sensorsData,
    cameraStatus,
    markersData,
    // V10: AI detection alerts
    detectionAlerts,
    clearDetectionAlerts,
    dismissDetectionAlert,
    // V5.2: Outdoor GPS
    gpsData,
    publish,
  };

  return (
    <MQTTContext.Provider value={value}>
      {children}
    </MQTTContext.Provider>
  );
}

export function useMQTT() {
  const context = useContext(MQTTContext);
  if (!context) {
    throw new Error('useMQTT must be used within a MQTTProvider');
  }
  return context;
}

// Hook for simple command sending
export function useRobotControl() {
  const {
    sendCommand,
    sendMotorCommand,
    setSpeed,
    emergencyStop,
    resetEncoders,
    setLight,
    toggleLight,
    setMainLight,
    toggleMainLight,
    isConnected,
    isRobotOnline,
    isMotorControllerOnline,
    isEncoderReaderOnline,
    encoders,
    motors,
    currentSpeed,
    lightState,
    mainLightState,
    // V3: Safety & IMU
    safetyStatus,
    imuData,
    safetyEnabled,
    setSafetyEnabled,
    toggleSafety,
    // Camera
    sendCameraCommand,
    sensorsData,
    cameraStatus,
    markersData,
  } = useMQTT();

  return {
    // Movement commands (match ESP32-S3 serial protocol)
    forward: (speed?: number) => sendCommand('F', speed),
    backward: (speed?: number) => sendCommand('B', speed),
    strafeLeft: (speed?: number) => sendCommand('SL', speed),
    strafeRight: (speed?: number) => sendCommand('SR', speed),
    rotateLeft: (speed?: number) => sendCommand('L', speed),
    rotateRight: (speed?: number) => sendCommand('R', speed),

    // Diagonal (forward)
    diagonalLeft: (speed?: number) => sendCommand('DL', speed),
    diagonalRight: (speed?: number) => sendCommand('DR', speed),

    // Diagonal (backward)
    backwardDiagonalLeft: (speed?: number) => sendCommand('BL', speed),
    backwardDiagonalRight: (speed?: number) => sendCommand('BR', speed),

    // Stop
    stop: () => sendCommand('S'),
    emergencyStop,

    // Individual motor control
    motorFR: (dir: 'F' | 'B' | 'S') => sendMotorCommand('FR', dir),
    motorFL: (dir: 'F' | 'B' | 'S') => sendMotorCommand('FL', dir),
    motorBR: (dir: 'F' | 'B' | 'S') => sendMotorCommand('BR', dir),
    motorBL: (dir: 'F' | 'B' | 'S') => sendMotorCommand('BL', dir),

    // Warning Light control (Đèn cảnh báo - GPIO 38)
    lightOn: () => setLight(true),
    lightOff: () => setLight(false),
    toggleLight,
    lightState,

    // Main Light control (Đèn chính - GPIO 39)
    mainLightOn: () => setMainLight(true),
    mainLightOff: () => setMainLight(false),
    toggleMainLight,
    mainLightState,

    // Speed & Encoders
    setSpeed,
    resetEncoders,
    currentSpeed,

    // V3: Safety control
    safetyStatus,
    imuData,
    safetyEnabled,
    setSafetyEnabled,
    toggleSafety,

    // Camera, Markers, Sensors
    sendCameraCommand,
    sensorsData,
    cameraStatus,
    markersData,

    // Status
    isReady: isConnected && isRobotOnline && isMotorControllerOnline,
    isConnected,
    isRobotOnline,
    isMotorControllerOnline,
    isEncoderReaderOnline,

    // Data
    encoders,
    motors,
  };
}
