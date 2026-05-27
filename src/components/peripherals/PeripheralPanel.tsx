'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Droplets,
  Thermometer,
  Cpu,
  ShieldAlert,
  Loader2,
  Power,
  Clock,
  Lightbulb,
} from 'lucide-react';
import { useAlarmContext } from '@/providers/AlarmProvider';
import { useMQTT } from '@/providers/MQTTProvider';
import { useRobotContext } from '@/providers/RobotProvider';
import { useToast } from '@/components/ui/Toast';
import { robotsApi } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * V5.6 PeripheralPanel — single dashboard card for the D1 R32 peripheral hub:
 *
 *   ┌── Còi đèn cảnh báo ──────────────────────────────────┐
 *   │  [light icon]  Trạng thái: ON       [ON] [OFF]        │
 *   │  Watchdog 5 s tự tắt nếu PWA mất kết nối               │
 *   └────────────────────────────────────────────────────────┘
 *   ┌── Môi trường ─────────────────────────────────────────┐
 *   │  Nhiệt độ:  30.3 °C       Độ ẩm: 95 %                  │
 *   │  Cảm biến DHT11 trên D1 R32                            │
 *   └────────────────────────────────────────────────────────┘
 *   ┌── Trạng thái hub ─────────────────────────────────────┐
 *   │  fw v2.0   heap 304 KB   last seen 1 s trước           │
 *   └────────────────────────────────────────────────────────┘
 *
 * Reads state from `AlarmProvider.peripherals` (push'ed via Socket.IO) and
 * sends control commands through `robotsApi.peripheralCommand`. No local
 * state mirror — the source of truth is always the latest Pi push, so a
 * toggle that fails silently won't leave the UI lying about the relay state.
 */
export function PeripheralPanel() {
  const { peripherals } = useAlarmContext();
  const { selectedRobot } = useRobotContext();
  const { addToast } = useToast();
  const { sendNavCommand } = useMQTT();
  const [busy, setBusy] = useState<'on' | 'off' | 'toggle' | 'test' | null>(null);

  const robotId = selectedRobot?.id ?? null;

  // V5.15c15 (2026-05-27): main-lamp daily auto-on schedule. Times are
  // "HH:MM" 24-hour. We load the persisted value from /robots/:id/config
  // once and keep a local form mirror so the operator can edit before
  // hitting Save.
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedStart, setSchedStart] = useState('18:00');
  const [schedEnd, setSchedEnd] = useState('06:00');
  const [schedBusy, setSchedBusy] = useState(false);
  const [schedLoaded, setSchedLoaded] = useState(false);

  useEffect(() => {
    if (!robotId || schedLoaded) return;
    let cancelled = false;
    robotsApi
      .getConfig(robotId)
      .then((cfg) => {
        if (cancelled || !cfg) return;
        setSchedEnabled(Boolean(cfg.mainLightScheduleEnabled));
        if (cfg.mainLightScheduleStart) setSchedStart(cfg.mainLightScheduleStart);
        if (cfg.mainLightScheduleEnd) setSchedEnd(cfg.mainLightScheduleEnd);
        setSchedLoaded(true);
      })
      .catch(() => {
        /* swallow — UI just stays at defaults */
      });
    return () => {
      cancelled = true;
    };
  }, [robotId, schedLoaded]);

  const saveSchedule = useCallback(async () => {
    if (!robotId) return;
    setSchedBusy(true);
    try {
      const res = await robotsApi.updateLightSchedule(robotId, {
        enabled: schedEnabled,
        start: schedStart,
        end: schedEnd,
      });
      if (res?.ok) {
        addToast({
          type: 'success',
          title: schedEnabled ? 'Đã lưu lịch trình' : 'Đã tắt lịch trình',
          message: schedEnabled
            ? `Bật đèn chính ${schedStart} → tắt ${schedEnd} hằng ngày`
            : 'Đèn chính không tự bật theo giờ nữa',
        });
      } else {
        addToast({
          type: 'error',
          title: 'Lưu lịch trình thất bại',
          message: 'Vui lòng thử lại',
        });
      }
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Lưu lịch trình thất bại',
        message: err?.message ?? 'Lỗi không xác định',
      });
    } finally {
      setSchedBusy(false);
    }
  }, [robotId, schedEnabled, schedStart, schedEnd, addToast]);

  const watchdogArmed = Boolean(peripherals?.watchdog_armed);
  const connected = Boolean(peripherals?.connected);
  const tempC = peripherals?.temperature_c ?? null;
  const humi = peripherals?.humidity_pct ?? null;
  const dhtOff = Boolean(peripherals?.dht_disabled);

  // V5.15c18 (2026-05-27): intent lock for the relay button. The user
  // reported the relay UI "đóng mở liên tục" — pressing TẮT immediately
  // followed by a stale Pi state push (relay=true) reverted the toggle.
  // We now hold the operator's last intent for 3 s and only release it
  // once the Pi confirms a state that matches, OR the timeout expires.
  // Same trick the MQTTProvider uses for navMode (`intentUntilRef`).
  const [intentRelay, setIntentRelay] = useState<boolean | null>(null);
  const intentUntilRef = useRef<number>(0);
  useEffect(() => {
    if (intentRelay === null) return;
    // Confirmed by server → release intent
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

  // Show optimistic state while intent is live; otherwise mirror Pi exactly.
  const relayOn = intentRelay !== null ? intentRelay : Boolean(peripherals?.relay);

  const sendRelay = useCallback(
    async (state: 'on' | 'off' | 'toggle' | 'test') => {
      if (!robotId) return;
      // Lock UI to user's intent for 3 s so the button doesn't flicker
      // back while the Pi command round-trips through broker → Pi →
      // MCU → broker → backend → Socket.IO.
      if (state === 'on' || state === 'off') {
        setIntentRelay(state === 'on');
        intentUntilRef.current = Date.now() + 3000;
      }
      setBusy(state);
      try {
        const res = await robotsApi.peripheralCommand(robotId, {
          action: 'relay',
          state,
        });
        if (!res?.ok) {
          // Failed to send → release the optimistic intent immediately
          // so the UI doesn't lie to the operator.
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
        setBusy(null);
      }
    },
    [robotId, addToast],
  );

  const lastSeenText = useMemo(() => {
    if (!peripherals?.last_seen_ms) return '—';
    const dt = Date.now() - peripherals.last_seen_ms;
    if (dt < 0) return 'vừa xong';
    if (dt < 5_000) return 'vừa xong';
    if (dt < 60_000) return `${Math.floor(dt / 1000)} s trước`;
    if (dt < 3_600_000) return `${Math.floor(dt / 60_000)} phút trước`;
    return `${Math.floor(dt / 3_600_000)} giờ trước`;
  }, [peripherals?.last_seen_ms]);

  // No peripheral data yet — empty placeholder rather than misleading values.
  if (!peripherals) {
    return (
      <div className="rounded-xl border border-dark-border bg-dark-card p-4 space-y-2">
        <div className="flex items-center gap-2 text-dark-muted">
          <Cpu className="w-4 h-4" />
          <span className="text-sm">Hub ngoại vi</span>
        </div>
        <p className="text-xs text-dark-muted">
          Chưa nhận dữ liệu từ board phụ kiện. Kiểm tra cáp USB CH340G và udev
          symlink <code>/dev/kpatrol-periph</code>.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* ── Còi đèn cảnh báo ─────────────────────────────────── */}
      <div className={cn(
        'rounded-xl border p-4 transition-colors',
        relayOn ? 'border-amber-400/60 bg-amber-500/10' : 'border-dark-border bg-dark-card',
      )}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={cn(
              'w-10 h-10 rounded-full flex items-center justify-center',
              relayOn ? 'bg-amber-500/30 text-amber-300' : 'bg-dark-surface text-dark-muted',
            )}>
              {relayOn ? <Bell className="w-5 h-5" /> : <BellOff className="w-5 h-5" />}
            </div>
            <div>
              <p className="text-sm font-semibold text-dark-text">Còi đèn cảnh báo</p>
              <p className="text-xs text-dark-muted">
                {relayOn ? (
                  <span className="text-amber-300 font-medium">ĐANG BẬT — đèn 12V + còi</span>
                ) : (
                  'Tắt'
                )}
                {watchdogArmed && (
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">
                    Tự tắt sau 5s
                  </span>
                )}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!connected || busy !== null}
              onClick={() => sendRelay('on')}
              className={cn(
                'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium',
                'border transition-colors min-h-[36px]',
                relayOn
                  ? 'bg-amber-500 text-white border-amber-500'
                  : 'bg-dark-surface text-dark-text border-dark-border hover:bg-dark-border',
                (!connected || busy !== null) && 'opacity-50 cursor-not-allowed',
              )}
            >
              {busy === 'on' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Power className="w-3 h-3" />}
              BẬT
            </button>
            <button
              type="button"
              disabled={!connected || busy !== null}
              onClick={async () => {
                // V5.15c14 (2026-05-26): silence the WHOLE alarm chain, not
                // just the periph hub relay. clear_emergency fires the Pi's
                // AlertActuator.clear() which:
                //  • resets the internal light/buzzer state machine, so
                //    the next fire/person rule fire actually re-emits
                //  • sends LP:OFF + BUZZ:OFF to the S3 motor
                //  • releases the D1 R32 relay (via periph_relay hook)
                // Without this, pressing TẮT only flipped the relay off —
                // S3 kept beeping/blinking on the latched SOS pattern
                // because actuator state was still 'buzzer=ALARM'.
                sendNavCommand('MANUAL', { action: 'clear_emergency' });
                await sendRelay('off');
              }}
              className={cn(
                'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium',
                'border transition-colors min-h-[36px]',
                !relayOn
                  ? 'bg-dark-border text-dark-text border-dark-border'
                  : 'bg-dark-surface text-dark-text border-dark-border hover:bg-dark-border',
                (!connected || busy !== null) && 'opacity-50 cursor-not-allowed',
              )}
            >
              {busy === 'off' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Power className="w-3 h-3" />}
              TẮT
            </button>
          </div>
        </div>
        {!connected && (
          <div className="mt-3 flex items-center gap-2 text-xs text-status-error">
            <ShieldAlert className="w-3.5 h-3.5" />
            Board phụ kiện đang offline — không gửi lệnh được.
          </div>
        )}
      </div>

      {/* ── Lịch trình bật đèn chính (V5.15c15) ──────────────── */}
      <div className="rounded-xl border border-dark-border bg-dark-card p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-300" />
            <span className="text-sm font-semibold text-dark-text">
              Hẹn giờ tự động bật đèn chính
            </span>
          </div>
          <label className="inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              className="sr-only peer"
              checked={schedEnabled}
              onChange={(e) => setSchedEnabled(e.target.checked)}
            />
            <div className="w-9 h-5 bg-dark-border rounded-full peer peer-checked:bg-amber-500 transition-colors after:content-[''] after:absolute after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all relative after:left-0.5 after:top-0.5 peer-checked:after:translate-x-4" />
          </label>
        </div>
        <p className="text-xs text-dark-muted mb-3 flex items-center gap-1.5">
          <Lightbulb className="w-3.5 h-3.5" />
          Pi kiểm tra giờ hệ thống mỗi 10 giây và tự bật/tắt đèn 12 V theo khung này.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-dark-muted">Bật lúc</span>
            <input
              type="time"
              value={schedStart}
              onChange={(e) => setSchedStart(e.target.value)}
              disabled={!schedEnabled || schedBusy}
              className="px-3 py-2 rounded-lg bg-dark-surface border border-dark-border text-dark-text text-sm font-mono focus:border-amber-400 focus:outline-none disabled:opacity-50"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-dark-muted">Tắt lúc</span>
            <input
              type="time"
              value={schedEnd}
              onChange={(e) => setSchedEnd(e.target.value)}
              disabled={!schedEnabled || schedBusy}
              className="px-3 py-2 rounded-lg bg-dark-surface border border-dark-border text-dark-text text-sm font-mono focus:border-amber-400 focus:outline-none disabled:opacity-50"
            />
          </label>
        </div>
        <button
          type="button"
          onClick={saveSchedule}
          disabled={schedBusy || !robotId}
          className={cn(
            'mt-3 w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium',
            'bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors',
            (schedBusy || !robotId) && 'opacity-50 cursor-not-allowed',
          )}
        >
          {schedBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clock className="w-4 h-4" />}
          Lưu lịch trình
        </button>
        {schedEnabled && schedStart === schedEnd && (
          <p className="mt-2 text-xs text-rose-300">
            Giờ bật và giờ tắt giống nhau — lịch trình sẽ không kích hoạt.
          </p>
        )}
      </div>

      {/* ── Cảm biến môi trường (DHT11) ──────────────────────── */}
      <div className="rounded-xl border border-dark-border bg-dark-card p-4">
        <div className="flex items-center gap-2 mb-3">
          <Thermometer className="w-4 h-4 text-cyan-300" />
          <span className="text-sm font-semibold text-dark-text">Môi trường</span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex items-center gap-2 p-2 rounded-lg bg-dark-surface">
            <Thermometer className="w-4 h-4 text-amber-300" />
            <div>
              <p className="text-[10px] uppercase tracking-wider text-dark-muted">Nhiệt độ</p>
              <p className="text-base font-semibold text-dark-text">
                {dhtOff ? <span className="text-status-error text-sm">Sensor lỗi</span> :
                  tempC !== null ? `${tempC.toFixed(1)}°C` : '—'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 p-2 rounded-lg bg-dark-surface">
            <Droplets className="w-4 h-4 text-blue-300" />
            <div>
              <p className="text-[10px] uppercase tracking-wider text-dark-muted">Độ ẩm</p>
              <p className="text-base font-semibold text-dark-text">
                {dhtOff ? <span className="text-status-error text-sm">—</span> :
                  humi !== null ? `${Math.round(humi)}%` : '—'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ── Trạng thái hub ────────────────────────────────────── */}
      <div className="rounded-xl border border-dark-border bg-dark-card p-4">
        <div className="flex items-center gap-2 mb-2">
          <Cpu className="w-4 h-4 text-kpatrol-400" />
          <span className="text-sm font-semibold text-dark-text">Hub ngoại vi</span>
          <span className={cn(
            'ml-auto text-[10px] px-1.5 py-0.5 rounded-full font-medium',
            connected
              ? 'bg-status-success/20 text-status-success'
              : 'bg-status-error/20 text-status-error',
          )}>
            {connected ? 'ONLINE' : 'OFFLINE'}
          </span>
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          <dt className="text-dark-muted">Firmware</dt>
          <dd className="text-dark-text font-mono">{peripherals.fw_version || '—'}</dd>
          <dt className="text-dark-muted">Free heap</dt>
          <dd className="text-dark-text font-mono">
            {peripherals.free_heap ? `${Math.round(peripherals.free_heap / 1024)} KB` : '—'}
          </dd>
          <dt className="text-dark-muted">Relay polarity</dt>
          <dd className="text-dark-text font-mono">{peripherals.relay_polarity || '—'}</dd>
          <dt className="text-dark-muted">Last seen</dt>
          <dd className="text-dark-text">{lastSeenText}</dd>
        </dl>
      </div>
    </div>
  );
}
