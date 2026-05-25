'use client';

import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_BASE } from '@/lib/api';

export interface BatterySnapshot {
  voltage: number;
  percent: number;
  state: 'full' | 'nominal' | 'low' | 'critical' | 'unknown';
  ts: number;
}

export interface AlarmTriggerEvent {
  rule_id?: string;
  rule_name?: string;
  event_type: string;
  light_pattern: string;
  buzzer_pattern: string;
  ts: number;
  data?: Record<string, any>;
}

// V5.6: D1 R32 peripheral hub snapshot (relay + DHT11 + watchdog status).
// Pi pushes this every ~5s + on change via MQTT; backend forwards verbatim
// to the per-robot Socket.IO room as `robot:peripherals`.
export interface PeripheralSnapshot {
  connected: boolean;
  relay: boolean;
  watchdog_armed: boolean;
  temperature_c: number | null;
  humidity_pct: number | null;
  dht_disabled: boolean;
  free_heap?: number;
  fw_version?: string;
  relay_polarity?: 'active_low' | 'active_high' | string;
  time_known_mcu?: boolean;
  last_seen_ms?: number;
  serial?: string;
  timestamp?: number;
}

interface Options {
  token: string | null;
  robotId: string | null;
  enabled: boolean;
  onBattery?: (battery: BatterySnapshot) => void;
  onAlarmTrigger?: (trigger: AlarmTriggerEvent) => void;
  onPeripherals?: (snapshot: PeripheralSnapshot) => void;
}

// Bridge to backend SocketGateway for the two non-safety Pi streams: live
// battery telemetry (broadcastRobotBattery) and operator-rule alarm triggers
// (broadcastAlarmTrigger). Mirrors useRobotSafetySocket layout — same `/robot`
// namespace, same auth + per-robot room, only the event names differ.
export function useAlarmSocket({
  token,
  robotId,
  enabled,
  onBattery,
  onAlarmTrigger,
  onPeripherals,
}: Options): void {
  const batteryRef = useRef(onBattery);
  const triggerRef = useRef(onAlarmTrigger);
  const peripheralsRef = useRef(onPeripherals);
  useEffect(() => {
    batteryRef.current = onBattery;
  }, [onBattery]);
  useEffect(() => {
    triggerRef.current = onAlarmTrigger;
  }, [onAlarmTrigger]);
  useEffect(() => {
    peripheralsRef.current = onPeripherals;
  }, [onPeripherals]);

  useEffect(() => {
    if (!enabled || !token || !robotId) return;

    const url = API_BASE || (typeof window !== 'undefined' ? window.location.origin : '');
    const socket: Socket = io(`${url}/robot`, {
      transports: ['websocket', 'polling'],
      auth: { token },
      query: { type: 'client', robotId },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10_000,
      timeout: 10_000,
    });

    socket.on('connect', () => {
      console.log('[AlarmSocket] connected', socket.id, 'robot=', robotId);
    });

    socket.on('connect_error', (err) => {
      console.warn('[AlarmSocket] connect_error:', err.message);
    });

    socket.on('auth:error', (msg) => {
      console.warn('[AlarmSocket] auth:error:', msg);
    });

    socket.on('robot:battery', (payload: BatterySnapshot) => {
      if (payload && typeof payload === 'object' && typeof payload.voltage === 'number') {
        batteryRef.current?.(payload);
      }
    });

    socket.on('robot:alarm:triggered', (payload: AlarmTriggerEvent) => {
      if (payload && typeof payload === 'object' && typeof payload.event_type === 'string') {
        triggerRef.current?.(payload);
      }
    });

    // V5.6: D1 R32 peripheral hub snapshot (relay + DHT11 + watchdog).
    // Filter against the minimal shape: `connected` is a bool the Pi
    // always includes, so a missing key means a stray payload.
    socket.on('robot:peripherals', (payload: PeripheralSnapshot) => {
      if (payload && typeof payload === 'object' && typeof payload.connected === 'boolean') {
        peripheralsRef.current?.(payload);
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [token, robotId, enabled]);
}
