'use client';

import { useRef, useState, useCallback, useEffect, memo } from 'react';
import { useRobotStore } from '@/store/robotStore';
import { useMQTT, useRobotControl } from '@/providers/MQTTProvider';
import { useAppMode } from '@/providers/AppModeProvider';
import { cn } from '@/lib/utils';
import { MotorPosition, SafetyStatus, SafetyZone } from '@/lib/mqtt-config';
import { STREAM_CONFIG, appendStreamToken } from '@/lib/stream-config';
import { useStreamToken } from '@/hooks/useStreamToken';
import { useRobotContext } from '@/providers/RobotProvider';
import { 
  StopCircle, 
  RotateCcw, 
  RotateCw,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Gamepad2,
  Gauge,
  Navigation,
  Crosshair,
  Wifi,
  Cpu,
  Circle,
  Lightbulb,
  AlertTriangle,
  Sun,
  Activity,
  Video,
  VideoOff,
  X,
  Maximize2,
  Minimize2,
  Shield,
  ShieldOff,
  Radio,
  RefreshCw,
  Sparkles,
  GripHorizontal,
  Move,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { PeripheralRail } from '@/components/dashboard/PeripheralRail';

type ControlMode = 'joystick' | 'dpad';

export function ControlView() {
  const [controlMode, setControlMode] = useState<ControlMode>('joystick');
  const [speedLevel, setSpeedLevel] = useState(60); // Default 60% = ~150/255
  const [showCamera, setShowCamera] = useState(false);
  const [cameraExpanded, setCameraExpanded] = useState(false);
  const { speed, joystickX, joystickY, stopAll } = useRobotStore();
  const { isConnected, isRobotOnline, isMotorControllerOnline, isEncoderReaderOnline, safetyEnabled, toggleSafety, sendNavCommand, navStatus, safetyStatus, navMode } = useMQTT();
  const robotControl = useRobotControl();
  const { isDev } = useAppMode();
  // V5.15c4: navMode now comes from MQTTProvider (shared across all
  // views), not a local useState that resets every view switch.
  
  // Convert speed level (0-100) to motor speed (0-255)
  const motorSpeed = Math.round((speedLevel / 100) * 255);
  
  // Update MQTT speed when slider changes
  useEffect(() => {
    robotControl.setSpeed(motorSpeed);
  }, [motorSpeed]);
  
  // Handle emergency stop — send MANUAL via the provider's setNavMode
  // so the shared nav state (+ intent lock) updates everywhere at once.
  const handleEmergencyStop = useCallback(() => {
    robotControl.emergencyStop();
    stopAll();
    sendNavCommand('MANUAL');
  }, [robotControl, stopAll, sendNavCommand]);

  // V5.15c4: handleNavMode now defers everything to the provider, which
  // owns navMode + the 2s intent lock. Keeping the optimistic update in
  // the provider means it survives view switches — the old local
  // useState reset on every remount, so cancelling LF then navigating
  // away and back made the button reappear.
  const handleNavMode = useCallback((mode: string) => {
    sendNavCommand(mode, { speed: speedLevel });
  }, [sendNavCommand, speedLevel]);

  // V5.15c5: scripted demo patrol. Sends a deterministic sequence of
  // F / R / L / S commands (the same path the joystick uses) so the
  // operator can show off autonomy *without* depending on the camera
  // line-follower pipeline. Every step is a single MQTT publish — no
  // BEV, no PD, no perception — which makes it bullet-proof for demo
  // floors. Timeouts are tracked in a ref so a second press stops the
  // demo cleanly instead of stacking sequences.
  const demoTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [demoActive, setDemoActive] = useState(false);

  // Stable refs so the cancel + run helpers don't recreate every render
  // (which was causing the unmount-cleanup useEffect below to loop and
  // trip React error #185 — too many re-renders).
  const robotControlRef = useRef(robotControl);
  useEffect(() => { robotControlRef.current = robotControl; });
  const demoActiveRef = useRef(demoActive);
  useEffect(() => { demoActiveRef.current = demoActive; });

  const cancelDemo = useCallback(() => {
    demoTimersRef.current.forEach(clearTimeout);
    demoTimersRef.current = [];
    setDemoActive(false);
    robotControlRef.current.stop();
  }, []);

  const runDemo = useCallback(() => {
    if (demoActiveRef.current) {
      cancelDemo();
      return;
    }
    setDemoActive(true);
    // V5.15c11 (2026-05-26): square trajectory — 4 forward segments at 5s
    // each + 4 right turns @ ~90°. Replaces the older Z-shaped 2s sequence
    // so the autonomy demo traces a clean closed loop and ends back at the
    // start point. Each leg uses joystick-grade speeds (200 fwd / 180 rot)
    // already verified on the demo floor.
    type Step = { at: number; cmd: 'F' | 'B' | 'L' | 'R' | 'S'; spd: number };
    const LEG_MS = 5000;   // forward each side: 5 s
    const TURN_MS = 1000;  // right turn ~90°: 1 s @ PWM 180
    const SETTLE = 500;    // stop settle between forward and turn
    const sideTotal = LEG_MS + SETTLE + TURN_MS + SETTLE; // 7000 ms per side
    const steps: Step[] = [];
    for (let i = 0; i < 4; i += 1) {
      const t0 = i * sideTotal;
      steps.push({ at: t0,                                   cmd: 'F', spd: 200 });
      steps.push({ at: t0 + LEG_MS,                          cmd: 'S', spd: 0   });
      steps.push({ at: t0 + LEG_MS + SETTLE,                 cmd: 'R', spd: 180 });
      steps.push({ at: t0 + LEG_MS + SETTLE + TURN_MS,       cmd: 'S', spd: 0   });
    }
    const totalMs = 4 * sideTotal; // 28 000 ms total square traverse
    steps.forEach(({ at, cmd, spd }) => {
      const t = setTimeout(() => {
        const rc = robotControlRef.current;
        switch (cmd) {
          case 'F': rc.forward(spd);     break;
          case 'B': rc.backward(spd);    break;
          case 'L': rc.rotateLeft(spd);  break;
          case 'R': rc.rotateRight(spd); break;
          case 'S': rc.stop();           break;
        }
      }, at);
      demoTimersRef.current.push(t);
    });
    // Final cleanup tick — flips the toggle button label back to "Demo".
    const cleanup = setTimeout(() => {
      demoTimersRef.current = [];
      setDemoActive(false);
    }, totalMs + 500);
    demoTimersRef.current.push(cleanup);
  }, [cancelDemo]);

  // Tear down the demo on unmount only (empty deps). Earlier we passed
  // `[cancelDemo]` here, but a fresh-instance cancelDemo on every render
  // caused the cleanup to fire on every render → setDemoActive(false)
  // → re-render → cleanup again → React error #185 ("too many
  // re-renders"). cancelDemo now uses stable refs so it's safe.
  useEffect(() => {
    return () => {
      demoTimersRef.current.forEach(clearTimeout);
      demoTimersRef.current = [];
    };
  }, []);

  const navActive = navMode !== 'MANUAL';

  return (
    <div className="md:h-full flex flex-col gap-2 md:gap-3 md:min-h-0">
      {/* ──────────── COCKPIT HEADER ──────────── */}
      <CockpitHeader
        isDev={isDev}
        isConnected={isConnected}
        isRobotOnline={isRobotOnline}
        isMotorControllerOnline={isMotorControllerOnline}
        isEncoderReaderOnline={isEncoderReaderOnline}
        controlMode={controlMode}
        motorSpeed={motorSpeed}
        safetyStatus={safetyStatus}
        onEStop={handleEmergencyStop}
      />

      {/* Camera Panel — top position when toggled */}
      {showCamera && (
        <CameraPanel
          expanded={cameraExpanded}
          onToggleExpand={() => setCameraExpanded(!cameraExpanded)}
          onClose={() => setShowCamera(false)}
        />
      )}

      {/* Auto-nav active banner */}
      {navActive && (
        <div className="shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-gradient-to-r from-kpatrol-500/15 via-cyan-500/10 to-transparent ring-1 ring-kpatrol-500/30">
          <Navigation className="w-3.5 h-3.5 text-kpatrol-300 animate-pulse" />
          <span className="text-xs font-semibold text-kpatrol-200">
            {navMode === 'AUTO_GPS_WAYPOINT' ? 'GPS waypoint'
              : navMode === 'AUTO_LINE_FOLLOW' ? 'Bám line'
              : navMode === 'AUTO_FREE_COVERAGE' ? 'Phủ vùng'
              : navMode === 'EMERGENCY' ? 'Dừng khẩn cấp'
              : navMode}
          </span>
          {navMode === 'AUTO_GPS_WAYPOINT' && navStatus?.distance_remaining_m !== undefined && (
            <span className="text-[10px] text-kpatrol-300 font-mono ml-auto">
              {navStatus.distance_remaining_m.toFixed(1)}m
            </span>
          )}
          <button
            onClick={() => handleNavMode('MANUAL')}
            className="px-2 py-0.5 bg-red-500/20 text-red-300 text-[10px] font-black rounded-md ring-1 ring-red-500/40 hover:bg-red-500/30"
          >
            CANCEL
          </button>
        </div>
      )}

      {/* ──────────── MAIN GRID: Power Ring | Side Rail ──────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(400px,1fr)] gap-3 md:gap-4 lg:flex-1 lg:min-h-0">

        {/* ── LEFT: Cockpit center stage ── */}
        <div className="flex flex-col gap-3 lg:min-h-0">
          <PowerRingControl
            controlMode={controlMode}
            onModeChange={setControlMode}
            speedLevel={speedLevel}
            onSpeedChange={setSpeedLevel}
            joystickX={joystickX}
            joystickY={joystickY}
            speed={speed}
          />
          <MotorStrip />
        </div>

        {/* ── RIGHT: HUD rail — balanced with flex-1 distribution ── */}
        <div className="flex flex-col gap-3 lg:min-h-0">
          <AttitudeHUD />
          {/* V5.6: D1 R32 peripheral hub — relay toggle + DHT11 readout. */}
          <PeripheralRail />
          <DirectionalSafetyMini />
          <ActionsRail
            navMode={navMode}
            onNavMode={handleNavMode}
            lightState={robotControl.lightState}
            mainLightState={robotControl.mainLightState}
            toggleLight={robotControl.toggleLight}
            toggleMainLight={robotControl.toggleMainLight}
            showCamera={showCamera}
            onToggleCamera={() => setShowCamera(!showCamera)}
            safetyEnabled={safetyEnabled}
            onToggleSafety={toggleSafety}
            isRobotOnline={isRobotOnline}
            isConnected={isConnected}
            demoActive={demoActive}
            onDemoToggle={runDemo}
          />
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// COCKPIT REDESIGN COMPONENTS
// ═══════════════════════════════════════════════════════════════

// Derive a trustworthy {zone, minMm} pair from the raw safety payload.
// Skips lanes whose raw reading is the no-echo sentinel or below the physical
// floor (see MIN_VALID_TOF_MM below) — i.e. the same filter the radar lanes
// use, so the header badge can't claim "DANGER 1mm" while the radar shows
// every lane as OFFLINE.
function deriveFilteredSafety(
  safetyStatus: ReturnType<typeof useMQTT>['safetyStatus']
): { zone: SafetyZone; minMm: number | null } {
  if (!safetyStatus) return { zone: 'safe', minMm: null };
  const tof = safetyStatus.tof;
  const thresholds = safetyStatus.thresholds;
  const ZONE_RANK = { safe: 0, slow: 1, caution: 2, danger: 3 } as const;
  const FLOOR = 25;
  const NO_ECHO = 9999;
  const keys: Array<'front' | 'front_left' | 'front_right' | 'left' | 'right' | 'back'> = [
    'front', 'front_left', 'front_right', 'left', 'right', 'back',
  ];
  let minMm: number | null = null;
  let zone: SafetyZone = 'safe';
  for (const k of keys) {
    const raw = tof?.[k];
    if (typeof raw !== 'number') continue;
    if (raw === NO_ECHO) continue;
    if (raw <= 0 || raw < FLOOR) continue;
    if (minMm === null || raw < minMm) minMm = raw;
    if (thresholds) {
      let z: SafetyZone = 'safe';
      if (raw < thresholds.danger) z = 'danger';
      else if (raw < thresholds.caution) z = 'caution';
      else if (raw < thresholds.slow) z = 'slow';
      if (ZONE_RANK[z] > ZONE_RANK[zone]) zone = z;
    }
  }
  return { zone, minMm };
}

// ── CockpitHeader: status pulse + dev badges + safety zone + ESTOP ──
function CockpitHeader({
  isDev, isConnected, isRobotOnline,
  isMotorControllerOnline, isEncoderReaderOnline,
  controlMode, motorSpeed, safetyStatus, onEStop,
}: {
  isDev: boolean;
  isConnected: boolean;
  isRobotOnline: boolean;
  isMotorControllerOnline: boolean;
  isEncoderReaderOnline: boolean;
  controlMode: ControlMode;
  motorSpeed: number;
  safetyStatus: ReturnType<typeof useMQTT>['safetyStatus'];
  onEStop: () => void;
}) {
  const { zone: filteredZone, minMm: filteredMinMm } = deriveFilteredSafety(safetyStatus);
  const isDanger = filteredZone === 'danger';
  const zonePalette = {
    safe:    { bg: 'bg-emerald-500/15', text: 'text-emerald-300', ring: 'ring-emerald-500/40' },
    slow:    { bg: 'bg-yellow-500/15',  text: 'text-yellow-300',  ring: 'ring-yellow-500/40' },
    caution: { bg: 'bg-orange-500/15',  text: 'text-orange-300',  ring: 'ring-orange-500/40' },
    danger:  { bg: 'bg-red-500/20',     text: 'text-red-300',     ring: 'ring-red-500/40' },
  };
  const zoneStyle = zonePalette[filteredZone];

  return (
    <div className="relative shrink-0 rounded-2xl border border-slate-700/40 bg-gradient-to-r from-slate-900/80 via-slate-900/60 to-slate-900/80 backdrop-blur-md overflow-hidden shadow-lg">
      {/* Top scanline */}
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/60 to-transparent" />

      <div className="flex items-center justify-between px-2 sm:px-3 py-1.5 sm:py-2 gap-1.5 sm:gap-2">
        {/* Identity + status */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <div className="relative shrink-0">
            <div className="p-1.5 sm:p-2 bg-gradient-to-br from-kpatrol-500/30 to-kpatrol-700/10 rounded-lg sm:rounded-xl ring-1 ring-kpatrol-500/40">
              <Gamepad2 className="w-4 h-4 sm:w-5 sm:h-5 text-kpatrol-300" />
            </div>
            <span className={cn(
              'absolute -top-0.5 -right-0.5 w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full ring-2 ring-slate-900',
              isRobotOnline ? 'bg-emerald-400 animate-pulse' : 'bg-red-500'
            )} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[13px] sm:text-sm md:text-base font-black text-white tracking-wider leading-tight uppercase truncate">Điều khiển</h2>
            <p className="text-[9px] sm:text-[10px] text-slate-400 uppercase tracking-wider truncate">
              <span className="hidden xs:inline">{controlMode === 'joystick' ? 'Chế độ joystick' : 'Chế độ D-Pad'}</span>
              <span className="xs:hidden">{controlMode === 'joystick' ? 'Joystick' : 'D-Pad'}</span>
              <span className="mx-1 text-slate-600">·</span>
              <span className={cn('font-bold', isRobotOnline ? 'text-emerald-400' : 'text-red-400')}>
                {isRobotOnline ? 'Trực tuyến' : 'Mất kết nối'}
              </span>
            </p>
          </div>
        </div>

        {/* Dev badges */}
        {isDev && (
          <div className="hidden md:flex items-center gap-1">
            {[
              { label: 'MQTT', on: isConnected, icon: <Wifi className="w-3 h-3" /> },
              { label: 'S3',   on: isMotorControllerOnline, icon: <Cpu className="w-3 h-3" /> },
              { label: 'Enc',  on: isEncoderReaderOnline,   icon: <Circle className="w-3 h-3" /> },
            ].map((b) => (
              <div key={b.label} className={cn(
                'flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono ring-1',
                b.on ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30' : 'bg-red-500/15 text-red-300 ring-red-500/30'
              )}>
                {b.icon}
                {b.label}
              </div>
            ))}
            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30 ml-1">
              PWM {motorSpeed}/255
            </span>
          </div>
        )}

        {/* Right: Safety zone + ESTOP */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {safetyStatus && (
            <div className={cn(
              'flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-1 rounded-md sm:rounded-lg text-[9px] sm:text-[10px] font-bold uppercase ring-1',
              zoneStyle.bg, zoneStyle.text, zoneStyle.ring,
              isDanger && 'animate-pulse'
            )}>
              <Shield className="w-3 h-3" />
              <span className="hidden xs:inline">{filteredZone}</span>
              <span className="hidden sm:inline font-mono opacity-70">{filteredMinMm === null ? '—' : `${filteredMinMm}mm`}</span>
            </div>
          )}

          <button
            onClick={onEStop}
            aria-label="Dừng khẩn cấp"
            className="group relative flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 md:px-4 py-1.5 sm:py-2 bg-gradient-to-br from-red-500 to-red-700 hover:from-red-400 hover:to-red-600 active:scale-95 rounded-lg sm:rounded-xl text-white text-[11px] sm:text-xs font-black uppercase tracking-wider transition-all shadow-[0_0_16px_rgba(239,68,68,0.4)] ring-1 ring-red-400/50"
          >
            <span className="absolute inset-0 rounded-lg sm:rounded-xl bg-red-400/20 group-hover:animate-ping" />
            <StopCircle className="relative w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span className="relative">E-Stop</span>
          </button>
        </div>
      </div>
    </div>
  );
}

// ── PowerRingControl: joystick wrapped in animated speed-arc ring ──
function PowerRingControl({
  controlMode, onModeChange, speedLevel, onSpeedChange,
  joystickX, joystickY, speed,
}: {
  controlMode: ControlMode;
  onModeChange: (m: ControlMode) => void;
  speedLevel: number;
  onSpeedChange: (n: number) => void;
  joystickX: number;
  joystickY: number;
  speed: number;
}) {
  const intensity = Math.min(1, Math.hypot(joystickX, joystickY));

  // Speed arc geometry: full track 270° starting from -225° (bottom-left)
  // Rotating coords so 0% = bottom-left, 100% = bottom-right
  const RAD = 95;
  const ARC_DEG = 270;
  const arcLen = 2 * Math.PI * RAD;
  const trackDash = (ARC_DEG / 360) * arcLen;
  const speedDash = (speedLevel / 100) * trackDash;

  return (
    <div className="relative min-h-[400px] xs:min-h-[420px] sm:min-h-[480px] md:min-h-[520px] lg:flex-1 lg:min-h-0 rounded-2xl sm:rounded-3xl bg-gradient-to-br from-slate-900/80 via-slate-900/50 to-slate-950/90 border border-kpatrol-500/30 shadow-[0_8px_32px_rgba(0,0,0,0.5)] overflow-hidden flex flex-col">
      {/* Ambient glow — pulses with joystick intensity */}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-300"
        style={{
          background: `radial-gradient(circle at center, rgba(34,211,238,${0.05 + intensity * 0.20}) 0%, transparent 60%)`,
        }}
      />
      {/* Top scanline */}
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/40 to-transparent" />

      {/* Floating mode toggle — segmented pill top-right */}
      <div className="absolute top-2 right-2 sm:top-3 sm:right-3 md:top-4 md:right-4 z-20 flex items-center gap-0.5 p-0.5 sm:p-1 md:p-1.5 bg-slate-950/80 backdrop-blur-md rounded-full ring-1 ring-slate-700/60 shadow-xl">
        <button
          onClick={() => onModeChange('joystick')}
          className={cn(
            'flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 md:px-4 py-1 sm:py-1.5 md:py-2 rounded-full text-[10px] sm:text-xs md:text-sm font-black uppercase tracking-wider transition-all',
            controlMode === 'joystick'
              ? 'bg-gradient-to-r from-kpatrol-500 to-cyan-500 text-white shadow-[0_0_10px_rgba(34,211,238,0.5)]'
              : 'text-slate-400 hover:text-white'
          )}
        >
          <Crosshair className="w-3 h-3 sm:w-3.5 sm:h-3.5 md:w-4 md:h-4" />
          Joy
        </button>
        <button
          onClick={() => onModeChange('dpad')}
          className={cn(
            'flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 md:px-4 py-1 sm:py-1.5 md:py-2 rounded-full text-[10px] sm:text-xs md:text-sm font-black uppercase tracking-wider transition-all',
            controlMode === 'dpad'
              ? 'bg-gradient-to-r from-kpatrol-500 to-cyan-500 text-white shadow-[0_0_10px_rgba(34,211,238,0.5)]'
              : 'text-slate-400 hover:text-white'
          )}
        >
          <Gamepad2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 md:w-4 md:h-4" />
          Pad
        </button>
      </div>

      {/* Top-left badge: speed % readout */}
      <div className="absolute top-2 left-2 sm:top-3 sm:left-3 md:top-4 md:left-4 z-10 flex flex-col items-start">
        <span className="text-[9px] sm:text-[10px] md:text-xs uppercase tracking-widest text-slate-500 leading-none">Tốc độ</span>
        <div className="flex items-baseline gap-0.5">
          <span className="text-3xl sm:text-4xl md:text-5xl font-black text-cyan-300 leading-none tabular-nums">
            {speedLevel}
          </span>
          <span className="text-sm sm:text-base md:text-lg font-bold text-cyan-600">%</span>
        </div>
      </div>

      {/* Center stage — joystick floats inside power-ring SVG */}
      <div className="relative flex-1 flex items-center justify-center min-h-0 px-4 sm:px-6 md:px-10 py-6 sm:py-8 md:py-10">
        <svg
          className="absolute pointer-events-none w-[min(100%,360px)] h-[min(100%,360px)] sm:w-[min(100%,420px)] sm:h-[min(100%,420px)] md:w-[min(100%,480px)] md:h-[min(100%,480px)]"
          viewBox="0 0 200 200"
          preserveAspectRatio="xMidYMid meet"
          style={{ filter: 'drop-shadow(0 0 18px rgba(34,211,238,0.35))', overflow: 'visible' }}
        >
          <defs>
            <linearGradient id="speedArcGrad" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#22d3ee" />
              <stop offset="50%" stopColor="#06b6d4" />
              <stop offset="100%" stopColor="#0ea5e9" />
            </linearGradient>
          </defs>

          {/* Track arc */}
          <circle
            cx="100" cy="100" r={RAD}
            fill="none"
            stroke="rgba(100,116,139,0.18)"
            strokeWidth="3"
            strokeDasharray={`${trackDash} ${arcLen}`}
            strokeLinecap="round"
            transform="rotate(135 100 100)"
          />
          {/* Active speed arc */}
          <circle
            cx="100" cy="100" r={RAD}
            fill="none"
            stroke="url(#speedArcGrad)"
            strokeWidth="4"
            strokeDasharray={`${speedDash} ${arcLen}`}
            strokeLinecap="round"
            transform="rotate(135 100 100)"
            style={{ filter: 'drop-shadow(0 0 6px rgba(34,211,238,0.7))', transition: 'stroke-dasharray 0.2s' }}
          />

          {/* Tick marks at 0/25/50/75/100 */}
          {[0, 25, 50, 75, 100].map((t) => {
            const angle = 135 + (t / 100) * ARC_DEG;
            const rad = (angle * Math.PI) / 180;
            const inner = 88;
            const outer = 100;
            return (
              <line
                key={t}
                x1={100 + Math.cos(rad) * inner}
                y1={100 + Math.sin(rad) * inner}
                x2={100 + Math.cos(rad) * outer}
                y2={100 + Math.sin(rad) * outer}
                stroke={t <= speedLevel ? '#22d3ee' : '#475569'}
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            );
          })}

          {/* Inner intensity pulse — only when joystick is active */}
          {intensity > 0.05 && (
            <circle
              cx="100" cy="100" r="78"
              fill="none"
              stroke="url(#speedArcGrad)"
              strokeWidth="1.5"
              opacity={0.3 + intensity * 0.5}
              style={{ filter: 'drop-shadow(0 0 8px rgba(34,211,238,0.7))' }}
            />
          )}
        </svg>

        {/* Joystick — centered inside power-ring */}
        <div className="relative z-10">
          {controlMode === 'joystick' ? <Joystick /> : <DPad />}
        </div>

        {/* Side rotation buttons (LARGE) — pushed outward + dropped low for thumb reach */}
        <LargeRotationBtn
          dir="left"
          className="absolute left-1 sm:left-3 md:left-6 bottom-[14%] md:bottom-[16%] z-20"
        />
        <LargeRotationBtn
          dir="right"
          className="absolute right-1 sm:right-3 md:right-6 bottom-[14%] md:bottom-[16%] z-20"
        />
      </div>

      {/* Bottom panel: speed slider + telemetry */}
      <div className="relative shrink-0 px-2.5 sm:px-3 md:px-5 pb-2.5 sm:pb-3 md:pb-4 pt-2 md:pt-3 space-y-2 sm:space-y-3 md:space-y-3.5 border-t border-slate-700/30 bg-slate-950/40">
        {/* Speed scrubber */}
        <div className="flex items-center gap-2 sm:gap-2.5 md:gap-3">
          <Gauge className="w-4 h-4 sm:w-5 sm:h-5 md:w-6 md:h-6 text-cyan-400 shrink-0" />
          <input
            type="range"
            min={10} max={100} step={10}
            value={speedLevel}
            onChange={(e) => onSpeedChange(Number(e.target.value))}
            aria-label="Mức tốc độ"
            className="flex-1 h-2 sm:h-2.5 md:h-3 bg-slate-800 rounded-full appearance-none cursor-pointer
              [&::-webkit-slider-thumb]:appearance-none
              [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5
              sm:[&::-webkit-slider-thumb]:w-6 sm:[&::-webkit-slider-thumb]:h-6
              md:[&::-webkit-slider-thumb]:w-7 md:[&::-webkit-slider-thumb]:h-7
              [&::-webkit-slider-thumb]:rounded-full
              [&::-webkit-slider-thumb]:bg-cyan-400
              [&::-webkit-slider-thumb]:shadow-[0_0_12px_rgba(34,211,238,0.7)]
              [&::-webkit-slider-thumb]:cursor-pointer"
          />
        </div>

        {/* Telemetry mini pills */}
        <div className="flex items-center gap-1.5 sm:gap-2 md:gap-3 text-[11px] sm:text-xs md:text-sm">
          <div className="flex-1 flex items-center justify-between gap-1 px-2 sm:px-3 py-1.5 sm:py-2 md:py-2.5 rounded-lg sm:rounded-xl bg-slate-950/60 ring-1 ring-slate-700/40">
            <span className="text-slate-500 font-bold">X</span>
            <span className="font-mono text-slate-300 tabular-nums">{joystickX.toFixed(2)}</span>
          </div>
          <div className="flex-1 flex items-center justify-between gap-1 px-2 sm:px-3 py-1.5 sm:py-2 md:py-2.5 rounded-lg sm:rounded-xl bg-slate-950/60 ring-1 ring-slate-700/40">
            <span className="text-slate-500 font-bold">Y</span>
            <span className="font-mono text-slate-300 tabular-nums">{joystickY.toFixed(2)}</span>
          </div>
          <div className="flex-1 flex items-center justify-between gap-1 px-2 sm:px-3 py-1.5 sm:py-2 md:py-2.5 rounded-lg sm:rounded-xl bg-cyan-500/10 ring-1 ring-cyan-500/30">
            <span className="font-mono text-cyan-300 font-bold tabular-nums">{speed.toFixed(1)}</span>
            <span className="text-cyan-500/80 font-bold">m/s</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── LargeRotationBtn: big thumb-friendly rotation button placed beside the joystick ──
function LargeRotationBtn({ dir, className }: { dir: 'left' | 'right'; className?: string }) {
  const robotControl = useRobotControl();
  const [active, setActive] = useState(false);

  // V5.9: rotation also needs the 150 ms heartbeat — same reason as Joystick
  // and DPad. Without this, a held finger sends one frame and the firmware
  // watchdog stops the motors 241 ms later.
  const HOLD_REPEAT_MS = 150;
  const repeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fireRotate = useCallback(() => {
    if (dir === 'left') robotControl.rotateLeft();
    else robotControl.rotateRight();
  }, [dir, robotControl]);

  const stopRepeat = useCallback(() => {
    if (repeatTimerRef.current) {
      clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => stopRepeat(), [stopRepeat]);

  const start = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(true);
    fireRotate();
    stopRepeat();
    repeatTimerRef.current = setInterval(fireRotate, HOLD_REPEAT_MS);
  };
  const end = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    stopRepeat();
    setActive(false);
    robotControl.stop();
  };

  const Icon = dir === 'left' ? RotateCcw : RotateCw;
  const label = dir === 'left' ? 'Quay trái' : 'Quay phải';

  return (
    <button
      type="button"
      aria-label={label}
      onPointerDown={start}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={(e) => { if (active) end(e); }}
      className={cn(
        'shrink-0 w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-2xl ring-1 flex items-center justify-center select-none touch-none transition-all duration-150 active:scale-95',
        active
          ? 'bg-gradient-to-br from-cyan-400/40 to-blue-600/40 ring-cyan-300 shadow-[0_0_28px_rgba(34,211,238,0.7)] text-white'
          : 'bg-slate-900/70 ring-cyan-500/30 text-cyan-200 shadow-[0_0_14px_rgba(34,211,238,0.22)] hover:ring-cyan-400/60 hover:text-white',
        className
      )}
    >
      <Icon className="w-7 h-7 sm:w-8 sm:h-8 md:w-10 md:h-10" strokeWidth={2.25} />
    </button>
  );
}

// ── AttitudeHUD: ground-robot compass + bubble-level (NOT drone artificial horizon) ──
// Designed for a wheeled patrol robot: heading dominates, pitch/roll shown as a
// 2-axis bubble for terrain-tilt awareness. The pretend-aircraft sky/ground
// horizon was removed — it conveys nothing useful for a 4-wheel mecanum robot.
function AttitudeHUD() {
  const { imuData } = useMQTT();
  const { isDev } = useAppMode();
  const rawYaw = imuData?.yaw   ?? 0;
  const pitch  = imuData?.pitch ?? 0;
  const roll   = imuData?.roll  ?? 0;
  const acc    = imuData?.accuracy ?? 0;

  // BNO08x reports yaw in ENU math convention: 0° = East, CCW positive
  // (so heading-North = 90°, heading-South = 270°). The compass UI expects
  // the world's mariner convention: 0° = North, CW positive. Convert once
  // here so the cardinal lookup, the rotating bezel, and the numeric
  // readout all agree. Symptoms before this fix: actual North showed as
  // "Đông" (East), South as "Tây", etc. — the cardinal label was rotated
  // 90° from reality.
  const yaw = (((90 - rawYaw) % 360) + 360) % 360;

  const cardinals = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];
  const cardinalIdx = ((Math.round(yaw / 45) % 8) + 8) % 8;
  const cardinal = cardinals[cardinalIdx] ?? 'Bắc';

  const tilt = Math.max(Math.abs(pitch), Math.abs(roll));
  const status = tilt < 5
    ? { label: 'Cân bằng',     color: '#34d399', bg: 'bg-emerald-500/10', ring: 'ring-emerald-500/30' }
    : tilt < 15
    ? { label: 'Hơi nghiêng',  color: '#fbbf24', bg: 'bg-yellow-500/10',  ring: 'ring-yellow-500/30' }
    : tilt < 25
    ? { label: 'Nghiêng',      color: '#fb923c', bg: 'bg-orange-500/10',  ring: 'ring-orange-500/30' }
    : { label: 'Nghiêng mạnh', color: '#f87171', bg: 'bg-red-500/15',     ring: 'ring-red-500/40' };

  const accColor = acc >= 3 ? '#34d399' : acc >= 2 ? '#fbbf24' : acc >= 1 ? '#fb923c' : '#64748b';

  // Bubble level — pitch maps to vertical, roll to horizontal. ±30° → full deflection.
  const TILT_FULL_DEG = 30;
  const bubbleX = Math.max(-1, Math.min(1, roll  / TILT_FULL_DEG));
  const bubbleY = Math.max(-1, Math.min(1, pitch / TILT_FULL_DEG));

  return (
    <div className="flex-1 min-h-[260px] md:min-h-[280px] rounded-2xl bg-slate-950/70 backdrop-blur-sm border border-slate-700/50 shadow-xl overflow-hidden flex flex-col">
      {/* Header — grid-cols-3 so the cardinal label is centered against the
          *container*, not the gap between the left + right groups. With
          justify-between, "Tây Bắc" (2 words) shifts visibly compared to
          "Bắc" (1 word). */}
      <div className="shrink-0 grid grid-cols-3 items-center px-3 py-2 border-b border-slate-700/40 bg-slate-900/60">
        <div className="flex items-center gap-1.5 justify-self-start">
          <Navigation className="w-3.5 h-3.5 text-cyan-400" />
          <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Hướng la bàn</span>
        </div>
        <div className="flex items-baseline gap-2 justify-self-center">
          <span className="text-base md:text-lg font-black text-cyan-300 tracking-wide whitespace-nowrap">{cardinal}</span>
          {isDev && (
            <span className="text-[10px] font-mono text-cyan-600 tabular-nums">{yaw.toFixed(0)}°</span>
          )}
        </div>
        <div className="flex items-center gap-1 justify-self-end" title={`Hiệu chuẩn ${acc}/3`}>
          {Array.from({ length: 3 }, (_, i) => (
            <span key={i} className="w-2 h-2 rounded-full"
              style={{ background: i < Math.round(acc) ? accColor : '#334155' }} />
          ))}
        </div>
      </div>

      {/* Compass rose — top-down, the world rotates around a fixed robot icon */}
      <div className="relative flex-1 min-h-0 overflow-hidden bg-gradient-to-b from-slate-900/80 to-slate-950 flex items-center justify-center p-3">
        <svg viewBox="0 0 200 200" className="w-full h-full max-h-[260px]" preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="compassAmbient" cx="50%" cy="50%" r="50%">
              <stop offset="0%"   stopColor="rgba(34,211,238,0.18)" />
              <stop offset="55%"  stopColor="rgba(34,211,238,0.04)" />
              <stop offset="100%" stopColor="rgba(34,211,238,0)" />
            </radialGradient>
            <radialGradient id="compassDial" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#0f172a" />
              <stop offset="100%" stopColor="#020617" />
            </radialGradient>
            <linearGradient id="needleNorth" x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%"   stopColor="#ef4444" />
              <stop offset="100%" stopColor="#7f1d1d" />
            </linearGradient>
            <linearGradient id="needleSouth" x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%"   stopColor="#475569" />
              <stop offset="100%" stopColor="#1e293b" />
            </linearGradient>
            <filter id="compassGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="1.6" result="blur" />
              <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>

          {/* Ambient halo */}
          <circle cx="100" cy="100" r="95" fill="url(#compassAmbient)" />
          {/* Dial */}
          <circle cx="100" cy="100" r="88" fill="url(#compassDial)" stroke="rgba(34,211,238,0.32)" strokeWidth="1" />
          <circle cx="100" cy="100" r="78" fill="none" stroke="rgba(34,211,238,0.12)" strokeWidth="0.5" strokeDasharray="1 4" />
          <circle cx="100" cy="100" r="58" fill="none" stroke="rgba(100,116,139,0.18)" strokeWidth="0.5" strokeDasharray="2 4" />

          {/* World-frame tick marks (every 15°) — rotate inversely with yaw so North is fixed
              while the underlying world stays put. Robot icon at center is fixed; bezel rotates. */}
          <g transform={`rotate(${-yaw} 100 100)`}>
            {Array.from({ length: 36 }, (_, i) => {
              const deg = i * 10;
              const isMajor = deg % 90 === 0;
              const isMid   = deg % 30 === 0;
              const angle = ((deg - 90) * Math.PI) / 180;
              const r1 = isMajor ? 70 : isMid ? 74 : 76;
              const r2 = 82;
              return (
                <line
                  key={i}
                  x1={100 + Math.cos(angle) * r1}
                  y1={100 + Math.sin(angle) * r1}
                  x2={100 + Math.cos(angle) * r2}
                  y2={100 + Math.sin(angle) * r2}
                  stroke={isMajor ? 'rgba(34,211,238,0.85)' : isMid ? 'rgba(34,211,238,0.45)' : 'rgba(100,116,139,0.45)'}
                  strokeWidth={isMajor ? 1.8 : 1}
                  strokeLinecap="round"
                />
              );
            })}

            {/* Cardinal letters — N red, others slate. These rotate with the bezel. */}
            {[
              { label: 'N', deg: 0,   color: '#ef4444', big: true },
              { label: 'E', deg: 90,  color: '#cbd5e1', big: false },
              { label: 'S', deg: 180, color: '#cbd5e1', big: false },
              { label: 'W', deg: 270, color: '#cbd5e1', big: false },
            ].map(({ label, deg, color, big }) => {
              const angle = ((deg - 90) * Math.PI) / 180;
              const r = 62;
              const x = 100 + Math.cos(angle) * r;
              const y = 100 + Math.sin(angle) * r;
              return (
                <text
                  key={label}
                  x={x} y={y}
                  fill={color}
                  fontSize={big ? 13 : 10}
                  fontWeight="900"
                  textAnchor="middle"
                  dominantBaseline="middle"
                  transform={`rotate(${yaw} ${x} ${y})`}
                  style={{ filter: big ? `drop-shadow(0 0 4px ${color}88)` : 'none' }}
                >{label}</text>
              );
            })}
          </g>

          {/* FIXED robot heading indicator — arrow at top of dial (always 12 o'clock = forward) */}
          <g style={{ filter: 'drop-shadow(0 0 5px rgba(34,211,238,0.65))' }}>
            <path d="M 100 14 L 94 26 L 100 22 L 106 26 Z" fill="#22d3ee" />
          </g>

          {/* Center robot icon — small chassis silhouette */}
          <g transform="translate(100 100)">
            <rect x="-9" y="-12" width="18" height="24" rx="3" fill="#0f172a" stroke="#22d3ee" strokeWidth="1.4" />
            {/* Wheels (mecanum) */}
            <rect x="-13" y="-10" width="4" height="6" rx="1" fill="#1e293b" stroke="#334155" strokeWidth="0.6" />
            <rect x="9"   y="-10" width="4" height="6" rx="1" fill="#1e293b" stroke="#334155" strokeWidth="0.6" />
            <rect x="-13" y="4"   width="4" height="6" rx="1" fill="#1e293b" stroke="#334155" strokeWidth="0.6" />
            <rect x="9"   y="4"   width="4" height="6" rx="1" fill="#1e293b" stroke="#334155" strokeWidth="0.6" />
            {/* Front sensor cluster */}
            <circle cx="0" cy="-9" r="1.8" fill="#22d3ee" />
            <line x1="0" y1="-12" x2="0" y2="-15" stroke="#22d3ee" strokeWidth="1.2" strokeLinecap="round" />
          </g>
        </svg>
      </div>

      {/* Footer: bubble level + tilt label */}
      <div className={cn(
        'shrink-0 flex items-center justify-between gap-3 px-3 py-2 ring-1 border-t border-slate-700/40', status.bg, status.ring
      )}>
        {/* Bubble level — top-down, slides toward downhill direction */}
        <div className="relative w-11 h-11 md:w-12 md:h-12 rounded-full bg-slate-900/80 ring-1 ring-slate-700/60 overflow-hidden shrink-0">
          {/* Crosshairs */}
          <span className="absolute top-1/2 left-0 right-0 h-px bg-slate-700/50" />
          <span className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-700/50" />
          {/* Target ring */}
          <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full ring-1 ring-slate-600/70" />
          {/* Bubble */}
          <span
            className="absolute top-1/2 left-1/2 w-3 h-3 rounded-full transition-transform duration-100"
            style={{
              transform: `translate(calc(-50% + ${bubbleX * 14}px), calc(-50% + ${bubbleY * 14}px))`,
              background: `radial-gradient(circle at 30% 30%, ${status.color}f0, ${status.color}50)`,
              boxShadow: `0 0 6px ${status.color}90`,
            }}
          />
        </div>

        <div className="flex-1 flex flex-col items-start min-w-0 leading-tight">
          <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Thăng bằng</span>
          <span className="text-sm font-black tracking-wide truncate" style={{ color: status.color }}>
            {status.label}
          </span>
        </div>

        {isDev ? (
          <span className="text-[9px] font-mono text-slate-400 tabular-nums text-right leading-tight">
            P{pitch >= 0 ? '+' : ''}{pitch.toFixed(0)}°<br />
            R{roll  >= 0 ? '+' : ''}{roll.toFixed(0)}°
          </span>
        ) : (
          <span className="text-[9px] font-mono text-slate-500 tabular-nums text-right leading-tight">
            {Math.round(tilt)}°
          </span>
        )}
      </div>
    </div>
  );
}

// ── DirectionalSafetyMini: top-down robot photo + 6 ToF obstacle markers ──
// Renders the real robot top view (rotated so its front faces up) with one
// obstacle marker per VL53L0X ToF lane around the chassis. Color = zone,
// distance from robot = measured mm. Memoized so 5Hz safety frames only
// re-render the visualization, not the parent.
//
// valid_mask is NOT trusted as the primary gate. The Pi-side TOF reader (encoder
// Dev board) ships frames with the mask flipping between 0x39 and 0x00 every
// few hundred ms even when the raw distances themselves are stable, so anchoring
// the UI on the mask causes the entire radar to nap between "OFFLINE" and
// "data" 2-3 times per second. Instead we judge each lane from its raw value:
//   - raw === undefined         → OFFLINE
//   - raw === 0  OR raw < MIN   → garbage (stale I2C register), treat as OFFLINE
//   - raw === SENTINEL_NO_ECHO  → out-of-range (no obstacle), show "—" not OFFLINE
//   - otherwise                 → trusted distance
// VL53L1X min ≈ 40mm, VL6180X ≈ 5mm. A 25mm floor catches both physically
// impossible reads while leaving real near-edge obstacles (>=25mm) intact.
const MIN_VALID_TOF_MM = 25;
const TOF_NO_ECHO_SENTINEL = 9999;
// Sticky window: if a previously-valid lane goes invalid for less than this,
// keep displaying its last value so a single bad frame doesn't blank the UI.
const LANE_STICKY_MS = 1500;

const ZONE_HEX: Record<SafetyZone, string> = {
  safe:    '#34d399',
  slow:    '#fbbf24',
  caution: '#fb923c',
  danger:  '#f87171',
};

type LaneKey = 'front' | 'front_left' | 'front_right' | 'left' | 'right' | 'back';
interface Lane {
  key: LaneKey;
  bit: number;       // valid_mask bit index
  angle: number;     // deg, 0 = forward (up), clockwise
  short: string;     // ~3-char abbreviation for SVG text
  full: string;      // tooltip / legend
}

const LANES: Lane[] = [
  { key: 'front',       bit: 0, angle:    0, short: 'F',  full: 'Trước' },
  { key: 'front_left',  bit: 1, angle:  -45, short: 'FL', full: 'Trước-Trái' },
  { key: 'front_right', bit: 2, angle:   45, short: 'FR', full: 'Trước-Phải' },
  { key: 'left',        bit: 3, angle:  -90, short: 'L',  full: 'Trái' },
  { key: 'right',       bit: 4, angle:   90, short: 'R',  full: 'Phải' },
  { key: 'back',        bit: 5, angle:  180, short: 'B',  full: 'Sau' },
];

function classifyLaneZone(mm: number, thresholds?: SafetyStatus['thresholds']): SafetyZone {
  if (!thresholds || mm <= 0) return 'safe';
  if (mm < thresholds.danger)  return 'danger';
  if (mm < thresholds.caution) return 'caution';
  if (mm < thresholds.slow)    return 'slow';
  return 'safe';
}

function DirectionalSafetyMiniBase() {
  const { safetyStatus, safetyEnabled } = useMQTT();
  const tof = safetyStatus?.tof;
  const thresholds = safetyStatus?.thresholds;

  // Sticky cache: hold the last GOOD reading per lane plus when it arrived, so
  // the UI doesn't blank during transient bad frames from the Pi.
  const stickyRef = useRef<Record<LaneKey, { mm: number; at: number } | undefined>>({
    front: undefined,
    front_left: undefined,
    front_right: undefined,
    left: undefined,
    right: undefined,
    back: undefined,
  });

  // Resolve each lane to one of three states, ignoring valid_mask entirely.
  // The mask is too noisy on the Pi side (see comment near MIN_VALID_TOF_MM).
  const now = Date.now();
  const laneState: Record<LaneKey, { mm: number; status: 'live' | 'sticky' | 'noecho' | 'offline' }> = {
    front: { mm: 0, status: 'offline' },
    front_left: { mm: 0, status: 'offline' },
    front_right: { mm: 0, status: 'offline' },
    left: { mm: 0, status: 'offline' },
    right: { mm: 0, status: 'offline' },
    back: { mm: 0, status: 'offline' },
  };

  for (const lane of LANES) {
    const raw = tof?.[lane.key];
    if (typeof raw !== 'number') {
      // No data → maybe sticky-valid from before
      const cached = stickyRef.current[lane.key];
      if (cached && now - cached.at <= LANE_STICKY_MS) {
        laneState[lane.key] = { mm: cached.mm, status: 'sticky' };
      }
      continue;
    }
    if (raw === TOF_NO_ECHO_SENTINEL) {
      laneState[lane.key] = { mm: raw, status: 'noecho' };
      continue;
    }
    if (raw <= 0 || raw < MIN_VALID_TOF_MM) {
      // Physically impossible → garbage frame. Fall back to sticky if still fresh.
      const cached = stickyRef.current[lane.key];
      if (cached && now - cached.at <= LANE_STICKY_MS) {
        laneState[lane.key] = { mm: cached.mm, status: 'sticky' };
      }
      continue;
    }
    // Real reading.
    laneState[lane.key] = { mm: raw, status: 'live' };
    stickyRef.current[lane.key] = { mm: raw, at: now };
  }

  // Derive header zone + min from the FILTERED lane state, not the raw payload.
  // The Pi safety publisher fills safety.min_distance/zone from the raw TOF
  // bus (including 1mm garbage), so trusting it here would re-introduce the
  // "DANGER min 1mm" hallucination we just filtered away at the lane level.
  const ZONE_RANK: Record<SafetyZone, number> = { safe: 0, slow: 1, caution: 2, danger: 3 };
  let derivedMinMm: number | null = null;
  let derivedZone: SafetyZone = 'safe';
  for (const lane of LANES) {
    const { mm, status } = laneState[lane.key];
    if (status !== 'live' && status !== 'sticky') continue;
    if (derivedMinMm === null || mm < derivedMinMm) derivedMinMm = mm;
    const z = classifyLaneZone(mm, thresholds);
    if (ZONE_RANK[z] > ZONE_RANK[derivedZone]) derivedZone = z;
  }
  const zoneHex = ZONE_HEX[derivedZone];
  const minDistLabel = derivedMinMm === null ? '—' : `${derivedMinMm}mm`;

  return (
    <div className="flex-1 min-h-[260px] rounded-2xl bg-slate-950/70 backdrop-blur-sm border border-slate-700/50 shadow-xl overflow-hidden flex flex-col">
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between px-3 py-2 border-b border-slate-700/40 bg-slate-900/60">
        <div className="flex items-center gap-1.5">
          <Shield className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Cảm biến an toàn</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-black uppercase tracking-wide" style={{ color: zoneHex }}>{derivedZone}</span>
          <span className="text-[10px] font-mono text-slate-300 tabular-nums px-1.5 py-0.5 rounded bg-slate-800/60">
            min {minDistLabel}
          </span>
        </div>
      </div>

      {/* Top-down robot photo + obstacle markers (real chassis, not abstract) */}
      <div className="relative flex-1 flex items-center justify-center min-h-0 p-2 md:p-3">
        <svg
          viewBox="0 0 240 240"
          className="w-full h-full max-h-[320px] md:max-h-[360px]"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <radialGradient id="radarSweepCockpit" cx="50%" cy="50%" r="50%">
              <stop offset="0%"   stopColor="rgba(34,211,238,0.10)" />
              <stop offset="60%"  stopColor="rgba(34,211,238,0.025)" />
              <stop offset="100%" stopColor="rgba(34,211,238,0)" />
            </radialGradient>
          </defs>

          {/* Subtle radar sweep glow */}
          <circle cx="120" cy="120" r="105" fill="url(#radarSweepCockpit)" />

          {/* Range rings */}
          {[76, 92, 110].map((r) => (
            <circle
              key={r}
              cx="120" cy="120" r={r}
              fill="none"
              stroke="rgba(100,116,139,0.22)"
              strokeWidth="0.6"
              strokeDasharray={r === 110 ? '0' : '2 3'}
            />
          ))}
          {/* Crosshairs */}
          <line x1="120" y1="22"  x2="120" y2="218" stroke="rgba(100,116,139,0.18)" strokeWidth="0.5" />
          <line x1="22"  y1="120" x2="218" y2="120" stroke="rgba(100,116,139,0.18)" strokeWidth="0.5" />

          {/* Real robot top view — source PNG has front on the LEFT, so we
              rotate -90° to make the front face UP (12 o'clock = forward). */}
          <image
            href="/robots/robot_top_view.png"
            x="50" y="85" width="140" height="70"
            transform="rotate(-90 120 120)"
            preserveAspectRatio="xMidYMid meet"
            style={{ filter: 'drop-shadow(0 2px 5px rgba(0,0,0,0.6))' }}
          />

          {/* Forward cue at top of arena */}
          <path
            d="M 120 6 L 113 19 L 120 14 L 127 19 Z"
            fill="#22d3ee"
            opacity="0.85"
            style={{ filter: 'drop-shadow(0 0 4px rgba(34,211,238,0.55))' }}
          />

          {/* One obstacle marker per ToF lane */}
          {LANES.map((lane) => {
            const { mm: distance, status } = laneState[lane.key];
            const isOffline = status === 'offline';
            const isNoEcho = status === 'noecho';

            const beamZone = (status === 'live' || status === 'sticky')
              ? classifyLaneZone(distance, thresholds)
              : 'safe';
            const color = isOffline
              ? '#64748b'
              : isNoEcho
                ? '#475569'
                : ZONE_HEX[beamZone];

            // Anchor sits just outside the larger chassis silhouette; tip walks
            // outward as the measured distance grows. Offline/no-echo use a fixed stub.
            const innerR = 76;
            const tipR = isOffline
              ? 88
              : isNoEcho
                ? 112
                : Math.max(84, Math.min(112, 84 + (distance / 1500) * 28));
            const rad = ((lane.angle - 90) * Math.PI) / 180;
            const ox = 120 + Math.cos(rad) * innerR;
            const oy = 120 + Math.sin(rad) * innerR;
            const tx = 120 + Math.cos(rad) * tipR;
            const ty = 120 + Math.sin(rad) * tipR;
            const lx = 120 + Math.cos(rad) * (tipR + 12);
            const ly = 120 + Math.sin(rad) * (tipR + 12);

            const isDanger = beamZone === 'danger';

            return (
              <g key={lane.key} opacity={safetyEnabled ? 1 : 0.4}>
                <title>
                  {lane.full}: {isOffline ? 'Mất tín hiệu' : isNoEcho ? 'Không có vật cản' : `${distance}mm`}
                </title>
                {/* Beam */}
                <line
                  x1={ox} y1={oy} x2={tx} y2={ty}
                  stroke={color}
                  strokeWidth={isDanger ? 3 : 2.2}
                  strokeLinecap="round"
                  strokeDasharray={(status === 'live' || status === 'noecho') ? '0' : '3 2'}
                  opacity={isOffline ? 0.5 : 1}
                />
                {/* Pulse halo on imminent collisions */}
                {isDanger && (
                  <circle cx={tx} cy={ty} r="6" fill={color} opacity="0.25">
                    <animate attributeName="r" values="5;11;5" dur="1.2s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.35;0.05;0.35" dur="1.2s" repeatCount="indefinite" />
                  </circle>
                )}
                {/* Marker dot */}
                <circle
                  cx={tx} cy={ty}
                  r={isDanger ? 4.6 : 3.4}
                  fill={color}
                  style={{
                    filter: isDanger
                      ? `drop-shadow(0 0 6px ${color})`
                      : `drop-shadow(0 0 3px ${color})`,
                  }}
                />
                {/* Distance label */}
                <text
                  x={lx} y={ly}
                  fill={isOffline ? '#64748b' : color}
                  fontSize="7.5"
                  fontWeight="800"
                  textAnchor="middle"
                  dominantBaseline="middle"
                  style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
                >
                  {isOffline ? 'OFF' : isNoEcho ? '∞' : `${distance}mm`}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Empty-state hint when every lane is silent */}
        {safetyEnabled && LANES.every((l) => laneState[l.key].status === 'offline') && (
          <div className="absolute inset-x-0 bottom-3 flex items-center justify-center pointer-events-none">
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 px-2.5 py-1 rounded-full bg-slate-800/70 ring-1 ring-slate-700/60">
              Đang chờ dữ liệu ToF…
            </span>
          </div>
        )}

        {/* Disabled overlay */}
        {!safetyEnabled && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px]">
            <span className="text-[10px] font-black uppercase tracking-widest text-red-400 px-2 py-0.5 rounded-md bg-red-500/15 ring-1 ring-red-500/40">
              Safety OFF
            </span>
          </div>
        )}
      </div>

      {/* Zone legend with threshold ranges */}
      <div className="shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-1 px-2 py-1.5 border-t border-slate-700/40 bg-slate-900/40 text-[8.5px] font-mono tabular-nums">
        <LegendChip color={ZONE_HEX.safe}    label="SAFE"    range={thresholds ? `≥${thresholds.slow}` : '—'} />
        <LegendChip color={ZONE_HEX.slow}    label="SLOW"    range={thresholds ? `${thresholds.caution}-${thresholds.slow}` : '—'} />
        <LegendChip color={ZONE_HEX.caution} label="CAUTION" range={thresholds ? `${thresholds.danger}-${thresholds.caution}` : '—'} />
        <LegendChip color={ZONE_HEX.danger}  label="DANGER"  range={thresholds ? `<${thresholds.danger}` : '—'} />
      </div>
    </div>
  );
}

function LegendChip({ color, label, range }: { color: string; label: string; range: string }) {
  return (
    <div className="flex flex-col items-center gap-0.5 px-1 py-0.5 rounded bg-slate-800/40">
      <div className="flex items-center gap-1">
        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color, boxShadow: `0 0 4px ${color}` }} />
        <span className="font-bold text-slate-300">{label}</span>
      </div>
      <span className="text-slate-500">{range}mm</span>
    </div>
  );
}

const DirectionalSafetyMini = memo(DirectionalSafetyMiniBase);

// ── ActionsRail: compact FAB row for quick actions ──
// Camera is a local-only toggle, so it stays usable when the robot is offline.
// Every other action publishes MQTT to the robot — those buttons disable until
// both the WebSocket/MQTT pipeline and the robot itself are online, otherwise
// clicks vanish into the void and look like a broken UI.
function ActionsRail({
  navMode, onNavMode,
  lightState, mainLightState, toggleLight, toggleMainLight,
  showCamera, onToggleCamera,
  safetyEnabled, onToggleSafety,
  isRobotOnline, isConnected,
  demoActive, onDemoToggle,
}: {
  navMode: string;
  onNavMode: (m: string) => void;
  lightState: boolean;
  mainLightState: boolean;
  toggleLight: () => void;
  toggleMainLight: () => void;
  showCamera: boolean;
  onToggleCamera: () => void;
  safetyEnabled: boolean;
  onToggleSafety: () => void;
  isRobotOnline: boolean;
  isConnected: boolean;
  // V5.15c5: scripted demo patrol — runs a deterministic F/R/L/S
  // sequence so the operator can show off "tự hành" even when the
  // line-follower is mis-calibrated for the demo floor.
  demoActive: boolean;
  onDemoToggle: () => void;
}) {
  type Btn = {
    key: string;
    label: string;
    icon: React.ReactNode;
    active: boolean;
    onClick: () => void;
    activeColor: string;
    activeBg: string;
    disabled: boolean;
    disabledHint: string;
  };
  const mqttGate = !isConnected || !isRobotOnline;
  const gateHint = !isConnected ? 'Mất kết nối máy chủ' : !isRobotOnline ? 'Robot offline' : '';
  const buttons: Btn[] = [
    {
      // V5.15c5: front-of-rail DEMO button. Runs the scripted F/R/L/S
      // patrol that lives in ControlView; deliberately placed FIRST so
      // it's the most discoverable autonomy entry-point on the cockpit.
      // The label flips to "DỪNG DEMO" while the timeline is running so
      // a second tap aborts the sequence (the parent calls runDemo()
      // again, which short-circuits into cancelDemo).
      key: 'demo',
      label: demoActive ? 'Dừng demo' : 'Demo tự hành',
      icon: <Sparkles className="w-5 h-5" />,
      active: demoActive,
      onClick: onDemoToggle,
      activeColor: 'text-amber-300',
      activeBg: 'bg-gradient-to-br from-amber-500/30 to-orange-500/20 ring-amber-500/50 shadow-[0_0_14px_rgba(245,158,11,0.5)]',
      disabled: mqttGate,
      disabledHint: gateHint,
    },
    {
      key: 'patrol',
      label: 'Phủ vùng',
      icon: <Navigation className="w-5 h-5" />,
      active: navMode === 'AUTO_FREE_COVERAGE',
      onClick: () => onNavMode(navMode === 'AUTO_FREE_COVERAGE' ? 'MANUAL' : 'AUTO_FREE_COVERAGE'),
      activeColor: 'text-cyan-300',
      activeBg: 'bg-gradient-to-br from-cyan-500/30 to-kpatrol-500/20 ring-cyan-500/50 shadow-[0_0_14px_rgba(34,211,238,0.45)]',
      disabled: mqttGate,
      disabledHint: gateHint,
    },
    {
      key: 'warning',
      label: 'Cảnh báo',
      icon: <AlertTriangle className="w-5 h-5" />,
      active: lightState,
      onClick: toggleLight,
      activeColor: 'text-yellow-300',
      activeBg: 'bg-gradient-to-br from-yellow-500/30 to-orange-500/20 ring-yellow-500/50 shadow-[0_0_14px_rgba(250,204,21,0.45)]',
      disabled: mqttGate,
      disabledHint: gateHint,
    },
    {
      key: 'light',
      label: mainLightState ? 'Đèn ON' : 'Đèn',
      icon: mainLightState ? <Sun className="w-5 h-5" /> : <Lightbulb className="w-5 h-5" />,
      active: mainLightState,
      onClick: toggleMainLight,
      activeColor: 'text-amber-300',
      activeBg: 'bg-gradient-to-br from-amber-500/30 to-yellow-500/20 ring-amber-500/50 shadow-[0_0_14px_rgba(251,191,36,0.45)]',
      disabled: mqttGate,
      disabledHint: gateHint,
    },
    {
      key: 'camera',
      label: 'Camera',
      icon: showCamera ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />,
      active: showCamera,
      onClick: onToggleCamera,
      activeColor: 'text-emerald-300',
      activeBg: 'bg-gradient-to-br from-emerald-500/30 to-green-500/20 ring-emerald-500/50 shadow-[0_0_14px_rgba(52,211,153,0.45)]',
      disabled: false,
      disabledHint: '',
    },
    {
      key: 'safety',
      label: safetyEnabled ? 'An toàn' : 'Tắt AT',
      icon: safetyEnabled ? <Shield className="w-5 h-5" /> : <ShieldOff className="w-5 h-5" />,
      active: safetyEnabled,
      onClick: onToggleSafety,
      activeColor: safetyEnabled ? 'text-emerald-300' : 'text-red-300',
      activeBg: safetyEnabled
        ? 'bg-gradient-to-br from-emerald-500/30 to-emerald-600/20 ring-emerald-500/50 shadow-[0_0_14px_rgba(52,211,153,0.45)]'
        : 'bg-gradient-to-br from-red-500/30 to-red-600/20 ring-red-500/50 shadow-[0_0_14px_rgba(248,113,113,0.45)]',
      disabled: mqttGate,
      disabledHint: gateHint,
    },
  ];

  return (
    <div className="shrink-0 rounded-2xl bg-slate-950/70 backdrop-blur-sm border border-slate-700/50 shadow-xl p-2 sm:p-2.5">
      <div className="flex items-center justify-between px-1.5 pb-1.5">
        <span className="text-[9px] sm:text-[10px] uppercase tracking-widest text-slate-500 font-bold">Thao tác nhanh</span>
        {mqttGate && (
          <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-red-500/15 text-red-300 ring-1 ring-red-500/30">
            {gateHint}
          </span>
        )}
      </div>
      <div className="grid grid-cols-6 gap-1 sm:gap-1.5">
        {buttons.map((b) => (
          <button
            key={b.key}
            onClick={b.onClick}
            disabled={b.disabled}
            title={b.disabled ? b.disabledHint : b.label}
            aria-disabled={b.disabled}
            className={cn(
              'group relative flex flex-col items-center justify-center gap-0.5 sm:gap-1 py-2 sm:py-2.5 md:py-3 rounded-xl ring-1 transition-all',
              b.disabled
                ? 'bg-slate-900/40 ring-slate-800/40 text-slate-600 cursor-not-allowed opacity-50'
                : cn(
                    'active:scale-95',
                    b.active
                      ? cn(b.activeBg, b.activeColor)
                      : 'bg-slate-900/60 ring-slate-700/40 text-slate-400 hover:text-white hover:ring-slate-500/60'
                  )
            )}
          >
            <span className={cn(
              'transition-transform [&_svg]:w-4 [&_svg]:h-4 sm:[&_svg]:w-5 sm:[&_svg]:h-5',
              !b.disabled && 'group-active:scale-90',
              b.active && !b.disabled && 'drop-shadow-md',
            )}>
              {b.icon}
            </span>
            <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider truncate max-w-full">
              {b.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── MotorStrip: compact 4-motor horizontal status display ──
function MotorStrip() {
  const { motors, encoders, isMotorControllerOnline, isEncoderReaderOnline } = useMQTT();
  const { isDev } = useAppMode();

  const items: { id: MotorPosition; label: string }[] = [
    { id: 'FL', label: 'TT' },
    { id: 'FR', label: 'TP' },
    { id: 'BL', label: 'ST' },
    { id: 'BR', label: 'SP' },
  ];

  const activeCount = motors ? items.filter((it) => {
    const m = motors[it.id];
    return m && m.direction !== 'stopped' && (m.speed ?? 0) > 0;
  }).length : 0;

  return (
    <div className="shrink-0 rounded-2xl bg-slate-950/70 backdrop-blur-sm border border-slate-700/50 shadow-xl overflow-hidden">
      {/* Header strip */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-700/40 bg-slate-900/60">
        <div className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 text-cyan-400" />
          <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Động cơ</span>
          {isDev && (
            <div className="flex gap-1 ml-0.5">
              <div className={cn('w-2 h-2 rounded-full', isMotorControllerOnline ? 'bg-emerald-400' : 'bg-red-400')} title="Bộ điều khiển động cơ" />
              <div className={cn('w-2 h-2 rounded-full', isEncoderReaderOnline ? 'bg-emerald-400' : 'bg-orange-400')} title="Bộ đọc encoder" />
            </div>
          )}
        </div>
        <span className={cn(
          'text-[11px] font-black px-2 py-0.5 rounded-md ring-1',
          activeCount > 0 ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30' : 'bg-slate-800 text-slate-500 ring-slate-700/40'
        )}>
          {activeCount}/4 ACT
        </span>
      </div>

      {/* 4 motor cells in a strip */}
      <div className="grid grid-cols-4 divide-x divide-slate-700/30">
        {items.map((it) => {
          const m = motors?.[it.id];
          const e = encoders?.[it.id];
          const speed = m?.speed ?? 0;
          const rpm = e?.rpm ?? 0;
          const dir = m?.direction ?? 'stopped';
          const running = dir !== 'stopped' && speed > 0;
          const speedPct = (speed / 255) * 100;
          const dirIcon = dir === 'forward' ? <ArrowUp className="w-3 h-3" />
            : dir === 'backward' ? <ArrowDown className="w-3 h-3" />
            : <Circle className="w-3 h-3" />;
          const dirColor = dir === 'forward' ? 'text-emerald-400'
            : dir === 'backward' ? 'text-orange-400'
            : 'text-slate-500';
          return (
            <div key={it.id} className="px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className={cn('text-xs font-black', running ? 'text-cyan-300' : 'text-slate-400')}>
                    {it.id}
                  </span>
                  <span className="text-[10px] text-slate-500">{it.label}</span>
                </div>
                <span className={cn('flex items-center', dirColor)} title={dir}>
                  {dirIcon}
                </span>
              </div>
              {/* Speed bar */}
              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={cn(
                    'h-full transition-all duration-150 rounded-full',
                    running ? 'bg-gradient-to-r from-cyan-500 to-kpatrol-400' : 'bg-slate-700'
                  )}
                  style={{ width: `${speedPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                <span className={running ? 'text-cyan-300 font-bold' : 'text-slate-500'}>
                  {speed}
                </span>
                <span className={rpm > 0 ? 'text-emerald-400' : 'text-slate-600'}>
                  {rpm.toFixed(0)} RPM
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Joystick() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const { setJoystick } = useRobotStore();
  const robotControl = useRobotControl();
  const lastCommandRef = useRef<string>('');

  // rAF throttle refs — coalesce many pointermove events into one frame update
  const rafRef = useRef<number | null>(null);
  const pendingPosRef = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef(false);

  // V5.9: continuous-command heartbeat. ESP32-S3 firmware runs a 241 ms
  // motion watchdog — if no MEC: command arrives within that window the
  // motors brake to zero. Sending the active command only on dedup miss
  // (current !== last) means a static joystick hold goes silent and the
  // robot grinds to a halt. We resend the *current* command every 150 ms
  // while the user is dragging so motion stays smooth as long as the
  // pointer is down, then a single STOP fires on pointer-up.
  const HOLD_REPEAT_MS = 150;
  const repeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastSentCmdRef = useRef<string>('');

  const stopRepeatTimer = useCallback(() => {
    if (repeatTimerRef.current) {
      clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
  }, []);

  // Re-fire the last non-stop command. Joined command names map 1:1 to the
  // robotControl helpers so the heartbeat takes the exact same code path as
  // the original press.
  const fireCommand = useCallback((cmd: string) => {
    switch (cmd) {
      case 'F':  robotControl.forward();              break;
      case 'B':  robotControl.backward();             break;
      case 'SL': robotControl.strafeLeft();           break;
      case 'SR': robotControl.strafeRight();          break;
      case 'DL': robotControl.diagonalLeft();         break;
      case 'DR': robotControl.diagonalRight();        break;
      case 'BL': robotControl.backwardDiagonalLeft(); break;
      case 'BR': robotControl.backwardDiagonalRight();break;
      case 'S':  robotControl.stop();                 break;
    }
    lastSentCmdRef.current = cmd;
  }, [robotControl]);

  const ensureRepeatTimer = useCallback(() => {
    if (repeatTimerRef.current) return;
    repeatTimerRef.current = setInterval(() => {
      const cmd = lastCommandRef.current;
      if (!cmd || cmd === 'S' || cmd === 'stop') return;
      fireCommand(cmd);
    }, HOLD_REPEAT_MS);
  }, [fireCommand]);

  const maxRadius = 95;

  // Determine movement command based on joystick position
  // Uses ESP32-S3 serial protocol commands. y>0 = forward (up), x>0 = right.
  const getCommandFromPosition = useCallback((x: number, y: number): string | null => {
    const threshold = 0.3;
    const diagThreshold = 0.45; // require both axes meaningfully active for a diagonal
    const absX = Math.abs(x);
    const absY = Math.abs(y);

    if (absX < threshold && absY < threshold) return 'S'; // Stop

    // Both axes engaged → diagonal (DL/DR for forward, BL/BR for backward)
    if (absX >= diagThreshold && absY >= diagThreshold) {
      if (y > 0) return x > 0 ? 'DR' : 'DL';
      return x > 0 ? 'BR' : 'BL';
    }

    // Single dominant axis
    if (absY > absX) {
      return y > 0 ? 'F' : 'B';
    }
    return x > 0 ? 'SR' : 'SL';
  }, []);

  // Send command via MQTT (using ESP32-S3 protocol).
  // On command change → fire immediately so the user feels instant response;
  // the repeat-timer (HOLD_REPEAT_MS) keeps the same command alive against
  // firmware watchdog. We still bail when the new command equals the last
  // *sent* command so we don't fire twice on the same frame, but the timer
  // path will keep heartbeating until pointer-up.
  const sendMQTTCommand = useCallback((x: number, y: number) => {
    const command = getCommandFromPosition(x, y);
    if (!command) return;
    lastCommandRef.current = command;
    if (command !== lastSentCmdRef.current) {
      fireCommand(command);
    }
  }, [getCommandFromPosition, fireCommand]);

  // Compute clamped position from raw client coords
  const computePos = useCallback((clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    return { x: dx, y: dy };
  }, [maxRadius]);

  // Schedule an rAF flush — collapses many move events into one paint
  const scheduleFlush = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const p = pendingPosRef.current;
      if (!p) return;
      pendingPosRef.current = null;
      setPosition(p);
      const nx = p.x / maxRadius;
      const ny = -p.y / maxRadius;
      setJoystick(nx, ny);
      sendMQTTCommand(nx, ny);
    });
  }, [maxRadius, setJoystick, sendMQTTCommand]);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    setIsDragging(true);
    pendingPosRef.current = computePos(e.clientX, e.clientY);
    scheduleFlush();
    ensureRepeatTimer();
  }, [computePos, scheduleFlush, ensureRepeatTimer]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    pendingPosRef.current = computePos(e.clientX, e.clientY);
    scheduleFlush();
  }, [computePos, scheduleFlush]);

  const handlePointerEnd = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    stopRepeatTimer();
    pendingPosRef.current = null;
    setIsDragging(false);
    setPosition({ x: 0, y: 0 });
    setJoystick(0, 0);
    robotControl.stop();
    lastCommandRef.current = 'stop';
    lastSentCmdRef.current = 'stop';
  }, [setJoystick, robotControl, stopRepeatTimer]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (repeatTimerRef.current) clearInterval(repeatTimerRef.current);
    };
  }, []);

  const distance = Math.hypot(position.x, position.y);
  const intensity = (distance / maxRadius) * 100;

  return (
    <div className="relative">
      <div
        ref={containerRef}
        className="joystick-base relative flex items-center justify-center touch-none select-none cursor-pointer ring-1 ring-cyan-500/25 shadow-[0_0_24px_rgba(34,211,238,0.18)]"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        {/* Outer dashed ring (HUD reticle) */}
        <div className="absolute inset-0 rounded-full border border-dashed border-cyan-400/30" />

        {/* Cross guides */}
        <div className="absolute inset-4 flex items-center justify-center pointer-events-none">
          <div className="w-px h-full bg-cyan-400/15" />
        </div>
        <div className="absolute inset-4 flex items-center justify-center pointer-events-none">
          <div className="w-full h-px bg-cyan-400/15" />
        </div>

        {/* Direction indicators (lucide arrows for crisp HUD look) */}
        <ArrowUp className="absolute top-3 left-1/2 -translate-x-1/2 w-5 h-5 md:w-6 md:h-6 text-slate-400/60" strokeWidth={1.5} />
        <ArrowDown className="absolute bottom-3 left-1/2 -translate-x-1/2 w-5 h-5 md:w-6 md:h-6 text-slate-400/60" strokeWidth={1.5} />
        <ArrowLeft className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 md:w-6 md:h-6 text-slate-400/60" strokeWidth={1.5} />
        <ArrowRight className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 md:w-6 md:h-6 text-slate-400/60" strokeWidth={1.5} />

        {/* Handle — GPU-accelerated transform; instant follow when dragging, spring back on release */}
        <div
          className={cn(
            'joystick-handle',
            isDragging && 'active'
          )}
          style={{
            top: '50%',
            left: '50%',
            transform: `translate3d(${position.x}px, ${position.y}px, 0) translate(-50%, -50%) ${isDragging ? 'scale(1.08)' : 'scale(1)'}`,
            transition: isDragging
              ? 'box-shadow 120ms linear'
              : 'transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 200ms ease-out',
            willChange: 'transform',
          }}
        >
          <Crosshair className="w-9 h-9 md:w-11 md:h-11 text-white/90" />
        </div>
      </div>

      {/* Intensity indicator — absolutely positioned below joystick so it doesn't affect joystick centering */}
      <div className="absolute top-full inset-x-0 mt-12 md:mt-16 flex items-center gap-2 pointer-events-none">
        <span className="text-xs uppercase tracking-widest text-slate-400 font-bold">Cường độ:</span>
        <div className="flex-1 h-1.5 rounded-full bg-slate-800/80 ring-1 ring-slate-700/50 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-cyan-500 shadow-[0_0_8px_rgba(34,211,238,0.7)] transition-all duration-150"
            style={{ width: `${Math.min(100, Math.max(0, intensity))}%` }}
          />
        </div>
        <span className="text-xs font-mono font-black text-cyan-300 tabular-nums w-10 text-right">{intensity.toFixed(0)}%</span>
      </div>
    </div>
  );
}

function DPad() {
  const { setJoystick } = useRobotStore();
  const robotControl = useRobotControl();
  const { safetyStatus, safetyEnabled } = useMQTT();
  const [activeDirection, setActiveDirection] = useState<string | null>(null);

  // V5.9: continuous-command heartbeat — see Joystick() for context. Same
  // 241 ms firmware watchdog applies here, so a finger held on a D-Pad
  // button needs to re-fire the same direction every 150 ms.
  const HOLD_REPEAT_MS = 150;
  const repeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const heldDirectionRef = useRef<string | null>(null);

  const stopRepeatTimer = useCallback(() => {
    if (repeatTimerRef.current) {
      clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
  }, []);

  // V5: Check if a DPad direction is blocked by directional safety
  const isBlocked = (direction: string): boolean => {
    if (!safetyEnabled || !safetyStatus?.directions) return false;
    const dirs = safetyStatus.directions;
    switch (direction) {
      case 'up':       return dirs.forward?.blocked ?? false;
      case 'down':     return dirs.backward?.blocked ?? false;
      case 'left':     return dirs.left?.blocked ?? false;
      case 'right':    return dirs.right?.blocked ?? false;
      case 'up-left':  return (dirs.forward?.blocked ?? false) || (dirs.left?.blocked ?? false);
      case 'up-right': return (dirs.forward?.blocked ?? false) || (dirs.right?.blocked ?? false);
      case 'down-left': return dirs.backward?.blocked ?? false;
      case 'down-right': return dirs.backward?.blocked ?? false;
      default: return false;
    }
  };

  const fireDirection = useCallback((direction: string) => {
    switch (direction) {
      case 'up':         robotControl.forward();                break;
      case 'down':       robotControl.backward();               break;
      case 'left':       robotControl.strafeLeft();             break;
      case 'right':      robotControl.strafeRight();            break;
      case 'up-left':    robotControl.diagonalLeft();           break;
      case 'up-right':   robotControl.diagonalRight();          break;
      case 'down-left':  robotControl.backwardDiagonalLeft();   break;
      case 'down-right': robotControl.backwardDiagonalRight();  break;
    }
  }, [robotControl]);

  const handlePress = (direction: string, x: number, y: number) => {
    // Don't send command if direction is blocked
    if (isBlocked(direction)) return;

    setActiveDirection(direction);
    setJoystick(x, y);
    heldDirectionRef.current = direction;
    fireDirection(direction);

    // Repeat the same direction every HOLD_REPEAT_MS to outrun the ESP32-S3
    // 241 ms motor watchdog. Cleared on release / pointer cancel.
    stopRepeatTimer();
    repeatTimerRef.current = setInterval(() => {
      const dir = heldDirectionRef.current;
      if (!dir) return;
      fireDirection(dir);
    }, HOLD_REPEAT_MS);
  };

  const handleRelease = () => {
    stopRepeatTimer();
    heldDirectionRef.current = null;
    setActiveDirection(null);
    setJoystick(0, 0);
    robotControl.stop();
  };

  useEffect(() => {
    return () => {
      if (repeatTimerRef.current) clearInterval(repeatTimerRef.current);
    };
  }, []);

  const DirectionBtn = ({
    direction,
    x,
    y,
    icon,
    className
  }: {
    direction: string;
    x: number;
    y: number;
    icon: React.ReactNode;
    className?: string;
  }) => {
    const blocked = isBlocked(direction);
    return (
      <button
        onMouseDown={() => handlePress(direction, x, y)}
        onMouseUp={handleRelease}
        onMouseLeave={handleRelease}
        onTouchStart={() => handlePress(direction, x, y)}
        onTouchEnd={handleRelease}
        disabled={blocked}
        className={cn(
          'w-20 h-20 md:w-24 md:h-24 rounded-xl border-2 flex items-center justify-center transition-all',
          blocked
            ? 'bg-red-500/10 border-red-500/40 cursor-not-allowed opacity-60'
            : 'bg-dark-surface border-dark-border hover:border-kpatrol-500/50 active:bg-kpatrol-500/20 active:border-kpatrol-500',
          !blocked && activeDirection === direction && 'bg-kpatrol-500/20 border-kpatrol-500 shadow-glow-sm',
          className
        )}
      >
        {blocked ? (
          <span className="text-red-400 text-xs font-bold">✕</span>
        ) : icon}
      </button>
    );
  };

  return (
    <div className="relative w-60 h-60 md:w-72 md:h-72">
      {/* Up */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2">
        <DirectionBtn direction="up" x={0} y={1} icon={<ArrowUp className="w-8 h-8 md:w-9 md:h-9 text-kpatrol-400" />} />
      </div>

      {/* Down */}
      <div className="absolute bottom-0 left-1/2 -translate-x-1/2">
        <DirectionBtn direction="down" x={0} y={-1} icon={<ArrowDown className="w-8 h-8 md:w-9 md:h-9 text-kpatrol-400" />} />
      </div>

      {/* Left */}
      <div className="absolute left-0 top-1/2 -translate-y-1/2">
        <DirectionBtn direction="left" x={-1} y={0} icon={<ArrowLeft className="w-8 h-8 md:w-9 md:h-9 text-kpatrol-400" />} />
      </div>

      {/* Right */}
      <div className="absolute right-0 top-1/2 -translate-y-1/2">
        <DirectionBtn direction="right" x={1} y={0} icon={<ArrowRight className="w-8 h-8 md:w-9 md:h-9 text-kpatrol-400" />} />
      </div>

      {/* Center indicator */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
        <div className="w-14 h-14 md:w-16 md:h-16 rounded-full bg-dark-card border-2 border-dark-border flex items-center justify-center">
          <div className={cn(
            'w-3.5 h-3.5 md:w-4 md:h-4 rounded-full transition-colors',
            activeDirection ? 'bg-kpatrol-500' : 'bg-dark-border'
          )} />
        </div>
      </div>

      {/* Diagonal buttons */}
      <div className="absolute top-5 left-5 md:top-6 md:left-6">
        <DirectionBtn direction="up-left" x={-0.7} y={0.7} icon={<ArrowUp className="w-5 h-5 md:w-6 md:h-6 text-dark-muted -rotate-45" />} className="w-14 h-14 md:w-16 md:h-16" />
      </div>
      <div className="absolute top-5 right-5 md:top-6 md:right-6">
        <DirectionBtn direction="up-right" x={0.7} y={0.7} icon={<ArrowUp className="w-5 h-5 md:w-6 md:h-6 text-dark-muted rotate-45" />} className="w-14 h-14 md:w-16 md:h-16" />
      </div>
      <div className="absolute bottom-5 left-5 md:bottom-6 md:left-6">
        <DirectionBtn direction="down-left" x={-0.7} y={-0.7} icon={<ArrowDown className="w-5 h-5 md:w-6 md:h-6 text-dark-muted rotate-45" />} className="w-14 h-14 md:w-16 md:h-16" />
      </div>
      <div className="absolute bottom-5 right-5 md:bottom-6 md:right-6">
        <DirectionBtn direction="down-right" x={0.7} y={-0.7} icon={<ArrowDown className="w-5 h-5 md:w-6 md:h-6 text-dark-muted -rotate-45" />} className="w-14 h-14 md:w-16 md:h-16" />
      </div>
    </div>
  );
}

// Camera Panel Component for Control View
function CameraPanel({ 
  expanded, 
  onToggleExpand, 
  onClose 
}: { 
  expanded: boolean; 
  onToggleExpand: () => void; 
  onClose: () => void;
}) {
  const [streamError, setStreamError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [streamKey, setStreamKey] = useState(Date.now());
  // Real-time tracking
  const [frameCount, setFrameCount] = useState(0);
  const [lastFrameAge, setLastFrameAge] = useState<number | null>(null);
  const [isLive, setIsLive] = useState(false);
  const lastFrameTimeRef = useRef<number | null>(null);
  const autoReconnectRef = useRef<NodeJS.Timeout | null>(null);
  const frameAgeTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Short-lived stream JWT; auto-refreshes ~10s before its 60s TTL expires.
  // Without a selected robot the token is null and the Pi will reject the URL.
  const { selectedRobot } = useRobotContext();
  const { token: streamToken, refresh: refreshStreamToken } = useStreamToken(selectedRobot?.id);
  const streamSrc = appendStreamToken(STREAM_CONFIG.streamUrl, streamToken);

  const refreshStream = useCallback(() => {
    setIsLoading(true);
    setStreamError(false);
    setFrameCount(0);
    setIsLive(false);
    // Rotate the token along with the connection so we don't reuse a near-expired one.
    void refreshStreamToken();
    setStreamKey(Date.now());
  }, [refreshStreamToken]);

  // Handle each frame arriving (for MJPEG, onLoad fires per-frame in Chromium)
  const handleStreamLoad = useCallback(() => {
    const now = Date.now();
    lastFrameTimeRef.current = now;
    setStreamError(false);
    setIsLoading(false);
    setIsLive(true);
    setFrameCount(prev => prev + 1);
  }, []);

  const handleStreamError = useCallback(() => {
    setStreamError(true);
    setIsLoading(false);
    setIsLive(false);
    // Attempt auto-reconnect after 4 s
    if (autoReconnectRef.current) clearTimeout(autoReconnectRef.current);
    autoReconnectRef.current = setTimeout(() => {
      refreshStream();
    }, 4000);
  }, [refreshStream]);

  // Detect stale stream: if no frame for > 8 s mark as offline
  useEffect(() => {
    frameAgeTimerRef.current = setInterval(() => {
      if (lastFrameTimeRef.current) {
        const age = Math.round((Date.now() - lastFrameTimeRef.current) / 1000);
        setLastFrameAge(age);
        if (age > 8) {
          setIsLive(false);
          // Auto-refresh if stale
          if (!streamError) refreshStream();
        }
      }
    }, 1000);
    return () => {
      if (frameAgeTimerRef.current) clearInterval(frameAgeTimerRef.current);
      if (autoReconnectRef.current) clearTimeout(autoReconnectRef.current);
    };
  }, [streamError, refreshStream]);

  // ── V5.15c8: draggable + resizable PIP layout ────────────────────────
  // Previously the compact PIP was pinned to `top-20 right-3`, which always
  // landed directly on top of AttitudeHUD (the heading compass lives in
  // the right column too). The operator couldn't see the IMU readout
  // while watching the camera. Now the PIP is fully movable: header bar
  // drags it, the bottom-right grip resizes it, and the position +
  // dimensions persist in localStorage so a session's preferred layout
  // survives mode/view switches. Expanded mode still ignores all of this
  // and goes full-viewport.
  const PIP_STORAGE_KEY = 'kpatrol.cockpit.pip.layout.v1';
  type PipLayout = { x: number; y: number; w: number; h: number };
  const [pipLayout, setPipLayout] = useState<PipLayout | null>(null);
  const dragModeRef = useRef<'idle' | 'drag' | 'resize'>('idle');
  const dragStartRef = useRef<{
    px: number; py: number; ox: number; oy: number; ow: number; oh: number;
  }>({ px: 0, py: 0, ox: 0, oy: 0, ow: 0, oh: 0 });

  // Restore last layout once on mount.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(PIP_STORAGE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (
        typeof p?.x === 'number' && typeof p?.y === 'number' &&
        typeof p?.w === 'number' && typeof p?.h === 'number'
      ) {
        setPipLayout(p);
      }
    } catch {
      // Stale or corrupt entry — leave layout null so default class wins.
    }
  }, []);

  // Persist after the operator releases — writing on every pointermove
  // would saturate localStorage with intermediate frames.
  const persistPipLayout = useCallback((layout: PipLayout) => {
    try {
      window.localStorage.setItem(PIP_STORAGE_KEY, JSON.stringify(layout));
    } catch {
      /* private mode / quota — fine, layout just won't survive reload */
    }
  }, []);

  const resetPipLayout = useCallback(() => {
    setPipLayout(null);
    try { window.localStorage.removeItem(PIP_STORAGE_KEY); } catch { /* noop */ }
  }, []);

  const cardElRef = useRef<HTMLDivElement>(null);

  const onPipPointerDown = useCallback((mode: 'drag' | 'resize') =>
    (e: React.PointerEvent<HTMLElement>) => {
      if (expanded) return; // expanded mode is fixed; no manual layout
      e.preventDefault();
      e.stopPropagation();
      const rect = cardElRef.current?.getBoundingClientRect();
      if (!rect) return;
      dragModeRef.current = mode;
      dragStartRef.current = {
        px: e.clientX,
        py: e.clientY,
        ox: rect.left,
        oy: rect.top,
        ow: rect.width,
        oh: rect.height,
      };
      try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* not supported in some browsers */ }
    }, [expanded]);

  const onPipPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (dragModeRef.current === 'idle') return;
    const dx = e.clientX - dragStartRef.current.px;
    const dy = e.clientY - dragStartRef.current.py;
    const margin = 4;
    const viewW = window.innerWidth - margin;
    const viewH = window.innerHeight - margin;
    if (dragModeRef.current === 'drag') {
      const nx = Math.max(margin,
        Math.min(viewW - dragStartRef.current.ow, dragStartRef.current.ox + dx));
      const ny = Math.max(margin,
        Math.min(viewH - dragStartRef.current.oh, dragStartRef.current.oy + dy));
      setPipLayout(prev => ({
        x: nx, y: ny,
        w: prev?.w ?? dragStartRef.current.ow,
        h: prev?.h ?? dragStartRef.current.oh,
      }));
    } else if (dragModeRef.current === 'resize') {
      const nw = Math.max(240,
        Math.min(viewW - dragStartRef.current.ox, dragStartRef.current.ow + dx));
      const nh = Math.max(150,
        Math.min(viewH - dragStartRef.current.oy, dragStartRef.current.oh + dy));
      setPipLayout(prev => ({
        x: prev?.x ?? dragStartRef.current.ox,
        y: prev?.y ?? dragStartRef.current.oy,
        w: nw, h: nh,
      }));
    }
  }, []);

  const onPipPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (dragModeRef.current === 'idle') return;
    dragModeRef.current = 'idle';
    try { (e.currentTarget as Element).releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
    setPipLayout(prev => {
      if (prev) persistPipLayout(prev);
      return prev;
    });
  }, [persistPipLayout]);

  const usingCustomLayout = !expanded && pipLayout !== null;
  const pipCardStyle: React.CSSProperties = usingCustomLayout
    ? {
        top: pipLayout!.y,
        left: pipLayout!.x,
        right: 'auto',
        bottom: 'auto',
        width: pipLayout!.w,
        height: pipLayout!.h,
      }
    : {};

  return (
    // V5.11: camera floats as a Picture-in-Picture overlay so opening it
    // never reflows the cockpit. V5.15c8 raises z-index above the sidebar
    // (which is z-50) so the maximize state can't get hidden under the
    // nav rail, swaps the default compact slot away from AttitudeHUD's
    // column, and adds drag + resize so the operator can tune it live.
    <Card
      variant="glow"
      padding="none"
      ref={cardElRef}
      data-pip-card
      style={pipCardStyle}
      className={cn(
        "fixed z-[9500] overflow-hidden transition-shadow border-2 border-kpatrol-500/40 shadow-2xl",
        expanded
          ? "inset-x-4 top-20 bottom-4 md:inset-x-16 md:top-24 md:bottom-16"
          : usingCustomLayout
            ? ""
            // Default compact slot moved to TOP-LEFT (was top-right) so the
            // AttitudeHUD compass on the right column stays visible.
            : "top-24 left-3 w-[280px] h-[180px] sm:w-[320px] sm:h-[200px] md:w-[360px] md:h-[230px]"
      )}
      onPointerMove={onPipPointerMove}
      onPointerUp={onPipPointerUp}
    >
      {/* Header Bar — drag handle in compact mode; static in expanded mode. */}
      <div
        onPointerDown={!expanded ? onPipPointerDown('drag') : undefined}
        className={cn(
          "absolute top-0 left-0 right-0 z-10 flex items-center justify-between px-2 sm:px-4 py-2 sm:py-3 bg-gradient-to-b from-dark-bg via-dark-bg/85 to-transparent select-none",
          !expanded && "cursor-grab active:cursor-grabbing"
        )}
      >
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          {/* Drag affordance icon — visual hint that the header is grab-able. */}
          {!expanded && (
            <GripHorizontal className="hidden sm:block w-4 h-4 text-dark-muted shrink-0" />
          )}
          <div className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1 sm:py-1.5 bg-dark-surface/80 rounded-lg backdrop-blur-sm">
            <div className={cn(
              "w-2 h-2 sm:w-3 sm:h-3 rounded-full shadow-lg shrink-0",
              isLive ? "bg-green-500 animate-pulse" : streamError ? "bg-red-500" : "bg-yellow-500 animate-pulse"
            )} />
            <span className="text-xs sm:text-sm font-semibold text-dark-text">
              {isLive ? 'LIVE' : streamError ? 'Lỗi' : '...'}
            </span>
          </div>
          {isLive && (
            <div className="hidden sm:flex items-center gap-1.5 px-2 py-1 bg-dark-surface/80 backdrop-blur-sm rounded">
              <Radio className="w-3 h-3 text-green-400 animate-pulse" />
              <span className="text-xs font-mono text-green-400">{frameCount} frames</span>
            </div>
          )}
          {isLive && lastFrameAge !== null && lastFrameAge < 5 && (
            <span className="hidden md:inline text-xs font-medium text-kpatrol-400 bg-kpatrol-500/20 px-2 py-1 rounded">MJPEG ·&nbsp;{lastFrameAge}s ago</span>
          )}
        </div>
        {/* Stop drag propagation on the action cluster so clicks land. */}
        <div
          className="flex items-center gap-1 sm:gap-2 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {!expanded && pipLayout !== null && (
            <button
              onClick={resetPipLayout}
              className="p-1.5 sm:p-2 bg-dark-surface/80 backdrop-blur-sm rounded-lg hover:bg-kpatrol-500/30 transition-colors"
              title="Đặt lại vị trí mặc định"
            >
              <Move className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-dark-text" />
            </button>
          )}
          <button
            onClick={refreshStream}
            className="p-1.5 sm:p-2 bg-dark-surface/80 backdrop-blur-sm rounded-lg hover:bg-kpatrol-500/30 transition-colors"
            title="Làm mới"
          >
            <RefreshCw className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-dark-text" />
          </button>
          <button
            onClick={onToggleExpand}
            className="p-1.5 sm:p-2 bg-dark-surface/80 backdrop-blur-sm rounded-lg hover:bg-kpatrol-500/30 transition-colors"
            title={expanded ? "Thu nhỏ" : "Phóng to"}
          >
            {expanded ? (
              <Minimize2 className="w-4 h-4 sm:w-5 sm:h-5 text-dark-text" />
            ) : (
              <Maximize2 className="w-4 h-4 sm:w-5 sm:h-5 text-dark-text" />
            )}
          </button>
          <button
            onClick={onClose}
            className="p-1.5 sm:p-2 bg-dark-surface/80 backdrop-blur-sm rounded-lg hover:bg-red-500/30 transition-colors"
            title="Đóng camera"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5 text-dark-text" />
          </button>
        </div>
      </div>

      {/* Stream Container */}
      <div className="w-full h-full bg-black flex items-center justify-center">
        {streamError ? (
          <div className="flex flex-col items-center gap-4 text-dark-muted p-8">
            <div className="p-6 bg-red-500/10 rounded-full">
              <VideoOff className="w-16 h-16 text-red-400" />
            </div>
            <span className="text-xl font-semibold text-dark-text">Không thể kết nối camera</span>
            <span className="text-sm text-dark-muted">Đang thử kết nối lại tự động...</span>
            <button 
              onClick={refreshStream}
              className="mt-3 px-6 py-3 bg-kpatrol-500 text-white rounded-lg hover:bg-kpatrol-600 transition-colors font-medium"
            >
              Thử ngay
            </button>
          </div>
        ) : (
          <div className="relative w-full h-full">
            {isLoading && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/80 z-10">
                <div className="flex flex-col items-center gap-3">
                  <div className="w-12 h-12 border-4 border-kpatrol-400 border-t-transparent rounded-full animate-spin" />
                  <span className="text-base text-dark-muted">Đang kết nối camera...</span>
                </div>
              </div>
            )}
            {/* MJPEG stream — browser keeps multipart connection alive; key forces new connection on refresh */}
            <img
              key={streamKey}
              src={streamSrc}
              alt="Camera Stream"
              className="w-full h-full object-contain"
              onError={handleStreamError}
              onLoad={handleStreamLoad}
            />
            {/* Staleness warning overlay */}
            {!isLoading && lastFrameAge !== null && lastFrameAge > 5 && !streamError && (
              <div className="absolute bottom-10 left-0 right-0 flex justify-center">
                <div className="flex items-center gap-2 px-3 py-1.5 bg-yellow-500/20 border border-yellow-500/40 rounded-lg text-yellow-400 text-xs">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  Stream chậm — đang tự động làm mới...
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Status Bar */}
      <div className="absolute bottom-0 left-0 right-0 flex items-center justify-between px-2 sm:px-4 py-1.5 sm:py-2 bg-gradient-to-t from-dark-bg via-dark-bg/80 to-transparent">
        <div className="flex items-center gap-1.5 sm:gap-4 text-[10px] sm:text-xs text-dark-muted min-w-0">
          <span className="flex items-center gap-1 sm:gap-1.5">
            <Video className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            MJPEG
          </span>
          <span className="hidden sm:inline">•</span>
          <span>{expanded ? '720p' : '480p'}</span>
          {isLive && <span className="hidden md:inline text-green-400">• {frameCount} frames nhận</span>}
        </div>
        <div className="text-[10px] sm:text-xs font-medium text-kpatrol-400 truncate ml-2">K-Patrol</div>
      </div>

      {/* Resize grip — compact mode only. SE-corner drag handle in the
          spirit of macOS / VSCode floating panels. Hidden in expanded
          mode since the panel covers the viewport anyway. */}
      {!expanded && (
        <div
          onPointerDown={onPipPointerDown('resize')}
          className="absolute bottom-0 right-0 z-20 w-5 h-5 cursor-se-resize flex items-end justify-end p-1 select-none"
          title="Kéo để thay đổi kích thước"
        >
          <span className="block w-2.5 h-2.5 border-r-2 border-b-2 border-kpatrol-400/80 rounded-br-sm" />
        </div>
      )}
    </Card>
  );
}
