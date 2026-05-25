'use client';

import { useMQTT } from '@/providers/MQTTProvider';
import { useAppMode } from '@/providers/AppModeProvider';
import { SafetyZone, ToFData, MotorPosition, DirectionSafety } from '@/lib/mqtt-config';
import { Activity, ArrowUp, ArrowDown, Circle } from 'lucide-react';

// ─────────────────────────────────────────────────────────────────────────────
//  K-Patrol Safety + IMU Display  —  Professional HMI Design
//  Exports: SafetyStatusCard | IMUStatusCard | SafetyIMUCompact
// ─────────────────────────────────────────────────────────────────────────────

// ── Zone palette ─────────────────────────────────────────────────────────────
const Z = {
  safe:    { bg: 'bg-emerald-500/15', text: 'text-emerald-400', border: 'border-emerald-500/40', hex: '#34d399', ring: 'ring-emerald-500/30' },
  slow:    { bg: 'bg-yellow-500/15',  text: 'text-yellow-400',  border: 'border-yellow-500/40',  hex: '#fbbf24', ring: 'ring-yellow-500/30' },
  caution: { bg: 'bg-orange-500/15',  text: 'text-orange-400',  border: 'border-orange-500/40',  hex: '#fb923c', ring: 'ring-orange-500/30' },
  danger:  { bg: 'bg-red-500/15',     text: 'text-red-400',     border: 'border-red-500/40',     hex: '#f87171', ring: 'ring-red-500/30' },
} satisfies Record<SafetyZone, { bg: string; text: string; border: string; hex: string; ring: string }>;

// ── Helpers ───────────────────────────────────────────────────────────────────
// VL53L1X min ≈ 40mm, VL6180X ≈ 5mm. Pi firmware occasionally emits 0/3mm with
// valid_mask bit STILL SET (stale I2C register or uninitialised buffer flagged
// "fresh") — without this floor the radar paints ghost obstacles right at the
// body edge. Drop any sub-floor reading regardless of mask.
const MIN_VALID_TOF_MM = 25;

function distToZone(mm: number, th: { danger: number; caution: number; slow: number }): SafetyZone {
  if (!mm || mm <= 0 || mm >= 8000) return 'safe';
  if (mm < th.danger)  return 'danger';
  if (mm < th.caution) return 'caution';
  if (mm < th.slow)    return 'slow';
  return 'safe';
}

function fmtMm(mm: number | undefined): string {
  if (!mm || mm <= 0) return '---';
  if (mm >= 8000) return '∞';
  if (mm >= 1000) return `${(mm / 1000).toFixed(1)}m`;
  return `${Math.round(mm)}`;
}

// ── ToF lane geometry (top-down sensor view) ──────────────────────────────────
// Each lane sits at a fixed angle around the chassis (0° = front, +90° = right,
// 180° = back, −90° = left). The PNG photo of the real robot is rotated −90°
// on render so its physical front aligns with viewport-up at 12 o'clock.
const RANGE_MM   = 1500;            // mm that fills full sensor arc
const CHASSIS_R  = 75;              // anchor radius from centre to chassis edge
const TIP_MAX    = 116;             // furthest tip radius from centre
const TIP_MIN    = CHASSIS_R + 6;   // floor for offline/invalid markers

function mmToTipR(mm: number): number {
  const clamped = Math.max(0, Math.min(RANGE_MM, mm));
  return CHASSIS_R + (clamped / RANGE_MM) * (TIP_MAX - CHASSIS_R);
}

interface LaneCfg {
  key: keyof Omit<ToFData, 'timestamp' | 'valid_mask'>;
  shortLabel: string;
  fullName: string;
  // Bit position within ToFData.valid_mask (firmware order: front, FL, FR, L, R, B).
  bit: number;
  // Angle in degrees from chassis centre. 0 = front (up), +90 = right.
  angle: number;
}

const LANES: LaneCfg[] = [
  { key: 'front',       shortLabel: 'F',  fullName: 'Trước',       bit: 0, angle:   0 },
  { key: 'front_right', shortLabel: 'FR', fullName: 'Trước-Phải',  bit: 2, angle:  45 },
  { key: 'right',       shortLabel: 'R',  fullName: 'Phải',        bit: 4, angle:  90 },
  { key: 'back',        shortLabel: 'B',  fullName: 'Sau',         bit: 5, angle: 180 },
  { key: 'left',        shortLabel: 'L',  fullName: 'Trái',        bit: 3, angle: -90 },
  { key: 'front_left',  shortLabel: 'FL', fullName: 'Trước-Trái',  bit: 1, angle: -45 },
];

// ── RobotSensorView ───────────────────────────────────────────────────────────
interface RobotSensorViewProps {
  tof: Partial<ToFData>;
  thresholds: { danger: number; caution: number; slow: number };
  /** 62% scale — compact side panel */
  mini?: boolean;
  /** 42% scale — inline bar usage */
  xsmini?: boolean;
  /** Fluid: fills container width, ignores scale, shows legend */
  fluid?: boolean;
}

