'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Droplets,
  Thermometer,
  Loader2,
} from 'lucide-react';
import { useAlarmContext } from '@/providers/AlarmProvider';
import { useMQTT } from '@/providers/MQTTProvider';
import { useRobotContext } from '@/providers/RobotProvider';
import { useToast } from '@/components/ui/Toast';
import { robotsApi } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * V5.6 PeripheralRail — compact dashboard widget that pairs the warning
 * light/horn toggle with the DHT11 temperature + humidity readout. The
 * full 3-card PeripheralPanel lives in the alarm-rules view; this is the
 * "always-visible" version that sits in the right-hand control rail of
 * ControlView, next to the compass HUD.
 *
 * Layout (matches AttitudeHUD's slate-on-cyan aesthetic):
 *   ┌─ CẢNH BÁO ─────────── T:30.3°C  H:95% ─┐
 *   │                                          │
 *   │   [BẬT CÒI ĐÈN]  /  [TẮT CÒI ĐÈN]       │
 *   │   "Tự tắt sau 5 s im lặng"               │
 *   └──────────────────────────────────────────┘
 *
 * Source-of-truth is `AlarmProvider.peripherals` (the Socket.IO push from
 * the Pi). We never optimistically flip local state — a button press just
 * fires the REST command and waits for the next snapshot to confirm.
 */
export function PeripheralRail() {
  const { peripherals } = useAlarmContext();
  const { selectedRobot } = useRobotContext();
  const { addToast } = useToast();
  const { sendNavCommand } = useMQTT();
  const [busy, setBusy] = useState<'on' | 'off' | null>(null);

  const robotId = selectedRobot?.id ?? null;
  const connected = Boolean(peripherals?.connected);
  const watchdogArmed = Boolean(peripherals?.watchdog_armed);
  const tempC = peripherals?.temperature_c ?? null;
  const humi = peripherals?.humidity_pct ?? null;
  const dhtOff = Boolean(peripherals?.dht_disabled);

  // V5.15c18: intent lock — see comment in PeripheralPanel for full
  // rationale. Same race fix here so the cockpit widget doesn't flicker
  // back to the previous state after a TẮT press.
  const [intentRelay, setIntentRelay] = useState<boolean | null>(null);
  const intentUntilRef = useRef<number>(0);
  useEffect(() => {
    if (intentRelay === null) return;
    if (peripherals && peripherals.relay === intentRelay) {
      setIntentRelay(null);
      return;
    }
    const now = Date.now();
    if (now >= intentUntilRef.current) {
      setIntentRelay(null);
    } else {
      const t = setTimeout(() => setIntentRelay(null), intentUntilRef.current - now);
      return () => clearTimeout(t);
    }
  }, [peripherals?.relay, intentRelay]); // eslint-disable-line react-hooks/exhaustive-deps

  const relayOn = intentRelay !== null ? intentRelay : Boolean(peripherals?.relay);

  const sendRelay = useCallback(
    async (state: 'on' | 'off') => {
      if (!robotId) return;
      setIntentRelay(state === 'on');
      intentUntilRef.current = Date.now() + 3000;
      setBusy(state);
      try {
        const res = await robotsApi.peripheralCommand(robotId, {
          action: 'relay',
          state,
        });
        if (!res?.ok) {
          setIntentRelay(null);
          addToast({
            type: 'error',
            title: 'Không gửi được lệnh',
            message: 'MQTT broker chưa kết nối',
          });
        }
      } catch (err: any) {
        setIntentRelay(null);
        addToast({
          type: 'error',
          title: 'Lệnh relay thất bại',
          message: err?.message ?? 'Lỗi không xác định',
        });
      } finally {
        // Don't drop the spinner immediately — let the next state push
        // arrive (≤5 s) so the user sees the on/off label flip naturally.
        // 800 ms is a sane upper bound for the round trip on local broker.
        setTimeout(() => setBusy(null), 800);
      }
    },
    [robotId, addToast],
  );

  const fmtT = tempC !== null && !dhtOff ? `${tempC.toFixed(1)}°C` : '—';
  const fmtH = humi !== null && !dhtOff ? `${Math.round(humi)}%` : '—';

  return (
    <div className="rounded-2xl bg-slate-950/70 backdrop-blur-sm border border-slate-700/50 shadow-xl overflow-hidden">
      {/* Header — same grid-cols-3 trick as AttitudeHUD so the centre label
          stays centred even when the sensor strings grow longer. */}
      <div className="grid grid-cols-3 items-center px-3 py-2 border-b border-slate-700/40 bg-slate-900/60">
        <div className="flex items-center gap-1.5 justify-self-start">
          {relayOn ? (
            <Bell className="w-3.5 h-3.5 text-amber-400" />
          ) : (
            <BellOff className="w-3.5 h-3.5 text-slate-500" />
          )}
          <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">
            Cảnh báo
          </span>
        </div>
        <div className="justify-self-center text-center">
          <span
            className={cn(
              'text-sm md:text-base font-black tracking-wide whitespace-nowrap',
              relayOn ? 'text-amber-300' : 'text-slate-400',
            )}
          >
            {relayOn ? 'ĐANG BẬT' : 'TẮT'}
          </span>
        </div>
        <div className="flex items-center gap-2 justify-self-end text-[11px] font-mono tabular-nums">
          <span className="flex items-center gap-1 text-amber-300/90" title="Nhiệt độ">
            <Thermometer className="w-3 h-3" />
            {fmtT}
          </span>
          <span className="flex items-center gap-1 text-cyan-300/90" title="Độ ẩm">
            <Droplets className="w-3 h-3" />
            {fmtH}
          </span>
        </div>
      </div>

      {/* Body */}
      <div className="px-3 py-3 flex flex-col gap-2">
        {!connected && (
          <p className="text-[11px] text-rose-300">
            Hub ngoại vi đang offline — kiểm tra USB/D1 R32.
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => sendRelay('on')}
            disabled={!connected || busy !== null}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold',
              'border transition-all min-h-[40px]',
              relayOn
                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-[0_0_18px_rgba(245,158,11,0.35)]'
                : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:border-amber-400/60 hover:text-amber-300',
              (!connected || busy !== null) && 'opacity-50 cursor-not-allowed',
            )}
          >
            {busy === 'on' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Bell className="w-3.5 h-3.5" />
            )}
            BẬT CÒI ĐÈN
          </button>
          <button
            type="button"
            onClick={async () => {
              // V5.15c14: clear the full alarm chain (S3 light/buzzer +
              // actuator state + periph relay). See PeripheralPanel comment.
              sendNavCommand('MANUAL', { action: 'clear_emergency' });
              await sendRelay('off');
            }}
            disabled={!connected || busy !== null}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold',
              'border transition-all min-h-[40px]',
              !relayOn
                ? 'bg-slate-700 text-slate-200 border-slate-600'
                : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:border-slate-500',
              (!connected || busy !== null) && 'opacity-50 cursor-not-allowed',
            )}
          >
            {busy === 'off' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <BellOff className="w-3.5 h-3.5" />
            )}
            TẮT
          </button>
        </div>

        {watchdogArmed && (
          <p className="text-[10px] uppercase tracking-widest text-amber-400/80 text-center">
            Tự tắt sau 5 s nếu Pi mất tín hiệu
          </p>
        )}
      </div>
    </div>
  );
}
