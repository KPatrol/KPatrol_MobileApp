'use client';

/**
 * Always-visible "Dừng tự hành" floating button.
 *
 * Lives at the top-level shell so the operator can abort an autonomous
 * mode from ANY view — Dashboard, Camera, Bản đồ, Cảnh báo, etc. The
 * previous design only exposed CANCEL inside ControlView's auto-nav
 * banner; if a long-running line-follow started while the operator
 * was on a different tab, the only way to abort was to refresh the
 * whole page so the navStatus subscription re-hydrated ControlView's
 * CANCEL banner.
 *
 * Hidden whenever navMode is "MANUAL" (or the default "MANUAL" fallback).
 * Click → sendNavCommand("MANUAL") — provider-level intent lock then
 * holds the optimistic state for 2 s so the FAB hides immediately
 * without snap-back from a stale Pi broadcast.
 */
import { Navigation, Square } from 'lucide-react';
import { useMQTT } from '@/providers/MQTTProvider';

const MODE_LABEL_VI: Record<string, string> = {
  AUTO_LINE_FOLLOW:   'Bám line',
  AUTO_FREE_COVERAGE: 'Phủ vùng',
  AUTO_GPS_WAYPOINT:  'Lộ trình GPS',
  EMERGENCY:          'Khẩn cấp',
};

export function GlobalAutoCancelFAB() {
  const { navMode, sendNavCommand, sendGpsRoute, sendCommand, isConnected } = useMQTT();
  const active = !!navMode && navMode !== 'MANUAL';
  if (!active) return null;

  const label = MODE_LABEL_VI[navMode] ?? navMode;

  // V5.15c11 (2026-05-26): the old implementation only sent
  // sendNavCommand('MANUAL'), which is necessary but NOT sufficient:
  //   - In AUTO_GPS_WAYPOINT, the Pi's GPS sequencer is a separate task —
  //     it keeps publishing waypoint commands until it receives
  //     `gps_route:stop`. Without that, the robot still moves toward the
  //     next point even though navMode flipped to MANUAL in the UI.
  //   - The motor controller buffer also holds the last F/L/R command for
  //     ~200ms; pushing 'S' immediately halts wheels instead of waiting
  //     for the Pi to issue its own stop after the FSM transitions.
  // So we now fire all three commands back-to-back, in this order:
  //   1. `gps_route:stop` (idempotent for non-GPS modes, so always safe)
  //   2. `S` motor stop (immediate hardware halt)
  //   3. `MANUAL` nav mode (FSM transition + provider intent lock)
  const handleStop = () => {
    if (navMode === 'AUTO_GPS_WAYPOINT') sendGpsRoute('stop');
    sendCommand('S');
    sendNavCommand('MANUAL');
  };

  return (
    <div className="fixed inset-x-0 bottom-6 z-[9000] flex justify-center pointer-events-none">
      <div className="pointer-events-auto flex items-center gap-3 px-3 py-2 rounded-2xl bg-slate-900/90 ring-1 ring-amber-500/50 shadow-[0_0_24px_rgba(245,158,11,0.45)] backdrop-blur-md">
        <div className="flex items-center gap-2 px-2">
          <Navigation className="w-4 h-4 text-amber-300 animate-pulse" />
          <span className="text-xs sm:text-sm font-bold uppercase tracking-wider text-amber-200">
            Tự hành: {label}
          </span>
        </div>
        <button
          type="button"
          disabled={!isConnected}
          onClick={handleStop}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-500/85 text-white text-xs sm:text-sm font-black uppercase tracking-wider ring-1 ring-red-400/80 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed transition"
          title="Dừng chế độ tự hành"
        >
          <Square className="w-3.5 h-3.5" />
          Dừng tự hành
        </button>
      </div>
    </div>
  );
}
