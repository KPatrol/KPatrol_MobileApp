'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Plus, Wifi, Battery, Clock, ChevronRight, AlertCircle, Loader2, Trash2 } from 'lucide-react';
import { useRobotContext } from '@/providers/RobotProvider';
import { useAuthContext } from '@/providers/AuthProvider';
import { Robot, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

// A robot is "online" if backend received a heartbeat within this window.
// Pi heartbeat interval = 5s; we allow 2 missed beats + slack.
const ONLINE_THRESHOLD_MS = 15_000;

function isRobotLive(robot: Robot, now: number): boolean {
  if (!robot.lastSeen) return false;
  const lastSeenMs = new Date(robot.lastSeen).getTime();
  if (Number.isNaN(lastSeenMs)) return false;
  return now - lastSeenMs < ONLINE_THRESHOLD_MS;
}

export default function RobotsPage() {
  const router = useRouter();
  const { user, logout } = useAuthContext();
  const { robots, isLoading, selectedRobot, selectRobot, refreshRobots, createRobot, removeRobot } = useRobotContext();

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSerial, setNewSerial] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Tick clock + auto-refresh robot list so online status stays fresh.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 3000);
    const refresh = setInterval(() => refreshRobots(), 5000);
    return () => { clearInterval(tick); clearInterval(refresh); };
  }, [refreshRobots]);

  const handleSelect = (robot: Robot) => {
    selectRobot(robot);
    router.push('/');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newSerial.trim()) {
      setCreateError('Tên và mã serial là bắt buộc');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      await createRobot({ name: newName.trim(), serialNumber: newSerial.trim(), description: newDesc.trim() || undefined });
      setShowCreate(false);
      setNewName(''); setNewSerial(''); setNewDesc('');
    } catch (err) {
      if (err instanceof ApiError) {
        setCreateError(err.message);
      } else {
        setCreateError('Không thể kết nối tới máy chủ. Vui lòng thử lại.');
      }
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Xóa robot này? Hành động không thể hoàn tác.')) return;
    setDeletingId(id);
    await removeRobot(id);
    setDeletingId(null);
  };

  const statusColor = (live: boolean, raw?: string) => {
    if (live) return 'text-green-400';
    if (raw?.toLowerCase() === 'error') return 'text-red-400';
    return 'text-gray-500';
  };

  return (
    <div className="min-h-screen bg-dark-bg flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-4 border-b border-dark-border">
        <div className="flex items-center gap-3">
          <div className="relative w-10 h-10 rounded-xl bg-gradient-to-br from-primary/20 to-primary/5 ring-1 ring-primary/30 overflow-hidden flex items-center justify-center">
            <Image
              src="/robots/robot_top_view.png"
              alt="K-Patrol"
              width={36}
              height={36}
              className="object-contain drop-shadow-[0_0_6px_rgba(34,211,238,0.5)]"
              priority
            />
          </div>
          <div>
            <h1 className="text-white font-semibold text-sm">K-Patrol</h1>
            <p className="text-dark-muted text-xs">{user?.name ?? user?.email}</p>
          </div>
        </div>
        <button
          onClick={logout}
          className="text-dark-muted hover:text-white text-sm transition-colors"
        >
          Đăng xuất
        </button>
      </header>

      {/* Main */}
      <main className="flex-1 px-6 py-8 max-w-2xl mx-auto w-full">
        <div className="mb-6">
          <h2 className="text-white text-xl font-bold">Chọn Robot</h2>
          <p className="text-dark-muted text-sm mt-1">Chọn robot bạn muốn điều khiển</p>
        </div>

        {/* Robot List */}
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
          </div>
        ) : robots.length === 0 ? (
          <div className="text-center py-16">
            <div className="relative w-32 h-32 mx-auto mb-4 opacity-60">
              <div className="absolute inset-0 rounded-full bg-primary/10 blur-2xl" />
              <Image
                src="/robots/robot_main.png"
                alt=""
                fill
                sizes="128px"
                className="object-contain"
              />
            </div>
            <p className="text-dark-muted">Chưa có robot nào. Hãy thêm robot mới.</p>
          </div>
        ) : (
          <div className="space-y-3 mb-6">
            {robots.map((robot) => {
              const live = isRobotLive(robot, now);
              return (
              <div
                key={robot.id}
                className={cn(
                  'group relative rounded-xl border bg-dark-surface transition-all',
                  selectedRobot?.id === robot.id
                    ? 'border-primary/60 ring-1 ring-primary/30'
                    : 'border-dark-border hover:border-dark-muted',
                )}
              >
                <button
                  onClick={() => handleSelect(robot)}
                  className="w-full p-4 flex items-center gap-4 text-left"
                >
                  {/* Robot avatar */}
                  <div className={cn(
                    'relative w-20 h-20 rounded-xl shrink-0 overflow-hidden ring-1 transition-all',
                    live
                      ? 'bg-gradient-to-br from-primary/20 to-blue-600/10 ring-primary/40 shadow-[0_0_12px_rgba(34,211,238,0.25)]'
                      : 'bg-slate-900/60 ring-dark-border'
                  )}>
                    <Image
                      src="/robots/robot_top_view.png"
                      alt={robot.name}
                      fill
                      sizes="80px"
                      className={cn(
                        'object-contain p-0.5 transition-all',
                        live ? 'drop-shadow-[0_0_4px_rgba(34,211,238,0.6)]' : 'grayscale opacity-60'
                      )}
                    />
                    {live && (
                      <span className="absolute top-1 right-1 w-3 h-3 rounded-full bg-green-400 ring-2 ring-dark-surface animate-pulse" />
                    )}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-white font-medium truncate">{robot.name}</span>
                      <span className={cn('text-xs font-bold uppercase tracking-wider', statusColor(live, robot.status))}>
                        ● {live ? 'ONLINE' : (robot.status ?? 'OFFLINE').toUpperCase()}
                      </span>
                    </div>
                    <p className="text-dark-muted text-xs mt-0.5 font-mono">{robot.serialNumber}</p>
                    {robot.lastSeen && (
                      <div className="flex items-center gap-1 mt-1">
                        <Clock className="w-3 h-3 text-dark-muted" />
                        <span className="text-xs text-dark-muted">
                          {new Date(robot.lastSeen).toLocaleString('vi-VN')}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Battery + arrow */}
                  <div className="flex items-center gap-3 shrink-0">
                    {robot.batteryLevel != null && (
                      <div className="flex items-center gap-1">
                        <Battery className={cn(
                          'w-4 h-4',
                          robot.batteryLevel > 50 ? 'text-green-400' :
                          robot.batteryLevel > 20 ? 'text-yellow-400' : 'text-red-400'
                        )} />
                        <span className="text-xs text-dark-muted">{robot.batteryLevel}%</span>
                      </div>
                    )}
                    <ChevronRight className="w-4 h-4 text-dark-muted" />
                  </div>
                </button>

                {/* Delete button */}
                <button
                  onClick={(e) => { e.stopPropagation(); handleDelete(robot.id); }}
                  className="absolute top-3 right-10 opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-red-500/20"
                  title="Xóa robot"
                >
                  {deletingId === robot.id ? (
                    <Loader2 className="w-4 h-4 text-red-400 animate-spin" />
                  ) : (
                    <Trash2 className="w-4 h-4 text-red-400" />
                  )}
                </button>
              </div>
              );
            })}
          </div>
        )}

        {/* Add Robot */}
        {showCreate ? (
          <form onSubmit={handleCreate} className="rounded-xl border border-dark-border bg-dark-surface p-5 space-y-4">
            <h3 className="text-white font-semibold">Thêm Robot Mới</h3>

            <div>
              <label className="block text-dark-muted text-xs mb-1">Tên robot *</label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="VD: K-Patrol #1"
                className="w-full bg-dark-bg border border-dark-border rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="block text-dark-muted text-xs mb-1">Mã Serial *</label>
              <input
                type="text"
                value={newSerial}
                onChange={(e) => setNewSerial(e.target.value.toUpperCase())}
                placeholder="VD: KPATROL-001"
                className="w-full bg-dark-bg border border-dark-border rounded-lg px-3 py-2 text-white text-sm font-mono focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="block text-dark-muted text-xs mb-1">Mô tả</label>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Tùy chọn"
                className="w-full bg-dark-bg border border-dark-border rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-primary"
              />
            </div>

            {createError && (
              <div className="flex items-center gap-2 text-red-400 text-sm">
                <AlertCircle className="w-4 h-4" />
                {createError}
              </div>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => { setShowCreate(false); setCreateError(''); }}
                className="flex-1 py-2 rounded-lg border border-dark-border text-dark-muted hover:text-white text-sm transition-colors"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creating}
                className="flex-1 py-2 rounded-lg bg-primary hover:bg-primary/80 text-white font-medium text-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {creating && <Loader2 className="w-4 h-4 animate-spin" />}
                Thêm Robot
              </button>
            </div>
          </form>
        ) : (
          <button
            onClick={() => setShowCreate(true)}
            className="w-full py-3 rounded-xl border border-dashed border-dark-border hover:border-primary/50 text-dark-muted hover:text-white flex items-center justify-center gap-2 transition-all text-sm"
          >
            <Plus className="w-4 h-4" />
            Thêm Robot Mới
          </button>
        )}

        {/* Refresh */}
        <div className="mt-4 text-center">
          <button
            onClick={refreshRobots}
            className="text-dark-muted hover:text-white text-xs transition-colors flex items-center gap-1 mx-auto"
          >
            <Wifi className="w-3 h-3" />
            Làm mới danh sách
          </button>
        </div>
      </main>
    </div>
  );
}
