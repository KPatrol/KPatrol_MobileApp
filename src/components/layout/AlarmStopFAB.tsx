'use client';

/**
 * V5.15c17 (2026-05-27): always-visible "TẮT CẢNH BÁO" floating button.
 *
 * Whenever any alarm output is currently asserted — the warning light
 * (S3 relay GPIO 38), the buzzer pattern (S3 BUZZER_PIN), OR the D1 R32
 * peripheral hub relay (12 V automotive lamp + horn) — this FAB surfaces
 * a single tap that silences ALL of them.
 *
 * The operator was previously stuck hunting for separate Tắt buttons on
 * the Cảnh báo còi/đèn page; during an active fire alert the relay would
 * keep clicking + the horn would keep sounding and they couldn't reach
 * the right control fast enough. One global red banner-button avoids
 * that scramble.
 *
 * Wire chain on tap:
 *   1. sendNavCommand('MANUAL', { action: 'clear_emergency' })
 *        → AlertActuator.clear() on the Pi: resets internal state,
 *          enqueues LP:OFF + BUZZ:OFF to the S3 motor, releases the
 *          D1 R32 relay via the periph_relay hook.
 *   2. robotsApi.peripheralCommand(robotId, { action: 'relay', state: 'off' })
 *        → backend → MQTT → D1 R32 RELAY:OFF as belt-and-braces in case
 *          the actuator was never engaged (manual override path).
 */
import { useState } from 'react';
import { BellOff, Loader2 } from 'lucide-react';
import { useAuthContext } from '@/providers/AuthProvider';
import { useMQTT } from '@/providers/MQTTProvider';
import { useAlarmContext } from '@/providers/AlarmProvider';
import { useRobotContext } from '@/providers/RobotProvider';
import { robotsApi } from '@/lib/api';

export function AlarmStopFAB() {
  // V5.15c17/c19: skip ALL downstream provider reads until the operator is
  // logged in. Must call useAuthContext (shared state) — NOT useAuth (hook
  // that creates its own state). useAuth here spawned a parallel auth
  // instance with its own initAuth + 401 handler, racing the real
  // AuthProvider and occasionally firing logout() → window.location.href,
  // which is exactly the "restart loop" the operator was seeing on login.
  const { isAuthenticated } = useAuthContext();
  if (!isAuthenticated) return null;
  return <AlarmStopFABInner />;
}

function AlarmStopFABInner() {
  const { lightState, buzzerPattern, lightPattern, sendNavCommand, isConnected } = useMQTT();
  const { peripherals } = useAlarmContext();
  const { selectedRobot } = useRobotContext();
  const [busy, setBusy] = useState(false);

  const periphRelayOn = Boolean(peripherals?.relay);
  const buzzerOn = buzzerPattern !== 'OFF';
  const lightPatternOn = lightPattern !== 'OFF';
  const active = lightState || buzzerOn || lightPatternOn || periphRelayOn;
  if (!active) return null;

  const robotId = selectedRobot?.id ?? null;

  const handleStopAll = async () => {
    setBusy(true);
    try {
      sendNavCommand('MANUAL', { action: 'clear_emergency' });
      if (robotId) {
        try {
          await robotsApi.peripheralCommand(robotId, { action: 'relay', state: 'off' });
        } catch {
          /* belt-and-braces — actuator.clear() already released the relay */
        }
      }
    } finally {
      // Keep the spinner brief — actuator.clear() round-trip < 200 ms.
      setTimeout(() => setBusy(false), 600);
    }
  };

  return (
    <div className="fixed inset-x-0 bottom-20 z-[9000] flex justify-center pointer-events-none px-4">
      <button
        type="button"
        disabled={!isConnected || busy}
        onClick={handleStopAll}
        title="Tắt toàn bộ đèn + còi cảnh báo"
        className="pointer-events-auto inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-red-600 hover:bg-red-500 text-white text-base font-black uppercase tracking-wider ring-2 ring-red-300/60 shadow-[0_0_32px_rgba(239,68,68,0.55)] backdrop-blur-md transition-all animate-pulse disabled:opacity-40 disabled:cursor-not-allowed disabled:animate-none"
      >
        {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <BellOff className="w-5 h-5" />}
        Tắt cảnh báo
      </button>
    </div>
  );
}
