'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  ReactNode,
} from 'react';
import {
  alarmsApi,
  AlarmRule,
  AlarmRuleInput,
  AlarmTrigger,
  AlarmVocabulary,
  AlarmEventType,
} from '@/lib/api';
import {
  useAlarmSocket,
  type BatterySnapshot,
  type AlarmTriggerEvent,
  type PeripheralSnapshot,
} from '@/hooks/useAlarmSocket';
import { useAuthContext } from './AuthProvider';
import { useRobotContext } from './RobotProvider';
import { useToast } from '@/components/ui/Toast';

// Vietnamese labels for event types — kept in the provider so views and toasts
// stay consistent. Light/buzzer patterns are surfaced as raw codes; the wiring
// guide explains what each means and only operators set them.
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

interface AlarmContextValue {
  rules: AlarmRule[];
  triggers: AlarmTrigger[];
  vocabulary: AlarmVocabulary | null;
  battery: BatterySnapshot | null;
  /** V5.6: D1 R32 peripheral hub snapshot. `null` until the first push. */
  peripherals: PeripheralSnapshot | null;
  isLoading: boolean;
  refresh: () => Promise<void>;
  createRule: (dto: AlarmRuleInput) => Promise<AlarmRule | null>;
  updateRule: (ruleId: string, dto: Partial<AlarmRuleInput>) => Promise<AlarmRule | null>;
  removeRule: (ruleId: string) => Promise<boolean>;
  eventLabel: (eventType: string) => string;
}

const AlarmContext = createContext<AlarmContextValue | null>(null);

const MAX_TRIGGERS_IN_MEMORY = 100;

