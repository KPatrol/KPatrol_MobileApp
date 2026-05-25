'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  BatteryLow,
  BellRing,
  Clock,
  Edit3,
  Flame,
  Lightbulb,
  Plus,
  Power,
  Save,
  ShieldAlert,
  Siren,
  Trash2,
  UserRound,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { useAlarmContext } from '@/providers/AlarmProvider';
import { PeripheralPanel } from '@/components/peripherals/PeripheralPanel';
import {
  AlarmBuzzerPattern,
  AlarmEventType,
  AlarmLightPattern,
  AlarmRule,
  AlarmRuleInput,
  AlarmTimeWindow,
} from '@/lib/api';
import { cn } from '@/lib/utils';

const EVENT_LABELS_VI: Record<AlarmEventType, string> = {
  person: 'Phát hiện người',
  fire: 'Phát hiện cháy',
  battery_low: 'Pin yếu',
  battery_critical: 'Pin nguy hiểm',
  tipover: 'Robot bị lật',
  schedule: 'Theo khung giờ',
  system_error: 'Lỗi hệ thống',
  any_safety: 'Bất kỳ cảnh báo an toàn',
};

const EVENT_ICONS: Record<AlarmEventType, typeof UserRound> = {
  person: UserRound,
  fire: Flame,
  battery_low: BatteryLow,
  battery_critical: BatteryLow,
  tipover: AlertTriangle,
  schedule: Clock,
  system_error: ShieldAlert,
  any_safety: Siren,
};

const WEEKDAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

const DEFAULT_RULE: AlarmRuleInput = {
  name: '',
  eventType: 'person',
  enabled: true,
  continuousDurationS: 15,
  cooldownS: 30,
  lightPattern: 'WARN_BLINK',
  buzzerPattern: 'ALARM',
  windows: [],
};

function batteryStateColor(state: string | undefined): string {
  switch (state) {
    case 'full':
    case 'nominal':
      return 'text-emerald-300';
    case 'low':
      return 'text-amber-300';
    case 'critical':
      return 'text-rose-300';
    default:
      return 'text-slate-400';
  }
}

function batteryStateLabel(state: string | undefined): string {
  switch (state) {
    case 'full':
      return 'Đầy';
    case 'nominal':
      return 'Bình thường';
    case 'low':
      return 'Yếu';
    case 'critical':
      return 'Nguy hiểm';
    default:
      return 'Không xác định';
  }
}