function RobotSensorView({ tof, thresholds, mini, xsmini, fluid }: RobotSensorViewProps) {
  // Viewbox centred on (130, 130). Legend strip (extra 35 px) only when not compact.
  const cx = 130, cy = 130;
  const showLegend = !mini && !xsmini;
  const vbH = showLegend ? 165 : 130;

  // Source PNG: front faces LEFT. Rotated −90° below so front aligns with up.
  const photoW = 142, photoH = 72;
  const photoX = cx - photoW / 2;
  const photoY = cy - photoH / 2;

  // Has any frame arrived?
  const hasAnyReading = LANES.some(({ key }) => {
    const v = tof[key];
    return typeof v === 'number' && v > 0;
  });

  // Zone reference rings (mm → SVG radius)
  const slowR    = mmToTipR(thresholds.slow);
  const cautionR = mmToTipR(thresholds.caution);
  const dangerR  = mmToTipR(thresholds.danger);

  // Output dims
  const scale = xsmini ? 0.5 : mini ? 0.7 : 1;
  const baseW = 260;
  const vw = Math.round(baseW * scale);
  const vh = Math.round(baseW * (vbH / 260) * scale);

  return (
    <svg
      viewBox={`0 0 260 ${vbH}`}
      {...(fluid
        ? { className: 'w-full h-auto', style: { display: 'block' } }
        : { width: vw, height: vh, className: 'w-full', style: { maxHeight: xsmini ? 110 : mini ? 170 : 260 } }
      )}
    >
      <defs>
        <filter id="lane-glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <filter id="lane-glow-l" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="5" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <radialGradient id="floor-grad" cx="50%" cy="50%" r="55%">
          <stop offset="0%"   stopColor="#0f172a" stopOpacity="0" />
          <stop offset="70%"  stopColor="#0f172a" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#020617" stopOpacity="0.85" />
        </radialGradient>
      </defs>

      {/* Soft floor backdrop */}
      <circle cx={cx} cy={cy} r={TIP_MAX + 10} fill="url(#floor-grad)" />

      {/* Zone reference rings */}
      <circle cx={cx} cy={cy} r={slowR}    fill="none" stroke="#fbbf2425" strokeWidth="1" strokeDasharray="4 3" />
      <circle cx={cx} cy={cy} r={cautionR} fill="none" stroke="#fb923c30" strokeWidth="1" strokeDasharray="4 3" />
      <circle cx={cx} cy={cy} r={dangerR}  fill="none" stroke="#f8717135" strokeWidth="1.2" strokeDasharray="3 2" />

      {/* Spokes for sensor angles */}
      {LANES.map(({ key, angle }) => {
        const rad = ((angle - 90) * Math.PI) / 180;
        const x2 = cx + Math.cos(rad) * TIP_MAX;
        const y2 = cy + Math.sin(rad) * TIP_MAX;
        return (
          <line key={`spoke-${key}`}
            x1={cx} y1={cy} x2={x2} y2={y2}
            stroke="#1e293b" strokeWidth="0.6" strokeOpacity="0.6"
          />
        );
      })}

      {/* Real robot top-down photo, rotated −90° so front aligns with up */}
      <image
        href="/robots/robot_top_view.png"
        x={photoX} y={photoY}
        width={photoW} height={photoH}
        transform={`rotate(-90 ${cx} ${cy})`}
        preserveAspectRatio="xMidYMid meet"
      />

      {/* Heading chevron above chassis */}
      <polygon
        points={`${cx},${cy - CHASSIS_R - 8} ${cx - 6},${cy - CHASSIS_R + 1} ${cx + 6},${cy - CHASSIS_R + 1}`}
        fill="#60a5fa" opacity="0.9" filter="url(#lane-glow)"
      />

      {/* Lane markers */}
      {LANES.map(({ key, bit, angle, shortLabel }) => {
        const raw = tof[key] as number | undefined;
        const mask = tof.valid_mask;
        const maskInvalid = mask !== undefined && (mask & (1 << bit)) === 0;
        const rawInvalid  = raw !== undefined && raw > 0 && raw < MIN_VALID_TOF_MM;
        const zeroInvalid = raw === 0;
        const noData      = raw === undefined;
        const isInvalid   = maskInvalid || rawInvalid || zeroInvalid || noData;
        const zone: SafetyZone = isInvalid ? 'safe' : distToZone(raw ?? 9999, thresholds);
        const color = isInvalid ? '#475569' : Z[zone].hex;
        const isAlarm   = !isInvalid && (zone === 'danger' || zone === 'caution');
        const isDanger  = !isInvalid && zone === 'danger';

        const tipR = isInvalid ? TIP_MIN : mmToTipR(raw ?? RANGE_MM);
        const rad  = ((angle - 90) * Math.PI) / 180;

        // Tail anchor sits on chassis edge
        const tailR = CHASSIS_R;
        const ax = cx + Math.cos(rad) * tailR;
        const ay = cy + Math.sin(rad) * tailR;
        const tx = cx + Math.cos(rad) * tipR;
        const ty = cy + Math.sin(rad) * tipR;

        // Label anchored at fixed outer ring slot
        const labelR = TIP_MAX + 10;
        const lx = cx + Math.cos(rad) * labelR;
        const ly = cy + Math.sin(rad) * labelR;
        const anchor: 'start' | 'middle' | 'end' =
          Math.abs(Math.cos(rad)) < 0.25 ? 'middle' : Math.cos(rad) > 0 ? 'start' : 'end';
        const labelDy = Math.sin(rad) > 0.25 ? 6 : Math.sin(rad) < -0.25 ? -2 : 3;
        const distText = isInvalid ? '?' : fmtMm(raw);

        return (
          <g key={key}>
            {/* Beam segment */}
            <line x1={ax} y1={ay} x2={tx} y2={ty}
              stroke={color} strokeWidth={isAlarm ? 3 : 2} strokeOpacity={isInvalid ? 0.35 : 0.85}
              strokeLinecap="round"
              filter={isAlarm ? 'url(#lane-glow)' : undefined}
            />
            {/* Tip dot */}
            <circle cx={tx} cy={ty} r={isDanger ? 5 : isAlarm ? 4.2 : 3.2}
              fill={color} opacity={isInvalid ? 0.5 : 0.95}
              filter={isAlarm ? 'url(#lane-glow)' : undefined}
            />
            {/* Danger pulse halo */}
            {isDanger && (
              <circle cx={tx} cy={ty} r="6" fill="none" stroke={color} strokeWidth="1.5">
                <animate attributeName="r" values="6;14;6" dur="1.2s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.7;0;0.7" dur="1.2s" repeatCount="indefinite" />
              </circle>
            )}
            {/* Outer label */}
            <text x={lx} y={ly + labelDy} textAnchor={anchor}
              fontSize="9" fontFamily="ui-monospace, monospace" fontWeight="700"
              fill={color}>
              {distText}{!isInvalid && raw !== undefined && raw < 8000 ? <tspan fontSize="6" opacity="0.7"> mm</tspan> : null}
            </text>
            <text x={lx} y={ly + labelDy + 9} textAnchor={anchor}
              fontSize="6.5" fontFamily="ui-sans-serif, system-ui"
              fill="#64748b">
              {shortLabel}
            </text>
          </g>
        );
      })}

      {/* Empty-state overlay */}
      {!hasAnyReading && (
        <g>
          <rect x={cx - 60} y={cy + CHASSIS_R + 10} width="120" height="20" rx="10"
            fill="#0f172a" stroke="#334155" strokeWidth="1" opacity="0.92" />
          <text x={cx} y={cy + CHASSIS_R + 24} textAnchor="middle"
            fontSize="9" fontFamily="ui-sans-serif, system-ui" fontWeight="500"
            fill="#94a3b8">
            Đang chờ dữ liệu ToF…
          </text>
        </g>
      )}

      {/* Vietnamese legend (only at full size) */}
      {showLegend && (
        <g>
          {([
            ['#f87171', `Nguy hiểm <${thresholds.danger}mm`],
            ['#fb923c', `Cảnh báo <${thresholds.caution}mm`],
            ['#fbbf24', `Chậm <${thresholds.slow}mm`],
            ['#34d399', 'An toàn'],
          ] as [string, string][]).map(([hex, label], i) => {
            const col = i % 2;
            const row = Math.floor(i / 2);
            return (
              <g key={label} transform={`translate(${10 + col * 130}, ${145 + row * 12})`}>
                <circle cx="4" cy="-3" r="3" fill={hex} opacity="0.9" />
                <text x="11" y="0" fontSize="7.5" fontFamily="ui-sans-serif, system-ui" fill={hex} opacity="0.95">{label}</text>
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
}

// ── ZoneStatsBar ──────────────────────────────────────────────────────────────
interface ZoneStatsBarProps {
  zone: SafetyZone;
  minDist: number | undefined;
  speedMult: number | undefined;
  safetyEnabled: boolean;
  onToggle: () => void;
}

function ZoneStatsBar({ zone, minDist, speedMult, safetyEnabled, onToggle }: ZoneStatsBarProps) {
  const zs = Z[zone];
  const speedPct = Math.round((speedMult ?? 1) * 100);
  const isDanger = zone === 'danger';

  return (
    <div className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border ${zs.bg} ${zs.border} transition-all`}>
      {/* Zone pill */}
      <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/20`}>
        <span className="relative flex h-2 w-2">
          {isDanger && <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 bg-red-400`} />}
          <span className={`relative inline-flex rounded-full h-2 w-2`} style={{ background: zs.hex }} />
        </span>
        <span className={`text-xs font-bold uppercase tracking-wider ${zs.text}`}>{zone}</span>
      </div>

      {/* Distance */}
      <div className="flex flex-col items-center min-w-[52px]">
        <span className="text-[9px] text-slate-500 uppercase tracking-wider leading-none">Dist</span>
        <span className={`text-base font-mono font-bold leading-tight ${zs.text}`}>
          {minDist != null ? minDist : '---'}
          <span className="text-[9px] font-normal text-slate-500 ml-0.5">mm</span>
        </span>
      </div>

      {/* Speed */}
      <div className="flex flex-col items-center min-w-[44px]">
        <span className="text-[9px] text-slate-500 uppercase tracking-wider leading-none">Speed</span>
        <span className={`text-base font-mono font-bold leading-tight ${zs.text}`}>
          {speedPct}%
        </span>
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Safety toggle */}
      <button onClick={onToggle}
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all border ${
          safetyEnabled
            ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/30'
            : 'bg-slate-700/60 text-slate-400 border-slate-600/40 hover:bg-slate-700'
        }`}>
        <span className={`w-1.5 h-1.5 rounded-full ${safetyEnabled ? 'bg-emerald-400' : 'bg-slate-500'}`} />
        {safetyEnabled ? 'SAFETY ON' : 'SAFETY OFF'}
      </button>
    </div>
  );
}

// ── DirectionSafetyBar — V5 per-direction blocked/allowed indicators ─────────
interface DirectionSafetyBarProps {
  directions: {
    forward: DirectionSafety;
    backward: DirectionSafety;
    left: DirectionSafety;
    right: DirectionSafety;
  };
}

const DIR_LABELS: { key: keyof DirectionSafetyBarProps['directions']; label: string; icon: string }[] = [
  { key: 'forward',  label: 'FWD', icon: '↑' },
  { key: 'left',     label: 'LEFT', icon: '←' },
  { key: 'right',    label: 'RIGHT', icon: '→' },
  { key: 'backward', label: 'BACK', icon: '↓' },
];

function DirectionSafetyBar({ directions }: DirectionSafetyBarProps) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
      {DIR_LABELS.map(({ key, label, icon }) => {
        const dir = directions[key];
        const blocked = dir.blocked;
        const danger = dir.zone === 'danger';
        const zs = Z[dir.zone];
        const distM = (dir.distance / 1000).toFixed(2);
        const ringClass = blocked
          ? 'bg-red-500/25 border-red-500/70 text-red-200 shadow-[0_0_12px_rgba(239,68,68,0.5)] animate-pulse'
          : danger
          ? 'bg-red-500/15 border-red-500/40 text-red-300'
          : `${zs.bg} ${zs.border} ${zs.text}`;
        return (
          <div
            key={key}
            className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border transition-all ${ringClass}`}
            title={`${label}: ${dir.distance}mm — ${dir.zone}${blocked ? ' (BLOCKED)' : ''}`}
          >
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-base leading-none">{icon}</span>
              <span className="text-[10px] font-bold tracking-wider">{blocked ? 'BLOCK' : label}</span>
            </div>
            <span className="text-[11px] font-mono tabular-nums font-bold whitespace-nowrap">
              {distM}<span className="opacity-70 text-[9px] ml-0.5">m</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── SafetyStatusCard — Full card for Dashboard ────────────────────────────────
export function SafetyStatusCard() {
  const { safetyStatus, safetyEnabled, setSafetyEnabled } = useMQTT();

  const zone  = safetyStatus?.zone   ?? 'safe';
  const th    = safetyStatus?.thresholds ?? { danger: 150, caution: 250, slow: 500 };
  const tof   = safetyStatus?.tof    ?? {};

  return (
    <div className="bg-slate-900/70 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden shadow-xl">
      {/* Header */}
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3 border-b border-slate-700/40">
        <div className="p-1.5 rounded-lg bg-slate-700/50">
          <svg className="w-4 h-4 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
          </svg>
        </div>
        <h3 className="text-sm font-semibold text-slate-200 tracking-wide">ToF Safety Map</h3>
        <span className="ml-auto text-[10px] font-mono text-slate-500 bg-slate-800/60 px-2 py-0.5 rounded">
          6 × VL53L0X
        </span>
      </div>

      {/* Zone stats bar */}
      <div className="px-4 py-3">
        <ZoneStatsBar
          zone={zone}
          minDist={safetyStatus?.min_distance}
          speedMult={safetyStatus?.speed_multiplier}
          safetyEnabled={safetyEnabled}
          onToggle={() => setSafetyEnabled(!safetyEnabled)}
        />
      </div>

      {/* V5: Per-direction safety indicators */}
      {safetyStatus?.directions && safetyEnabled && (
        <div className="px-4 pb-2">
          <DirectionSafetyBar directions={safetyStatus.directions} />
        </div>
      )}

      {/* Robot diagram */}
      <div className="px-3 pb-3">
        <div className="bg-slate-950/50 rounded-xl border border-slate-700/30 p-1">
          <RobotSensorView tof={tof} thresholds={th} />
        </div>
      </div>

      {/* Disabled notice */}
      {!safetyEnabled && (
        <div className="mx-4 mb-4 flex items-center gap-2 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
          <span className="text-amber-400 text-sm">⚠</span>
          <span className="text-amber-400 text-xs font-medium">Safety System Disabled — robot will not auto-stop</span>
        </div>
      )}
    </div>
  );
}

// ── CompassRose ───────────────────────────────────────────────────────────────
// Ground-robot heading display: rotating bezel + fixed top heading marker.
// The robot silhouette in the centre is fixed (the operator's frame of reference);
// the bezel spins by `-yaw` so the bezel's "N" tick sits under the top marker when
// the robot points north.
function CompassRose({ yaw, size = 160 }: { yaw: number; size?: number }) {
  const cx = size / 2, cy = size / 2, r = size / 2 - 4;
  const tier = size >= 120 ? 'lg' : size >= 90 ? 'md' : 'sm';
  const fontCardinal = tier === 'lg' ? 11 : tier === 'md' ? 9 : 7.5;
  const tickLong  = tier === 'lg' ? 10 : tier === 'md' ? 8 : 6;
  const tickShort = tier === 'lg' ? 5  : tier === 'md' ? 4 : 3;
  const cardR     = r - (tier === 'lg' ? 22 : tier === 'md' ? 17 : 13);
  const chassisW  = tier === 'lg' ? 22 : tier === 'md' ? 16 : 12;
  const chassisH  = tier === 'lg' ? 30 : tier === 'md' ? 22 : 16;
  const wheelW    = tier === 'lg' ? 5 : tier === 'md' ? 3.5 : 2.6;
  const wheelH    = tier === 'lg' ? 8 : tier === 'md' ? 6 : 4.5;

  const cardinals = [
    { label: 'N', angle: 0,   fill: '#f87171' },
    { label: 'E', angle: 90,  fill: '#cbd5e1' },
    { label: 'S', angle: 180, fill: '#94a3b8' },
    { label: 'W', angle: 270, fill: '#cbd5e1' },
  ];

  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
      <defs>
        <radialGradient id={`compass-bg-${size}`} cx="50%" cy="45%" r="55%">
          <stop offset="0%"   stopColor="#1e293b" />
          <stop offset="100%" stopColor="#020617" />
        </radialGradient>
        <filter id={`compass-glow-${size}`}>
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      {/* Outer bezel ring */}
      <circle cx={cx} cy={cy} r={r+1.5} fill="none" stroke="#1e293b" strokeWidth="2.5" />
      <circle cx={cx} cy={cy} r={r}     fill={`url(#compass-bg-${size})`} stroke="#334155" strokeWidth="1" />

      {/* Rotating bezel: bezel spins by −yaw so its "N" stays at true north */}
      <g transform={`rotate(${-yaw} ${cx} ${cy})`}>
        {/* Tick marks every 10°, major every 30° */}
        {Array.from({ length: 36 }, (_, i) => {
          const a = (i * 10 * Math.PI) / 180;
          const isMajor = i % 3 === 0;
          const r1 = r - (isMajor ? tickLong : tickShort);
          const r2 = r - 2;
          return (
            <line key={i}
              x1={cx + r1 * Math.sin(a)} y1={cy - r1 * Math.cos(a)}
              x2={cx + r2 * Math.sin(a)} y2={cy - r2 * Math.cos(a)}
              stroke={isMajor ? '#64748b' : '#334155'}
              strokeWidth={isMajor ? 1.3 : 0.7}
            />
          );
        })}
        {/* Cardinal labels rotating with bezel */}
        {cardinals.map(({ label, angle, fill }) => {
          const a = (angle * Math.PI) / 180;
          return (
            <text key={label}
              x={cx + cardR * Math.sin(a)} y={cy - cardR * Math.cos(a) + fontCardinal * 0.35}
              textAnchor="middle"
              fontSize={fontCardinal} fontWeight="700"
              fontFamily="ui-sans-serif, system-ui" fill={fill}>
              {label}
            </text>
          );
        })}
      </g>

      {/* Fixed heading marker (chevron at top, robot's nose direction) */}
      <polygon
        points={`${cx},${cy - r + 1} ${cx - 4.5},${cy - r + 9} ${cx + 4.5},${cy - r + 9}`}
        fill="#22d3ee" opacity="0.95"
        filter={`url(#compass-glow-${size})`}
      />

      {/* Centre robot silhouette (top-down chassis, always facing UP) */}
      <g>
        {/* Chassis body */}
        <rect x={cx - chassisW / 2} y={cy - chassisH / 2}
          width={chassisW} height={chassisH} rx={chassisW * 0.18}
          fill="#1e293b" stroke="#475569" strokeWidth="1" />
        {/* Front sensor strip (cyan) */}
        <rect x={cx - chassisW / 2 + 2} y={cy - chassisH / 2 + 1.5}
          width={chassisW - 4} height={1.5} rx="0.5"
          fill="#22d3ee" opacity="0.85" />
        {/* 4 mecanum wheels */}
        {[
          { x: cx - chassisW / 2 - wheelW * 0.45, y: cy - chassisH / 2 + chassisH * 0.15 },
          { x: cx + chassisW / 2 - wheelW * 0.55, y: cy - chassisH / 2 + chassisH * 0.15 },
          { x: cx - chassisW / 2 - wheelW * 0.45, y: cy + chassisH / 2 - chassisH * 0.15 - wheelH },
          { x: cx + chassisW / 2 - wheelW * 0.55, y: cy + chassisH / 2 - chassisH * 0.15 - wheelH },
        ].map((w, i) => (
          <rect key={i} x={w.x} y={w.y} width={wheelW} height={wheelH} rx={wheelW * 0.25}
            fill="#0f172a" stroke="#334155" strokeWidth="0.6" />
        ))}
        {/* Centre pivot dot */}
        <circle cx={cx} cy={cy} r={Math.max(1.4, chassisW * 0.09)} fill="#94a3b8" />
      </g>
    </svg>
  );
}

// ── AttitudeBars ──────────────────────────────────────────────────────────────
function AttitudeBar({
  label, value, maxAngle = 45, color,
}: {
  label: string; value: number; maxAngle?: number; color: string;
}) {
  const pct = Math.max(-100, Math.min(100, (value / maxAngle) * 100));
  const barColor = Math.abs(value) > 30 ? '#f87171' : Math.abs(value) > 15 ? '#fbbf24' : color;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</span>
        <span className="text-xs font-mono font-bold" style={{ color: barColor }}>
          {value >= 0 ? '+' : ''}{value.toFixed(1)}°
        </span>
      </div>
      <div className="relative h-2.5 bg-slate-800 rounded-full overflow-hidden ring-1 ring-slate-700/50">
        {/* Center mark */}
        <div className="absolute top-0 left-1/2 w-px h-full bg-slate-600 z-10" />
        {/* Bar */}
        <div
          className="absolute top-0.5 bottom-0.5 rounded-full transition-all duration-150"
          style={{
            background: barColor,
            left:  pct >= 0 ? '50%' : `${50 + pct / 2}%`,
            width: `${Math.abs(pct) / 2}%`,
            minWidth: Math.abs(value) > 0.5 ? '3px' : '0px',
          }}
        />
      </div>
      <div className="flex justify-between text-[8px] text-slate-700">
        <span>-{maxAngle}°</span><span>+{maxAngle}°</span>
      </div>
    </div>
  );
}

// ── IMUStatusCard — Full card for Dashboard ───────────────────────────────────
export function IMUStatusCard() {
  const { imuData } = useMQTT();

  const yaw   = imuData?.yaw   ?? 0;
  const pitch = imuData?.pitch ?? 0;
  const roll  = imuData?.roll  ?? 0;
  const acc   = imuData?.accuracy ?? 0;

  const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const cardinal  = cardinals[Math.round(yaw / 45) % 8] ?? 'N';
  const accColor  = acc >= 3 ? 'text-emerald-400' : acc >= 2 ? 'text-yellow-400' : acc >= 1 ? 'text-orange-400' : 'text-red-400';
  const accLabel  = acc >= 3 ? 'Calibrated' : acc >= 2 ? 'Good' : acc >= 1 ? 'Fair' : 'Uncal';

  const pitchColor = Math.abs(pitch) > 30 ? '#f87171' : Math.abs(pitch) > 15 ? '#fbbf24' : '#34d399';
  const rollColor  = Math.abs(roll)  > 30 ? '#f87171' : Math.abs(roll)  > 15 ? '#fbbf24' : '#a78bfa';

  return (
    <div className="bg-slate-900/70 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden shadow-xl">
      {/* Header */}
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3 border-b border-slate-700/40">
        <div className="p-1.5 rounded-lg bg-slate-700/50">
          <svg className="w-4 h-4 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
          </svg>
        </div>
        <h3 className="text-sm font-semibold text-slate-200 tracking-wide">IMU Orientation</h3>
        <span className="ml-auto text-[10px] font-mono bg-slate-800/60 px-2 py-0.5 rounded text-slate-500">BNO08x</span>
      </div>

      <div className="px-4 py-4">
        {/* Compass + stats row */}
        <div className="flex gap-4 items-center">
          {/* Compass */}
          <div className="flex-shrink-0">
            <CompassRose yaw={yaw} size={140} />
          </div>

          {/* Right column */}
          <div className="flex-1 flex flex-col gap-2.5">
            {/* Heading */}
            <div className="bg-slate-950/60 rounded-xl px-3 py-3 text-center ring-1 ring-slate-700/40">
              <p className="text-[9px] uppercase tracking-[0.15em] text-slate-500 mb-0.5">Heading</p>
              <p className="text-3xl font-mono font-bold text-cyan-400 leading-none">
                {yaw.toFixed(1)}<span className="text-base text-cyan-600">°</span>
              </p>
              <p className="text-sm font-bold text-slate-300 mt-0.5">{cardinal}</p>
            </div>

            {/* Pitch + Roll inline */}
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-slate-950/60 rounded-lg px-2 py-2 text-center ring-1 ring-slate-700/40">
                <p className="text-[8px] text-slate-500 uppercase leading-none mb-1">Pitch</p>
                <p className="text-lg font-mono font-bold leading-none" style={{ color: pitchColor }}>
                  {pitch >= 0 ? '+' : ''}{pitch.toFixed(1)}°
                </p>
              </div>
              <div className="bg-slate-950/60 rounded-lg px-2 py-2 text-center ring-1 ring-slate-700/40">
                <p className="text-[8px] text-slate-500 uppercase leading-none mb-1">Roll</p>
                <p className="text-lg font-mono font-bold leading-none" style={{ color: rollColor }}>
                  {roll >= 0 ? '+' : ''}{roll.toFixed(1)}°
                </p>
              </div>
            </div>

            {/* Calibration */}
            <div className={`bg-slate-950/60 rounded-lg px-3 py-2 ring-1 ring-slate-700/40 flex items-center justify-between`}>
              <span className="text-[9px] text-slate-500 uppercase tracking-wider">Mag Cal</span>
              <div className="flex items-center gap-1.5">
                <span className="flex gap-0.5">
                  {Array.from({ length: 3 }, (_, i) => (
                    <span key={i} className={`w-2 h-2 rounded-full ${i < Math.round(acc) ? accColor.replace('text-', 'bg-') : 'bg-slate-700'}`} />
                  ))}
                </span>
                <span className={`text-xs font-semibold ${accColor}`}>{accLabel}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Pitch / Roll bars */}
        <div className="mt-3 space-y-2 bg-slate-950/40 rounded-xl p-3 ring-1 ring-slate-700/30">
          <AttitudeBar label="Pitch" value={pitch} color="#34d399" />
          <AttitudeBar label="Roll"  value={roll}  color="#a78bfa" />
        </div>
      </div>
    </div>
  );
}

// ── SafetyIMUBar — Compact horizontal panel for ControlView ──────────────────
export function SafetyIMUBar() {
  const { safetyStatus, imuData, safetyEnabled, toggleSafety } = useMQTT();

  const zone  = safetyStatus?.zone   ?? 'safe';
  const th    = safetyStatus?.thresholds ?? { danger: 150, caution: 250, slow: 500 };
  const tof   = safetyStatus?.tof    ?? {};
  const zs    = Z[zone];
  const yaw   = imuData?.yaw   ?? 0;
  const pitch = imuData?.pitch ?? 0;
  const roll  = imuData?.roll  ?? 0;
  const acc   = imuData?.accuracy ?? 0;
  const isDanger = zone === 'danger';

  const cardinals  = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const cardinal   = cardinals[Math.round(yaw / 45) % 8] ?? 'N';
  const accColor   = acc >= 3 ? 'text-emerald-400' : acc >= 2 ? 'text-yellow-400' : acc >= 1 ? 'text-orange-400' : 'text-red-400';
  const pitchColor = Math.abs(pitch) > 30 ? '#f87171' : Math.abs(pitch) > 15 ? '#fbbf24' : '#34d399';
  const rollColor  = Math.abs(roll)  > 30 ? '#f87171' : Math.abs(roll)  > 15 ? '#fbbf24' : '#a78bfa';

  return (
    <div className="bg-slate-900/70 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden shadow-xl">
      {/* ── Top status bar ── */}
      <div className={`flex items-center gap-2.5 px-3 py-2 border-b border-slate-700/40 ${zs.bg}`}>
        {/* Zone */}
        <span className="relative flex h-2 w-2 flex-shrink-0">
          {isDanger && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />}
          <span className="relative rounded-full h-2 w-2" style={{ background: zs.hex }} />
        </span>
        <span className={`text-xs font-bold uppercase tracking-wider ${zs.text}`}>{zone}</span>
        <span className={`text-xs font-mono font-semibold ${zs.text}`}>{safetyStatus?.min_distance ?? '---'}<span className="text-[9px] text-slate-500 ml-0.5">mm</span></span>
        <span className={`text-xs ${zs.text} opacity-70`}>{Math.round((safetyStatus?.speed_multiplier ?? 1) * 100)}%</span>

        <span className="text-slate-700 text-xs">│</span>

        {/* IMU summary */}
        <span className="text-xs font-mono font-bold text-cyan-400">{yaw.toFixed(1)}°</span>
        <span className="text-xs font-semibold text-slate-400">{cardinal}</span>
        <span className="text-xs font-mono" style={{ color: pitchColor }}>P{pitch >= 0 ? '+' : ''}{pitch.toFixed(1)}°</span>
        <span className="text-xs font-mono" style={{ color: rollColor }}>R{roll >= 0 ? '+' : ''}{roll.toFixed(1)}°</span>

        <span className="text-slate-700 text-xs">│</span>
        <span className={`text-[9px] font-mono ${accColor}`}>Cal {Math.round(acc)}/3</span>

        <div className="flex-1" />

        {/* Safety toggle */}
        <button onClick={toggleSafety}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all flex-shrink-0 ${
            safetyEnabled
              ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/30'
              : 'bg-slate-700/60 text-slate-400 border-slate-600/40 hover:bg-slate-700'
          }`}>
          {safetyEnabled ? 'SAFE ✓' : 'SAFE ✗'}
        </button>
      </div>

      {/* ── Body: Robot diagram + Compass ── */}
      <div className="flex divide-x divide-slate-700/30">
        {/* Robot ToF diagram (xsmini) */}
        <div className="flex-1 bg-slate-950/40 flex items-center justify-center py-0.5">
          <RobotSensorView tof={tof} thresholds={th} xsmini />
        </div>

        {/* Compass + heading + P/R */}
        <div className="flex flex-col items-center justify-center gap-1.5 px-3 py-2 min-w-[120px]">
          <CompassRose yaw={yaw} size={88} />
          <div className="text-center">
            <p className="text-lg font-mono font-bold text-cyan-400 leading-none">
              {yaw.toFixed(1)}<span className="text-xs text-cyan-600/70">°</span>
            </p>
            <p className="text-xs font-bold text-slate-300 leading-none">{cardinal}</p>
          </div>
          <div className="flex gap-3">
            <div className="text-center">
              <p className="text-[7px] text-slate-500 uppercase leading-none">Pitch</p>
              <p className="text-[11px] font-mono font-bold" style={{ color: pitchColor }}>
                {pitch >= 0 ? '+' : ''}{pitch.toFixed(1)}°
              </p>
            </div>
            <div className="text-center">
              <p className="text-[7px] text-slate-500 uppercase leading-none">Roll</p>
              <p className="text-[11px] font-mono font-bold" style={{ color: rollColor }}>
                {roll >= 0 ? '+' : ''}{roll.toFixed(1)}°
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── SafetyCard — compact Safety-only card for ControlView right column ───────
export function SafetyCard({ className = '' }: { className?: string }) {
  const { safetyStatus, safetyEnabled, toggleSafety } = useMQTT();

  const zone = safetyStatus?.zone ?? 'safe';
  const th   = safetyStatus?.thresholds ?? { danger: 150, caution: 250, slow: 500 };
  const tof  = safetyStatus?.tof ?? {};
  const zs   = Z[zone];
  const isDanger = zone === 'danger';
  const speedPct = Math.round((safetyStatus?.speed_multiplier ?? 1) * 100);

  return (
    <div className={`bg-slate-900/70 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden shadow-xl flex flex-col h-full ${className}`}>
      {/* Header */}
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-2 flex-shrink-0">
        <svg className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
        </svg>
        <span className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">ToF Safety</span>
        <span className="text-[9px] text-slate-600 bg-slate-800/60 px-1 py-0.5 rounded font-mono ml-1">6×VL53L0X</span>
        <div className="flex-1" />
        {/* Zone pill */}
        <div className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-bold uppercase ${zs.bg} border ${zs.border}`}>
          <span className="relative flex h-1.5 w-1.5">
            {isDanger && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />}
            <span className="relative rounded-full h-1.5 w-1.5" style={{ background: zs.hex }} />
          </span>
          <span className={zs.text}>{zone}</span>
          <span className={`font-mono ${zs.text}`}>{safetyStatus?.min_distance ?? '---'}mm</span>
          <span className={`${zs.text} opacity-70`}>{speedPct}%</span>
        </div>
      </div>

      {/* Radar — fluid fills column width, flex-1 to grow */}
      <div className="px-1 pb-1 bg-slate-950/40 mx-2 mb-2 rounded-xl border border-slate-700/30 flex-1 flex items-center justify-center overflow-hidden min-h-0">
        <RobotSensorView tof={tof} thresholds={th} fluid />
      </div>

      {/* Safety toggle */}
      <div className="px-3 pb-2.5 flex-shrink-0">
        <button onClick={toggleSafety} className={`w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
          safetyEnabled
            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/25'
            : 'bg-slate-700/40 text-slate-400 border-slate-600/40 hover:bg-slate-700/60'
        }`}>
          <span className={`w-1.5 h-1.5 rounded-full ${safetyEnabled ? 'bg-emerald-400' : 'bg-slate-500'}`} />
          {safetyEnabled ? 'SAFETY ON' : 'SAFETY OFF'}
        </button>
      </div>
    </div>
  );
}

// ── Tilt status for IMU pitch/roll: easy-to-read for end users ─
function tiltStatus(maxTilt: number): { label: string; color: string; bg: string; ring: string } {
  if (maxTilt < 5)  return { label: 'Cân bằng',     color: '#34d399', bg: 'bg-emerald-500/15', ring: 'ring-emerald-500/30' };
  if (maxTilt < 15) return { label: 'Hơi nghiêng',  color: '#fbbf24', bg: 'bg-yellow-500/15',  ring: 'ring-yellow-500/30' };
  if (maxTilt < 25) return { label: 'Nghiêng',      color: '#fb923c', bg: 'bg-orange-500/15',  ring: 'ring-orange-500/30' };
  return                    { label: 'Nghiêng mạnh', color: '#f87171', bg: 'bg-red-500/15',     ring: 'ring-red-500/30' };
}

// ── BubbleLevel — smartphone-style level indicator showing pitch/roll as a bubble ─
function BubbleLevel({ pitch, roll, size = 64, maxAngle = 30 }: {
  pitch: number; roll: number; size?: number; maxAngle?: number;
}) {
  const r = size / 2;
  // roll → x offset (right tilt → bubble right); pitch → y offset (nose-down → bubble forward = up on screen)
  const cx = Math.max(-1, Math.min(1, roll / maxAngle));
  const cy = Math.max(-1, Math.min(1, -pitch / maxAngle));
  const maxR = r - 8;
  const dist = Math.hypot(cx, cy);
  const bx = (dist > 1 ? cx / dist : cx) * maxR;
  const by = (dist > 1 ? cy / dist : cy) * maxR;
  const tilt = Math.max(Math.abs(pitch), Math.abs(roll));
  const ts = tiltStatus(tilt);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {/* Outer ring */}
      <div className="absolute inset-0 rounded-full border-2 border-slate-700/60 bg-slate-950/40" />
      {/* Center crosshair */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="w-px h-full bg-slate-700/40" />
      </div>
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="h-px w-full bg-slate-700/40" />
      </div>
      {/* Inner level circle (target) */}
      <div
        className="absolute rounded-full border border-emerald-500/30"
        style={{
          width: 14, height: 14,
          left: r - 7, top: r - 7,
        }}
      />
      {/* Bubble — moves with tilt */}
      <div
        className="absolute rounded-full shadow-[0_0_8px_rgba(255,255,255,0.4)] transition-all duration-150"
        style={{
          width: 12, height: 12,
          background: ts.color,
          left: r - 6 + bx,
          top: r - 6 + by,
        }}
      />
    </div>
  );
}

// ── IMUCard — IMU card for ControlView,  compact=true → vertical square layout ─
export function IMUCard({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  const { imuData } = useMQTT();
  const { isDev } = useAppMode();

  const yaw   = imuData?.yaw   ?? 0;
  const pitch = imuData?.pitch ?? 0;
  const roll  = imuData?.roll  ?? 0;
  const acc   = imuData?.accuracy ?? 0;

  const cardinalsShort = ['B', 'ĐB', 'Đ', 'ĐN', 'N', 'TN', 'T', 'TB'];
  const cardinalsFull  = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];
  const cardinalIdx = ((Math.round(yaw / 45) % 8) + 8) % 8;
  const cardinal      = cardinalsShort[cardinalIdx] ?? 'B';
  const cardinalFull  = cardinalsFull[cardinalIdx]  ?? 'Bắc';
  const tilt = Math.max(Math.abs(pitch), Math.abs(roll));
  const ts = tiltStatus(tilt);
  const pitchColor = Math.abs(pitch) > 30 ? '#f87171' : Math.abs(pitch) > 15 ? '#fbbf24' : '#34d399';
  const rollColor  = Math.abs(roll)  > 30 ? '#f87171' : Math.abs(roll)  > 15 ? '#fbbf24' : '#a78bfa';
  const accColorHex = acc >= 3 ? '#34d399' : acc >= 2 ? '#fbbf24' : acc >= 1 ? '#fb923c' : '#f87171';
  const accLabel    = acc >= 3 ? 'Chuẩn' : acc >= 2 ? 'Tốt' : acc >= 1 ? 'Tạm' : 'Chưa hiệu chuẩn';

  if (compact) {
    // ── Compact vertical layout for 40%-width column ──
    // User-friendly: hướng la bàn tiếng Việt + bubble level + tilt status (no raw degrees by default)
    return (
      <div className={`bg-slate-900/70 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden shadow-xl flex flex-col h-full ${className}`}>
        {/* Header — 1 line */}
        <div className="flex items-center gap-1.5 px-2.5 pt-2 pb-1.5 flex-shrink-0">
          <svg className="w-3 h-3 text-slate-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
          </svg>
          <span className="text-[10px] font-bold text-slate-300 uppercase tracking-wider flex-1">Hướng & Cân bằng</span>
          {/* Cal dots — with tooltip-friendly label */}
          <div className="flex items-center gap-0.5" title={`Hiệu chuẩn: ${accLabel}`}>
            {Array.from({ length: 3 }, (_, i) => (
              <span key={i} className="w-1.5 h-1.5 rounded-full"
                style={{ background: i < Math.round(acc) ? accColorHex : '#334155' }} />
            ))}
          </div>
        </div>

        {/* Compass centered — flex-1 to take max vertical space */}
        <div className="flex-1 flex items-center justify-center min-h-0">
          <CompassRose yaw={yaw} size={104} />
        </div>

        {/* Heading — Vietnamese cardinal */}
        <div className="mx-2 mb-1 bg-slate-950/70 rounded-xl px-2 py-1 text-center ring-1 ring-slate-700/40 flex-shrink-0">
          <p className="text-[7px] uppercase tracking-widest text-slate-500 leading-none">Hướng</p>
          <p className="text-base font-bold text-cyan-400 leading-tight">
            {cardinalFull}
            {isDev && (
              <span className="ml-1.5 font-mono text-[10px] text-cyan-600">
                {yaw.toFixed(0)}°
              </span>
            )}
          </p>
        </div>

        {/* Tilt status + bubble level — friendly view */}
        <div className={`mx-2 mb-2 rounded-xl px-2 py-1.5 flex items-center gap-2 ring-1 ${ts.bg} ${ts.ring} flex-shrink-0`}>
          <BubbleLevel pitch={pitch} roll={roll} size={48} maxAngle={30} />
          <div className="flex-1 min-w-0">
            <p className="text-[8px] uppercase tracking-widest text-slate-400 leading-none">Độ nghiêng</p>
            <p className="text-[12px] font-bold leading-tight truncate" style={{ color: ts.color }}>
              {ts.label}
            </p>
            {isDev && (
              <p className="text-[9px] font-mono text-slate-500 leading-tight">
                P <span style={{ color: pitchColor }}>{pitch >= 0 ? '+' : ''}{pitch.toFixed(1)}°</span>
                <span className="mx-0.5">·</span>
                R <span style={{ color: rollColor }}>{roll >= 0 ? '+' : ''}{roll.toFixed(1)}°</span>
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── Default horizontal layout ──
  return (
    <div className={`bg-slate-900/70 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden shadow-xl ${className}`}>
      {/* Header */}
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
        <svg className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
        </svg>
        <span className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">IMU</span>
        <span className="text-[9px] text-slate-600 bg-slate-800/60 px-1 py-0.5 rounded font-mono ml-1">BNO08x</span>
        <div className="flex items-center gap-1 ml-auto">
          {Array.from({ length: 3 }, (_, i) => (
            <span key={i} className="w-2 h-2 rounded-full"
              style={{ background: i < Math.round(acc) ? accColorHex : '#334155' }} />
          ))}
          <span className="text-[10px] font-mono ml-1" style={{ color: accColorHex }}>
            {acc >= 3 ? 'Cal' : acc >= 2 ? 'Good' : acc >= 1 ? 'Fair' : 'Uncal'}
          </span>
        </div>
      </div>

      {/* Body: compass left, data right */}
      <div className="flex items-center gap-2.5 px-3 pb-3">
        <CompassRose yaw={yaw} size={76} />

        <div className="flex-1 flex flex-col gap-1.5">
          {/* Heading */}
          <div className="bg-slate-950/60 rounded-lg px-2 py-1.5 text-center ring-1 ring-slate-700/40">
            <p className="text-[8px] uppercase tracking-widest text-slate-500 leading-none">Heading</p>
            <p className="text-xl font-mono font-bold text-cyan-400 leading-tight">
              {yaw.toFixed(0)}<span className="text-xs text-cyan-600">°</span>
              <span className="text-sm font-bold text-slate-300 ml-1">{cardinal}</span>
            </p>
          </div>
          {/* Pitch + Roll */}
          <div className="grid grid-cols-2 gap-1.5">
            <div className="bg-slate-950/60 rounded-lg px-2 py-1.5 text-center ring-1 ring-slate-700/40">
              <p className="text-[8px] text-slate-500 uppercase leading-none">Pitch</p>
              <p className="text-sm font-mono font-bold" style={{ color: pitchColor }}>
                {pitch >= 0 ? '+' : ''}{pitch.toFixed(1)}°
              </p>
            </div>
            <div className="bg-slate-950/60 rounded-lg px-2 py-1.5 text-center ring-1 ring-slate-700/40">
              <p className="text-[8px] text-slate-500 uppercase leading-none">Roll</p>
              <p className="text-sm font-mono font-bold" style={{ color: rollColor }}>
                {roll >= 0 ? '+' : ''}{roll.toFixed(1)}°
              </p>
            </div>
          </div>
          {/* Attitude bars */}
          <div className="bg-slate-950/40 rounded-lg p-1.5 ring-1 ring-slate-700/30 space-y-1">
            <AttitudeBar label="P" value={pitch} maxAngle={45} color="#34d399" />
            <AttitudeBar label="R" value={roll}  maxAngle={45} color="#a78bfa" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function CombinedRobotPanel() {
  const { safetyStatus, imuData, safetyEnabled, toggleSafety,
          isMotorControllerOnline, isEncoderReaderOnline,
          motors, encoders } = useMQTT();

  const zone  = safetyStatus?.zone   ?? 'safe';
  const th    = safetyStatus?.thresholds ?? { danger: 150, caution: 250, slow: 500 };
  const tof   = safetyStatus?.tof    ?? {};
  const zs    = Z[zone];
  const isDanger = zone === 'danger';

  const yaw   = imuData?.yaw   ?? 0;
  const pitch = imuData?.pitch ?? 0;
  const roll  = imuData?.roll  ?? 0;
  const acc   = imuData?.accuracy ?? 0;

  const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const cardinal  = cardinals[Math.round(yaw / 45) % 8] ?? 'N';
  const pitchColor = Math.abs(pitch) > 30 ? '#f87171' : Math.abs(pitch) > 15 ? '#fbbf24' : '#34d399';
  const rollColor  = Math.abs(roll)  > 30 ? '#f87171' : Math.abs(roll)  > 15 ? '#fbbf24' : '#a78bfa';
  const accColorHex = acc >= 3 ? '#34d399' : acc >= 2 ? '#fbbf24' : acc >= 1 ? '#fb923c' : '#f87171';

  const motorList: { id: MotorPosition; label: string }[] = [
    { id: 'FL', label: 'Trước Trái' },
    { id: 'FR', label: 'Trước Phải' },
    { id: 'BL', label: 'Sau Trái' },
    { id: 'BR', label: 'Sau Phải' },
  ];

  const activeMotors = motors ? motorList.filter(({ id }) => {
    const m = motors[id]; return m?.direction !== 'stopped' && (m?.speed ?? 0) > 0;
  }).length : 0;

  const speedPct = Math.round((safetyStatus?.speed_multiplier ?? 1) * 100);

  return (
    <div className="bg-slate-900/70 backdrop-blur-sm rounded-2xl border border-slate-700/50 overflow-hidden shadow-xl">

      {/* ── Section 1: Safety ── */}
      <div className="px-3 pt-3 pb-2">
        {/* Safety header row */}
        <div className="flex items-center gap-2 mb-2">
          <svg className="w-4 h-4 text-slate-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
          </svg>
          <span className="text-xs font-semibold text-slate-300 tracking-wide uppercase">ToF Safety</span>
          <span className="text-[9px] font-mono text-slate-500 bg-slate-800/60 px-1.5 py-0.5 rounded ml-1">6×VL53L0X</span>
          <div className="flex-1" />
          {/* Zone badge */}
          <div className={`flex items-center gap-1.5 px-2 py-1 rounded-lg ${zs.bg} border ${zs.border}`}>
            <span className="relative flex h-2 w-2">
              {isDanger && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />}
              <span className="relative rounded-full h-2 w-2" style={{ background: zs.hex }} />
            </span>
            <span className={`text-xs font-bold uppercase tracking-wider ${zs.text}`}>{zone}</span>
            <span className={`text-xs font-mono font-semibold ${zs.text}`}>
              {safetyStatus?.min_distance ?? '---'}<span className="text-[9px] text-slate-500 ml-0.5">mm</span>
            </span>
            <span className={`text-xs ${zs.text} opacity-70 ml-1`}>{speedPct}%</span>
          </div>
        </div>

        {/* Radar — fluid fills full width */}
        <div className="bg-slate-950/50 rounded-xl border border-slate-700/30 overflow-hidden">
          <RobotSensorView tof={tof} thresholds={th} fluid />
        </div>

        {/* Safety toggle */}
        <button onClick={toggleSafety} className={`mt-2 w-full flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold border transition-all ${
          safetyEnabled
            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/25'
            : 'bg-slate-700/40 text-slate-400 border-slate-600/40 hover:bg-slate-700/60'
        }`}>
          <span className={`w-2 h-2 rounded-full ${safetyEnabled ? 'bg-emerald-400' : 'bg-slate-500'}`} />
          {safetyEnabled ? 'SAFETY ON' : 'SAFETY OFF'}
        </button>
      </div>

      {/* ── Divider ── */}
      <div className="h-px bg-slate-700/50 mx-3" />

      {/* ── Section 2: IMU — compact horizontal strip ── */}
      <div className="px-3 py-2.5">
        {/* IMU header */}
        <div className="flex items-center gap-2 mb-2">
          <svg className="w-4 h-4 text-slate-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
          </svg>
          <span className="text-xs font-semibold text-slate-300 tracking-wide uppercase">IMU Orientation</span>
          <span className="text-[9px] font-mono text-slate-500 bg-slate-800/60 px-1.5 py-0.5 rounded ml-1">BNO08x</span>
          {/* Calibration dots */}
          <div className="flex items-center gap-1 ml-auto">
            {Array.from({ length: 3 }, (_, i) => (
              <span key={i} className="w-2 h-2 rounded-full"
                style={{ background: i < Math.round(acc) ? accColorHex : '#334155' }} />
            ))}
            <span className="text-[10px] font-mono ml-1" style={{ color: accColorHex }}>
              {acc >= 3 ? 'Cal' : acc >= 2 ? 'Good' : acc >= 1 ? 'Fair' : 'Uncal'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Compass */}
          <div className="flex-shrink-0">
            <CompassRose yaw={yaw} size={80} />
          </div>

          {/* Heading */}
          <div className="bg-slate-950/60 rounded-xl px-3 py-2 text-center ring-1 ring-slate-700/40 flex-shrink-0 w-20">
            <p className="text-[8px] uppercase tracking-widest text-slate-500 leading-none mb-0.5">HDG</p>
            <p className="text-xl font-mono font-bold text-cyan-400 leading-none">
              {yaw.toFixed(0)}<span className="text-xs text-cyan-600">°</span>
            </p>
            <p className="text-sm font-bold text-slate-300 mt-0.5">{cardinal}</p>
          </div>

          {/* Pitch / Roll + bars */}
          <div className="flex-1 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-slate-950/60 rounded-lg px-2 py-1.5 text-center ring-1 ring-slate-700/40">
                <p className="text-[8px] text-slate-500 uppercase leading-none mb-0.5">Pitch</p>
                <p className="text-sm font-mono font-bold leading-none" style={{ color: pitchColor }}>
                  {pitch >= 0 ? '+' : ''}{pitch.toFixed(1)}°
                </p>
              </div>
              <div className="bg-slate-950/60 rounded-lg px-2 py-1.5 text-center ring-1 ring-slate-700/40">
                <p className="text-[8px] text-slate-500 uppercase leading-none mb-0.5">Roll</p>
                <p className="text-sm font-mono font-bold leading-none" style={{ color: rollColor }}>
                  {roll >= 0 ? '+' : ''}{roll.toFixed(1)}°
                </p>
              </div>
            </div>
            <div className="bg-slate-950/40 rounded-lg p-2 ring-1 ring-slate-700/30 space-y-1.5">
              <AttitudeBar label="Pitch" value={pitch} color="#34d399" />
              <AttitudeBar label="Roll"  value={roll}  color="#a78bfa" />
            </div>
          </div>
        </div>
      </div>

      {/* ── Divider ── */}
      <div className="h-px bg-slate-700/50 mx-3" />

      {/* ── Section 3: Motor Grid ── */}
      <div className="px-3 py-2.5">
        {/* Motor header */}
        <div className="flex items-center gap-2 mb-2">
          <Activity className="w-4 h-4 text-kpatrol-400 flex-shrink-0" />
          <span className="text-xs font-semibold text-slate-300 tracking-wide uppercase">Động cơ</span>
          <div className="flex gap-1 ml-2">
            <div className={`w-2 h-2 rounded-full ${isMotorControllerOnline ? 'bg-green-400' : 'bg-red-400'}`} title="ESP32-S3" />
            <div className={`w-2 h-2 rounded-full ${isEncoderReaderOnline ? 'bg-green-400' : 'bg-orange-400'}`} title="Encoder" />
          </div>
          <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ml-auto ${
            activeMotors > 0 ? 'bg-green-500/20 text-green-400' : 'bg-slate-700/60 text-slate-400'
          }`}>{activeMotors}/4 hoạt động</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {motorList.map(({ id, label }) => {
            const motor    = motors?.[id];
            const encoder  = encoders?.[id];
            const spd      = motor?.speed ?? 0;
            const rpm      = encoder?.rpm ?? 0;
            const dir      = motor?.direction ?? 'stopped';
            const isRunning = dir !== 'stopped' && spd > 0;
            return (
              <div key={id} className={`p-2 rounded-lg transition-all ${
                isRunning ? 'bg-kpatrol-500/15 ring-1 ring-kpatrol-500/30' : 'bg-slate-800/50'
              }`}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-slate-200">{id}</span>
                  <span className="text-[9px] text-slate-500">{label}</span>
                  <div className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] ${
                    dir === 'forward'  ? 'bg-green-500/20 text-green-400' :
                    dir === 'backward' ? 'bg-orange-500/20 text-orange-400' :
                    'bg-slate-800 text-slate-500'
                  }`}>
                    {dir === 'forward'  && <ArrowUp    className="w-2.5 h-2.5" />}
                    {dir === 'backward' && <ArrowDown  className="w-2.5 h-2.5" />}
                    {dir === 'stopped'  && <Circle     className="w-2.5 h-2.5" />}
                    {dir === 'forward' ? 'FWD' : dir === 'backward' ? 'BWD' : 'STOP'}
                  </div>
                </div>
                <div className="flex justify-between">
                  <span>
                    <span className={`text-sm font-mono font-bold ${isRunning ? 'text-kpatrol-400' : 'text-slate-300'}`}>{spd}</span>
                    <span className="text-[9px] text-slate-500 ml-1">PWM</span>
                  </span>
                  <span>
                    <span className={`text-xs font-mono ${rpm > 0 ? 'text-kpatrol-400' : 'text-slate-400'}`}>{rpm.toFixed(0)}</span>
                    <span className="text-[9px] text-slate-500 ml-1">RPM</span>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default SafetyStatusCard;