export function AlarmProvider({ children }: { children: ReactNode }) {
  const { token, isAuthenticated } = useAuthContext();
  const { selectedRobot } = useRobotContext();
  const { addToast } = useToast();

  const [rules, setRules] = useState<AlarmRule[]>([]);
  const [triggers, setTriggers] = useState<AlarmTrigger[]>([]);
  const [vocabulary, setVocabulary] = useState<AlarmVocabulary | null>(null);
  const [battery, setBattery] = useState<BatterySnapshot | null>(null);
  const [peripherals, setPeripherals] = useState<PeripheralSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const robotId = selectedRobot?.id ?? null;
  // Track which robotId the current REST snapshot belongs to so a robot switch
  // doesn't briefly display stale rules from the previous selection.
  const loadedForRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!isAuthenticated || !robotId) return;
    setIsLoading(true);
    try {
      const [rs, ts, vocab] = await Promise.all([
        alarmsApi.list(robotId),
        alarmsApi.listTriggers(robotId, 50),
        vocabulary ? Promise.resolve(vocabulary) : alarmsApi.vocabulary(),
      ]);
      loadedForRef.current = robotId;
      setRules(rs);
      setTriggers(ts);
      if (vocab) setVocabulary(vocab);
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, robotId, vocabulary]);

  // Reset state on robot switch / logout so the UI never shows the previous
  // robot's rules during the gap before refresh() completes.
  useEffect(() => {
    if (!isAuthenticated || !robotId) {
      setRules([]);
      setTriggers([]);
      setBattery(null);
      setPeripherals(null);
      loadedForRef.current = null;
      return;
    }
    if (loadedForRef.current !== robotId) {
      setRules([]);
      setTriggers([]);
      setBattery(null);
      setPeripherals(null);
    }
    refresh();
  }, [isAuthenticated, robotId, refresh]);

  const handleBattery = useCallback((snapshot: BatterySnapshot) => {
    setBattery(snapshot);
  }, []);

  const handlePeripherals = useCallback((snapshot: PeripheralSnapshot) => {
    setPeripherals(snapshot);
  }, []);

  const handleAlarmTrigger = useCallback(
    (evt: AlarmTriggerEvent) => {
      const eventLabel = EVENT_LABELS_VI[evt.event_type as AlarmEventType] ?? evt.event_type;
      addToast({
        type: 'warning',
        title: `Cảnh báo: ${eventLabel}`,
        message: evt.rule_name
          ? `Luật "${evt.rule_name}" kích hoạt còi (${evt.buzzer_pattern}) + đèn (${evt.light_pattern})`
          : `Còi: ${evt.buzzer_pattern} · Đèn: ${evt.light_pattern}`,
        duration: 8000,
      });
      // Prepend a local stub so the recent-history list updates instantly; the
      // real persisted row will arrive on the next refresh() with the same id.
      const stub: AlarmTrigger = {
        id: `live-${Date.now()}`,
        robotId: robotId ?? '',
        ruleId: evt.rule_id ?? null,
        ruleName: evt.rule_name ?? null,
        eventType: evt.event_type,
        lightPattern: evt.light_pattern,
        buzzerPattern: evt.buzzer_pattern,
        firedAt: new Date(evt.ts * 1000).toISOString(),
        data: evt.data ?? null,
      };
      setTriggers((prev) => [stub, ...prev].slice(0, MAX_TRIGGERS_IN_MEMORY));
    },
    [addToast, robotId],
  );

  useAlarmSocket({
    token,
    robotId,
    enabled: isAuthenticated && Boolean(token) && Boolean(robotId),
    onBattery: handleBattery,
    onAlarmTrigger: handleAlarmTrigger,
    onPeripherals: handlePeripherals,
  });

  const createRule = useCallback(
    async (dto: AlarmRuleInput): Promise<AlarmRule | null> => {
      if (!robotId) return null;
      try {
        const rule = await alarmsApi.create(robotId, dto);
        setRules((prev) => [rule, ...prev]);
        addToast({ type: 'success', title: 'Đã tạo luật cảnh báo', message: rule.name });
        return rule;
      } catch (err: any) {
        addToast({
          type: 'error',
          title: 'Tạo luật thất bại',
          message: err?.message ?? 'Lỗi không xác định',
        });
        return null;
      }
    },
    [robotId, addToast],
  );

  const updateRule = useCallback(
    async (ruleId: string, dto: Partial<AlarmRuleInput>): Promise<AlarmRule | null> => {
      if (!robotId) return null;
      try {
        const rule = await alarmsApi.update(robotId, ruleId, dto);
        setRules((prev) => prev.map((r) => (r.id === ruleId ? rule : r)));
        return rule;
      } catch (err: any) {
        addToast({
          type: 'error',
          title: 'Cập nhật luật thất bại',
          message: err?.message ?? 'Lỗi không xác định',
        });
        return null;
      }
    },
    [robotId, addToast],
  );

  const removeRule = useCallback(
    async (ruleId: string): Promise<boolean> => {
      if (!robotId) return false;
      const ok = await alarmsApi.remove(robotId, ruleId);
      if (ok) {
        setRules((prev) => prev.filter((r) => r.id !== ruleId));
        addToast({ type: 'success', title: 'Đã xoá luật cảnh báo' });
      } else {
        addToast({ type: 'error', title: 'Xoá luật thất bại' });
      }
      return ok;
    },
    [robotId, addToast],
  );

  const eventLabel = useCallback(
    (eventType: string) =>
      EVENT_LABELS_VI[eventType as AlarmEventType] ?? eventType,
    [],
  );

  const value = useMemo<AlarmContextValue>(
    () => ({
      rules,
      triggers,
      vocabulary,
      battery,
      peripherals,
      isLoading,
      refresh,
      createRule,
      updateRule,
      removeRule,
      eventLabel,
    }),
    [rules, triggers, vocabulary, battery, peripherals, isLoading, refresh, createRule, updateRule, removeRule, eventLabel],
  );

  return <AlarmContext.Provider value={value}>{children}</AlarmContext.Provider>;
}

export function useAlarmContext(): AlarmContextValue {
  const ctx = useContext(AlarmContext);
  if (!ctx) throw new Error('useAlarmContext must be used inside <AlarmProvider>');
  return ctx;
}