function formatRelative(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '—';
  const diff = Math.floor((Date.now() - ts) / 1000);
  if (diff < 5) return 'vừa xong';
  if (diff < 60) return `${diff}s trước`;
  if (diff < 3600) return `${Math.floor(diff / 60)} phút trước`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} giờ trước`;
  return `${Math.floor(diff / 86400)} ngày trước`;
}

export function AlarmRulesView() {
  const {
    rules,
    triggers,
    vocabulary,
    battery,
    isLoading,
    refresh,
    createRule,
    updateRule,
    removeRule,
    eventLabel,
  } = useAlarmContext();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AlarmRule | null>(null);

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (rule: AlarmRule) => {
    setEditing(rule);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditing(null);
  };

  const handleToggle = async (rule: AlarmRule) => {
    await updateRule(rule.id, { enabled: !rule.enabled });
  };

  const handleDelete = async (rule: AlarmRule) => {
    if (typeof window !== 'undefined' && !window.confirm(`Xoá luật "${rule.name}"?`)) return;
    await removeRule(rule.id);
  };

  const sortedRules = useMemo(
    () => [...rules].sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    [rules],
  );

  return (
    <div className="md:h-full flex flex-col gap-3 md:gap-4 md:min-h-0">
      {/* Header */}
      <div className="relative shrink-0 overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900/80 via-slate-900/50 to-slate-950/90 border border-amber-500/30 backdrop-blur-sm shadow-[0_8px_32px_rgba(0,0,0,0.5)]">
        <div className="absolute -top-12 -right-8 w-48 h-48 rounded-full bg-amber-500/15 blur-3xl" />
        <div className="absolute -bottom-10 -left-10 w-44 h-44 rounded-full bg-rose-500/10 blur-3xl" />
        <div className="relative p-4 md:p-5 flex flex-col md:flex-row md:items-center gap-4">
          <div className="flex items-center gap-3 flex-1">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 ring-1 ring-amber-400/40 flex items-center justify-center shadow-[0_0_18px_rgba(251,191,36,0.3)]">
              <BellRing className="w-6 h-6 text-amber-300" />
            </div>
            <div>
              <h2 className="text-lg md:text-xl font-black text-white tracking-tight">
                Luật cảnh báo còi & đèn
              </h2>
              <p className="text-xs text-slate-400">
                Cấu hình khi nào còi báo động kích hoạt theo sự kiện và khung giờ
              </p>
            </div>
          </div>
          <button
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 ring-1 ring-amber-400/40 hover:ring-amber-300 font-bold transition-all shadow-[0_0_18px_rgba(251,191,36,0.2)]"
          >
            <Plus className="w-4 h-4" />
            Thêm luật mới
          </button>
        </div>
      </div>

      {/* Body — split: battery + rules left, history right */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 md:gap-4 flex-1 md:min-h-0">
        {/* Left: battery + rules */}
        <div className="lg:col-span-2 flex flex-col gap-3 md:gap-4 md:min-h-0">
          {/* Battery widget */}
          <div className="rounded-2xl bg-slate-900/60 border border-cyan-500/20 backdrop-blur-sm p-4">
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  'w-12 h-12 rounded-2xl flex items-center justify-center ring-1 shadow-[0_0_18px_rgba(34,211,238,0.2)]',
                  battery?.state === 'critical'
                    ? 'bg-rose-500/15 ring-rose-400/40'
                    : battery?.state === 'low'
                    ? 'bg-amber-500/15 ring-amber-400/40'
                    : 'bg-cyan-500/15 ring-cyan-400/40',
                )}
              >
                <Battery className={cn('w-6 h-6', batteryStateColor(battery?.state))} />
              </div>
              <div className="flex-1">
                <p className="text-[10px] uppercase tracking-widest text-slate-500">
                  Pin (INA219 · LFP 4S)
                </p>
                {battery ? (
                  <p className="text-2xl font-black text-white tracking-tight">
                    {battery.voltage.toFixed(2)} V
                    <span className="text-base text-slate-400 ml-2 font-bold">
                      ({battery.percent}%)
                    </span>
                  </p>
                ) : (
                  <p className="text-base text-slate-500 italic">
                    Chưa có dữ liệu pin — chờ telemetry…
                  </p>
                )}
              </div>
              <span
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-widest ring-1',
                  battery?.state === 'critical'
                    ? 'bg-rose-500/20 text-rose-200 ring-rose-400/40'
                    : battery?.state === 'low'
                    ? 'bg-amber-500/20 text-amber-200 ring-amber-400/40'
                    : battery?.state === 'full' || battery?.state === 'nominal'
                    ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40'
                    : 'bg-slate-800/60 text-slate-400 ring-slate-700/40',
                )}
              >
                {batteryStateLabel(battery?.state)}
              </span>
            </div>
          </div>

          {/* V5.6: D1 R32 peripheral hub — relay + DHT + status */}
          <PeripheralPanel />

          {/* Rules list */}
          <div className="flex-1 rounded-2xl bg-slate-900/60 border border-amber-500/20 backdrop-blur-sm p-4 flex flex-col md:min-h-0">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-black uppercase tracking-widest text-amber-300">
                Danh sách luật ({sortedRules.length})
              </h3>
              <button
                onClick={refresh}
                disabled={isLoading}
                className="text-[10px] uppercase tracking-widest text-slate-400 hover:text-cyan-300 transition-colors disabled:opacity-50"
              >
                {isLoading ? 'Đang tải…' : 'Làm mới'}
              </button>
            </div>

            {sortedRules.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-12">
                <div className="w-16 h-16 rounded-2xl bg-amber-500/10 ring-1 ring-amber-400/30 flex items-center justify-center mb-3">
                  <BellRing className="w-8 h-8 text-amber-300/70" />
                </div>
                <p className="text-slate-400 font-bold">Chưa có luật nào</p>
                <p className="text-xs text-slate-500 mt-1">
                  Bấm "Thêm luật mới" để cấu hình cảnh báo đầu tiên
                </p>
              </div>
            ) : (
              <div className="space-y-2 md:overflow-y-auto md:min-h-0 custom-scroll pr-1">
                {sortedRules.map((rule) => (
                  <RuleCard
                    key={rule.id}
                    rule={rule}
                    onEdit={() => openEdit(rule)}
                    onDelete={() => handleDelete(rule)}
                    onToggle={() => handleToggle(rule)}
                    label={eventLabel(rule.eventType)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: trigger history */}
        <div className="rounded-2xl bg-slate-900/60 border border-rose-500/20 backdrop-blur-sm p-4 flex flex-col md:min-h-0">
          <div className="flex items-center gap-2 mb-3">
            <Siren className="w-4 h-4 text-rose-300" />
            <h3 className="text-sm font-black uppercase tracking-widest text-rose-300">
              Lịch sử kích hoạt
            </h3>
            <span className="ml-auto text-[10px] uppercase tracking-widest text-slate-500">
              {triggers.length}
            </span>
          </div>

          {triggers.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
              <Siren className="w-10 h-10 text-rose-300/40 mb-2" />
              <p className="text-sm text-slate-400">Chưa có cảnh báo nào</p>
            </div>
          ) : (
            <div className="space-y-2 md:overflow-y-auto md:min-h-0 custom-scroll pr-1">
              {triggers.map((t) => (
                <TriggerCard key={t.id} trigger={t} label={eventLabel(t.eventType)} />
              ))}
            </div>
          )}
        </div>
      </div>

      {modalOpen && (
        <RuleModal
          rule={editing}
          vocabulary={vocabulary}
          onClose={closeModal}
          onSave={async (dto) => {
            if (editing) {
              const ok = await updateRule(editing.id, dto);
              if (ok) closeModal();
            } else {
              const ok = await createRule(dto);
              if (ok) closeModal();
            }
          }}
        />
      )}
    </div>
  );
}

// ── Rule card ────────────────────────────────────────────────────────────────

function RuleCard({
  rule,
  label,
  onEdit,
  onDelete,
  onToggle,
}: {
  rule: AlarmRule;
  label: string;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: () => void;
}) {
  const Icon = EVENT_ICONS[rule.eventType] ?? ShieldAlert;
  return (
    <div
      className={cn(
        'rounded-xl ring-1 p-3 transition-all',
        rule.enabled
          ? 'bg-slate-900/60 ring-amber-500/30 hover:ring-amber-400/50'
          : 'bg-slate-900/40 ring-slate-700/40 hover:ring-slate-600/50 opacity-70',
      )}
    >
      <div className="flex items-start gap-3">
        <div
          className={cn(
            'w-10 h-10 rounded-lg flex items-center justify-center ring-1 shrink-0',
            rule.enabled
              ? 'bg-amber-500/15 ring-amber-400/40'
              : 'bg-slate-800/60 ring-slate-700/40',
          )}
        >
          <Icon className={cn('w-5 h-5', rule.enabled ? 'text-amber-300' : 'text-slate-500')} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-black text-white text-sm truncate">{rule.name}</p>
            <span className="px-2 py-0.5 rounded text-[10px] uppercase tracking-widest font-bold bg-slate-800/60 text-slate-300 ring-1 ring-slate-700/50">
              {label}
            </span>
          </div>
          <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Lightbulb className="w-3 h-3" />
              {rule.lightPattern}
            </span>
            <span className="inline-flex items-center gap-1">
              <Volume2 className="w-3 h-3" />
              {rule.buzzerPattern}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {rule.continuousDurationS}s liên tục
            </span>
            <span className="inline-flex items-center gap-1">
              <Zap className="w-3 h-3" />
              cd {rule.cooldownS}s
            </span>
          </div>
          {rule.windows.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {rule.windows.map((w, i) => (
                <span
                  key={i}
                  className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-200 text-[10px] font-bold ring-1 ring-cyan-400/30"
                >
                  {w.start}–{w.end}
                  {w.weekdays.length > 0 && w.weekdays.length < 7 && (
                    <span className="ml-1 opacity-70">
                      ({w.weekdays.map((d) => WEEKDAY_LABELS[d]).join(',')})
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-1 shrink-0">
          <button
            onClick={onToggle}
            title={rule.enabled ? 'Tắt' : 'Bật'}
            className={cn(
              'p-1.5 rounded-lg ring-1 transition-all',
              rule.enabled
                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/40 hover:bg-emerald-500/25'
                : 'bg-slate-800/60 text-slate-500 ring-slate-700/40 hover:bg-slate-800',
            )}
          >
            <Power className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onEdit}
            title="Sửa"
            className="p-1.5 rounded-lg bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-400/40 hover:bg-cyan-500/25 transition-all"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onDelete}
            title="Xoá"
            className="p-1.5 rounded-lg bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/40 hover:bg-rose-500/25 transition-all"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Trigger card ─────────────────────────────────────────────────────────────

function TriggerCard({
  trigger,
  label,
}: {
  trigger: { firedAt: string; ruleName: string | null; eventType: string; lightPattern: string; buzzerPattern: string };
  label: string;
}) {
  return (
    <div className="rounded-lg bg-slate-900/60 ring-1 ring-rose-500/20 p-2.5">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs font-black text-rose-200 truncate">{label}</span>
        <span className="text-[10px] text-slate-500 shrink-0">{formatRelative(trigger.firedAt)}</span>
      </div>
      {trigger.ruleName && (
        <p className="text-[11px] text-slate-300 truncate">
          <span className="text-slate-500">Luật:</span> {trigger.ruleName}
        </p>
      )}
      <div className="flex items-center gap-3 mt-1 text-[10px] text-slate-400">
        <span className="inline-flex items-center gap-1">
          <Lightbulb className="w-2.5 h-2.5" />
          {trigger.lightPattern}
        </span>
        <span className="inline-flex items-center gap-1">
          <Volume2 className="w-2.5 h-2.5" />
          {trigger.buzzerPattern}
        </span>
      </div>
    </div>
  );
}

// ── Modal: create / edit rule ────────────────────────────────────────────────

function RuleModal({
  rule,
  vocabulary,
  onClose,
  onSave,
}: {
  rule: AlarmRule | null;
  vocabulary: ReturnType<typeof useAlarmContext>['vocabulary'];
  onClose: () => void;
  onSave: (dto: AlarmRuleInput) => Promise<void>;
}) {
  const [name, setName] = useState(rule?.name ?? DEFAULT_RULE.name);
  const [eventType, setEventType] = useState<AlarmEventType>(
    (rule?.eventType ?? DEFAULT_RULE.eventType) as AlarmEventType,
  );
  const [enabled, setEnabled] = useState<boolean>(rule?.enabled ?? true);
  const [continuousDurationS, setContinuousDurationS] = useState<number>(
    rule?.continuousDurationS ?? DEFAULT_RULE.continuousDurationS!,
  );
  const [cooldownS, setCooldownS] = useState<number>(rule?.cooldownS ?? DEFAULT_RULE.cooldownS!);
  const [lightPattern, setLightPattern] = useState<AlarmLightPattern>(
    (rule?.lightPattern ?? DEFAULT_RULE.lightPattern) as AlarmLightPattern,
  );
  const [buzzerPattern, setBuzzerPattern] = useState<AlarmBuzzerPattern>(
    (rule?.buzzerPattern ?? DEFAULT_RULE.buzzerPattern) as AlarmBuzzerPattern,
  );
  const [windows, setWindows] = useState<AlarmTimeWindow[]>(rule?.windows ?? []);
  // V5.15c9: notification channel toggles. Defaults: owner only (preserves
  // behaviour for rules created before the columns existed).
  const [notifyOwner, setNotifyOwner] = useState<boolean>(rule?.notifyOwner ?? true);
  const [notifyAdmins, setNotifyAdmins] = useState<boolean>(rule?.notifyAdmins ?? false);
  const [notifyEmailCsv, setNotifyEmailCsv] = useState<string>(rule?.notifyEmail ?? '');
  const [notifyZaloCsv, setNotifyZaloCsv] = useState<string>(
    Array.isArray(rule?.notifyZaloIds) ? rule!.notifyZaloIds!.join(', ') : '',
  );
  const [saving, setSaving] = useState(false);

  const eventTypes = vocabulary?.eventTypes ?? (Object.keys(EVENT_LABELS_VI) as AlarmEventType[]);
  const lightPatterns = vocabulary?.lightPatterns ?? ['OFF', 'WARN_BLINK', 'WARN_STROBE', 'BOTH_BLINK', 'SOS'];
  const buzzerPatterns = vocabulary?.buzzerPatterns ?? ['OFF', 'ON', 'BEEP', 'ALARM', 'SOS'];

  const addWindow = () => {
    setWindows((prev) => [...prev, { start: '08:00', end: '18:00', weekdays: [] }]);
  };

  const updateWindow = (idx: number, patch: Partial<AlarmTimeWindow>) => {
    setWindows((prev) => prev.map((w, i) => (i === idx ? { ...w, ...patch } : w)));
  };

  const removeWindow = (idx: number) => {
    setWindows((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleWeekday = (idx: number, day: number) => {
    setWindows((prev) =>
      prev.map((w, i) => {
        if (i !== idx) return w;
        const has = w.weekdays.includes(day);
        return {
          ...w,
          weekdays: has ? w.weekdays.filter((d) => d !== day) : [...w.weekdays, day].sort(),
        };
      }),
    );
  };

  const submit = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const extraZalo = notifyZaloCsv
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await onSave({
        name: name.trim(),
        eventType,
        enabled,
        continuousDurationS,
        cooldownS,
        lightPattern,
        buzzerPattern,
        windows,
        notifyOwner,
        notifyAdmins,
        notifyEmail: notifyEmailCsv.trim() || undefined,
        notifyZaloIds: extraZalo.length ? extraZalo : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-slate-950/70 backdrop-blur-md p-0 md:p-4">
      <div className="w-full md:max-w-2xl max-h-[90vh] md:max-h-[85vh] overflow-y-auto rounded-t-3xl md:rounded-3xl bg-slate-950 border border-amber-500/30 shadow-[0_-8px_32px_rgba(0,0,0,0.6)] md:shadow-[0_20px_60px_rgba(0,0,0,0.6)] custom-scroll">
        {/* Modal header */}
        <div className="sticky top-0 z-10 flex items-center justify-between p-4 border-b border-amber-500/20 bg-slate-950/95 backdrop-blur-xl">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 ring-1 ring-amber-400/40 flex items-center justify-center">
              <BellRing className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <h3 className="font-black text-white">
                {rule ? 'Sửa luật cảnh báo' : 'Tạo luật cảnh báo'}
              </h3>
              <p className="text-[10px] uppercase tracking-widest text-amber-300/70">
                Còi & đèn báo động
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg ring-1 ring-slate-700/40 hover:ring-slate-600/60 hover:bg-slate-800/40 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal body */}
        <div className="p-4 space-y-4">
          {/* Name */}
          <div>
            <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1">
              Tên luật
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="VD: Cảnh báo cháy ban đêm"
              className="w-full px-3 py-2 rounded-lg bg-slate-900/80 ring-1 ring-slate-700/50 focus:ring-amber-400/50 text-white text-sm placeholder-slate-600 outline-none transition-all"
            />
          </div>

          {/* Event type + enabled */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1">
                Sự kiện kích hoạt
              </label>
              <select
                value={eventType}
                onChange={(e) => setEventType(e.target.value as AlarmEventType)}
                className="w-full px-3 py-2 rounded-lg bg-slate-900/80 ring-1 ring-slate-700/50 focus:ring-amber-400/50 text-white text-sm outline-none transition-all"
              >
                {eventTypes.map((t) => (
                  <option key={t} value={t}>
                    {EVENT_LABELS_VI[t as AlarmEventType] ?? t} ({t})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1">
                Trạng thái
              </label>
              <button
                type="button"
                onClick={() => setEnabled((v) => !v)}
                className={cn(
                  'w-full px-3 py-2 rounded-lg ring-1 text-sm font-bold transition-all flex items-center justify-between',
                  enabled
                    ? 'bg-emerald-500/15 ring-emerald-400/40 text-emerald-200'
                    : 'bg-slate-900/60 ring-slate-700/40 text-slate-400',
                )}
              >
                <span>{enabled ? 'Đang bật' : 'Đang tắt'}</span>
                <Power className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Durations */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1">
                Thời gian liên tục (giây)
              </label>
              <input
                type="number"
                min={1}
                max={300}
                value={continuousDurationS}
                onChange={(e) => setContinuousDurationS(Math.max(1, Math.min(300, parseInt(e.target.value || '1', 10))))}
                className="w-full px-3 py-2 rounded-lg bg-slate-900/80 ring-1 ring-slate-700/50 focus:ring-amber-400/50 text-white text-sm outline-none transition-all"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Sự kiện phải xảy ra liên tục ít nhất bằng số giây này
              </p>
            </div>

            <div>
              <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1">
                Cooldown sau kích hoạt (giây)
              </label>
              <input
                type="number"
                min={0}
                max={3600}
                value={cooldownS}
                onChange={(e) => setCooldownS(Math.max(0, Math.min(3600, parseInt(e.target.value || '0', 10))))}
                className="w-full px-3 py-2 rounded-lg bg-slate-900/80 ring-1 ring-slate-700/50 focus:ring-amber-400/50 text-white text-sm outline-none transition-all"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Thời gian chờ trước khi cho phép kích hoạt lại
              </p>
            </div>
          </div>

          {/* Light + buzzer */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1">
                <Lightbulb className="w-3 h-3 inline mr-1" />
                Mẫu đèn (light pattern)
              </label>
              <select
                value={lightPattern}
                onChange={(e) => setLightPattern(e.target.value as AlarmLightPattern)}
                className="w-full px-3 py-2 rounded-lg bg-slate-900/80 ring-1 ring-slate-700/50 focus:ring-amber-400/50 text-white text-sm outline-none transition-all"
              >
                {lightPatterns.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1">
                <Volume2 className="w-3 h-3 inline mr-1" />
                Mẫu còi (buzzer pattern)
              </label>
              <select
                value={buzzerPattern}
                onChange={(e) => setBuzzerPattern(e.target.value as AlarmBuzzerPattern)}
                className="w-full px-3 py-2 rounded-lg bg-slate-900/80 ring-1 ring-slate-700/50 focus:ring-amber-400/50 text-white text-sm outline-none transition-all"
              >
                {buzzerPatterns.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Time windows */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-[11px] uppercase tracking-widest text-slate-400 font-bold">
                Khung giờ áp dụng
              </label>
              <button
                type="button"
                onClick={addWindow}
                className="inline-flex items-center gap-1 text-[10px] uppercase tracking-widest text-cyan-300 hover:text-cyan-200"
              >
                <Plus className="w-3 h-3" />
                Thêm khung giờ
              </button>
            </div>

            {windows.length === 0 ? (
              <p className="text-xs text-slate-500 italic px-3 py-2 rounded-lg bg-slate-900/40 ring-1 ring-slate-700/30">
                Không có khung giờ — luật luôn áp dụng 24/7
              </p>
            ) : (
              <div className="space-y-2">
                {windows.map((w, idx) => (
                  <div key={idx} className="rounded-lg bg-slate-900/60 ring-1 ring-cyan-500/20 p-2.5">
                    <div className="flex items-center gap-2 mb-2">
                      <input
                        type="time"
                        value={w.start}
                        onChange={(e) => updateWindow(idx, { start: e.target.value })}
                        className="px-2 py-1 rounded bg-slate-950/60 ring-1 ring-slate-700/50 focus:ring-cyan-400/50 text-white text-xs outline-none transition-all"
                      />
                      <span className="text-slate-500 text-xs">→</span>
                      <input
                        type="time"
                        value={w.end}
                        onChange={(e) => updateWindow(idx, { end: e.target.value })}
                        className="px-2 py-1 rounded bg-slate-950/60 ring-1 ring-slate-700/50 focus:ring-cyan-400/50 text-white text-xs outline-none transition-all"
                      />
                      <button
                        type="button"
                        onClick={() => removeWindow(idx)}
                        className="ml-auto p-1.5 rounded text-rose-300 hover:bg-rose-500/15 transition-all"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {WEEKDAY_LABELS.map((label, day) => {
                        const active = w.weekdays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => toggleWeekday(idx, day)}
                            className={cn(
                              'px-2 py-1 rounded text-[10px] font-black uppercase tracking-widest ring-1 transition-all',
                              active
                                ? 'bg-cyan-500/20 text-cyan-200 ring-cyan-400/40'
                                : 'bg-slate-900/40 text-slate-500 ring-slate-700/30 hover:ring-slate-600/50',
                            )}
                          >
                            {label}
                          </button>
                        );
                      })}
                      <span className="text-[10px] text-slate-500 self-center ml-1">
                        {w.weekdays.length === 0 ? '(Mọi ngày)' : `${w.weekdays.length} ngày`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* V5.15c9: Notification dispatch — who gets pinged when this rule fires.
              Robot light + buzzer above stay local; this section governs which
              email / Zalo recipients the backend NotificationService fans out to. */}
          <div className="space-y-3 pt-4 border-t border-slate-700/40">
            <div>
              <h4 className="text-sm font-black text-white uppercase tracking-widest">
                Thông báo khi kích hoạt
              </h4>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Chọn nơi nhận email/Zalo khi luật này phát sự kiện.
              </p>
            </div>
            <label className="flex items-start gap-3 cursor-pointer p-3 rounded-xl ring-1 ring-slate-700/40 bg-slate-950/40 hover:ring-amber-500/40 transition-all">
              <input
                type="checkbox"
                checked={notifyOwner}
                onChange={(e) => setNotifyOwner(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-amber-500"
              />
              <div className="flex-1">
                <span className="text-sm font-bold text-slate-100">Gửi tới chủ robot</span>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Email của tài khoản đang sở hữu robot này.
                </p>
              </div>
            </label>
            <label className="flex items-start gap-3 cursor-pointer p-3 rounded-xl ring-1 ring-slate-700/40 bg-slate-950/40 hover:ring-amber-500/40 transition-all">
              <input
                type="checkbox"
                checked={notifyAdmins}
                onChange={(e) => setNotifyAdmins(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-amber-500"
              />
              <div className="flex-1">
                <span className="text-sm font-bold text-slate-100">
                  Phát sóng tới đội phản ứng nhanh
                </span>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Danh sách <span className="font-mono">ALERT_RECIPIENTS_EMAIL</span> /
                  <span className="font-mono"> ALERT_RECIPIENTS_ZALO</span> trong cấu hình backend.
                </p>
              </div>
            </label>

            <div>
              <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1.5">
                Email bổ sung
                <span className="ml-2 text-slate-600 normal-case font-normal">
                  (phân tách bằng dấu phẩy)
                </span>
              </label>
              <input
                type="text"
                value={notifyEmailCsv}
                onChange={(e) => setNotifyEmailCsv(e.target.value)}
                placeholder="bao-ve@example.com, ky-thuat@example.com"
                className="w-full px-3 py-2 rounded-lg bg-slate-900/60 ring-1 ring-slate-700/60 text-slate-100 placeholder:text-slate-600 focus:ring-amber-400/60 focus:outline-none text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] uppercase tracking-widest text-slate-400 font-bold mb-1.5">
                Zalo user_id bổ sung
                <span className="ml-2 text-slate-600 normal-case font-normal">
                  (phân tách bằng dấu phẩy)
                </span>
              </label>
              <input
                type="text"
                value={notifyZaloCsv}
                onChange={(e) => setNotifyZaloCsv(e.target.value)}
                placeholder="123456789, 987654321"
                className="w-full px-3 py-2 rounded-lg bg-slate-900/60 ring-1 ring-slate-700/60 text-slate-100 placeholder:text-slate-600 focus:ring-amber-400/60 focus:outline-none text-sm font-mono"
              />
            </div>
          </div>
        </div>

        {/* Modal footer */}
        <div className="sticky bottom-0 z-10 flex items-center justify-end gap-2 p-4 border-t border-amber-500/20 bg-slate-950/95 backdrop-blur-xl">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg ring-1 ring-slate-700/50 text-slate-300 hover:bg-slate-800/40 transition-all text-sm font-bold"
          >
            Huỷ
          </button>
          <button
            onClick={submit}
            disabled={saving || !name.trim()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-50 disabled:cursor-not-allowed text-amber-200 ring-1 ring-amber-400/40 hover:ring-amber-300 transition-all text-sm font-black"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Đang lưu…' : 'Lưu luật'}
          </button>
        </div>
      </div>
    </div>
  );
}
