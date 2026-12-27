import React, { useEffect, useState } from 'react';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  useMonitoringReportGroups,
  useSaveMonitoringReportGroups,
  type MonitoringReportGroup,
} from '../../hooks/useMonitoringQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';

interface MonitoringReportGroupsModalProps {
  open: boolean;
  onClose: () => void;
}

export const MonitoringReportGroupsModal: React.FC<MonitoringReportGroupsModalProps> = ({
  open,
  onClose,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const canManage = isAdminOrSuper(currentUser?.role);

  const { data: groups = [], isLoading } = useMonitoringReportGroups();
  const saveMutation = useSaveMonitoringReportGroups();

  const [drafts, setDrafts] = useState<MonitoringReportGroup[]>([]);
  const [newGroupName, setNewGroupName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      setDrafts(groups.map((g) => ({ ...g })));
      setNewGroupName('');
      setFormError(null);
    }, 0);
    return () => window.clearTimeout(id);
  }, [open, groups]);

  if (!open || !canManage) return null;

  const handleAddGroup = () => {
    setFormError(null);
    const trimmed = newGroupName.trim();
    if (trimmed.length < 2) {
      setFormError('Nama Master Grup minimal 2 karakter.');
      return;
    }
    if (drafts.some((g) => g.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setFormError(`Grup "${trimmed}" sudah ada.`);
      return;
    }
    const nextOrder =
      drafts.reduce(
        (m, g) => Math.max(m, g.order_shift_1, g.order_shift_2, g.order_shift_3),
        0
      ) + 1;
    setDrafts((prev) => [
      ...prev,
      {
        name: trimmed,
        order_shift_1: nextOrder,
        order_shift_2: nextOrder,
        order_shift_3: nextOrder,
        is_active: true,
      },
    ]);
    setNewGroupName('');
  };

  const updateRow = (idx: number, patch: Partial<MonitoringReportGroup>) => {
    setFormError(null);
    setDrafts((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleSaveAll = async () => {
    setFormError(null);
    const seen = new Set<string>();
    for (const g of drafts) {
      const n = g.name.trim();
      if (n.length < 2) {
        setFormError('Setiap nama grup minimal 2 karakter.');
        return;
      }
      const key = n.toLowerCase();
      if (seen.has(key)) {
        setFormError(`Duplikasi nama grup: "${n}".`);
        return;
      }
      seen.add(key);
    }

    try {
      await saveMutation.mutateAsync({
        groups: drafts.map((g) => ({
          ...g,
          name: g.name.trim(),
          order_shift_1: Math.max(1, Math.round(Number(g.order_shift_1) || 1)),
          order_shift_2: Math.max(1, Math.round(Number(g.order_shift_2) || 1)),
          order_shift_3: Math.max(1, Math.round(Number(g.order_shift_3) || 1)),
        })),
        callerRole: currentUser?.role,
      });
      showRealtimeToast('Urutan Master Grup Laporan (WA & PDF) per Shift berhasil disimpan.', 'info', 4000);
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan Master Grup Laporan.');
    }
  };

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title="Atur Urutan Grup Laporan (WA & PDF)"
      icon="layers"
      size="xl"
      badge={<StatusBadge tone="waspada" label="Admin & Super Admin" icon="shield-check" />}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2 w-full">
          <TactileButton
            variant="secondary"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold"
          >
            Batal
          </TactileButton>
          <TactileButton
            variant="gold"
            icon="disk"
            iconVariant="sr"
            iconSize="sm"
            disabled={saveMutation.isPending || isLoading}
            onClick={() => void handleSaveAll()}
            className="px-5 py-2 text-xs font-bold"
          >
            {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Urutan Grup'}
          </TactileButton>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-400/25 text-xs text-sky-700 dark:text-sky-300 flex items-start gap-2.5">
          <FlaticonIcon name="info" variant="sr" size="sm" className="text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Atur urutan grup pada output <strong className="text-[#0f172a] dark:text-[#f8fafc]">WhatsApp &amp; PDF</strong>{' '}
            untuk masing-masing Shift. Grup yang tidak memiliki item pada Shift tertentu (mis.{' '}
            <code className="font-mono text-amber-800 dark:text-amber-300">Energy - Gas</code> di Shift 1/2) otomatis
            dilewati dan nomor urut grup tetap berurutan rapat (1, 2, 3, ...). Pengaturan ini tidak
            memengaruhi urutan pengisian teknisi.
          </p>
        </div>

        {formError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/45 text-xs text-red-700 dark:text-red-300 font-semibold">
            {formError}
          </div>
        )}

        {/* Tambah Grup Baru */}
        <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="Tambah Master Grup baru (mis. Engineering Room, Energy - Listrik)..."
            className="luxury-input flex-1 min-w-[220px] px-3 py-2 rounded-xl text-xs"
          />
          <TactileButton
            variant="gold"
            icon="plus"
            iconSize="xs"
            onClick={handleAddGroup}
            className="px-4 py-2 text-xs font-bold"
          >
            + Tambah Grup
          </TactileButton>
        </div>

        {/* Tabel Urutan Grup Per Shift */}
        <div className="bg-slate-50 dark:bg-[#0b1220] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-x-auto max-h-[50vh] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 uppercase sticky top-0 z-10">
              <tr>
                <th className="py-2.5 px-3 min-w-[220px]">Nama Master Grup</th>
                <th className="py-2.5 px-3 text-center w-28">Urutan Shift 1</th>
                <th className="py-2.5 px-3 text-center w-28">Urutan Shift 2</th>
                <th className="py-2.5 px-3 text-center w-28">Urutan Shift 3</th>
                <th className="py-2.5 px-3 text-center w-20">Aktif</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
              {drafts.map((g, idx) => (
                <tr key={g.id || `${g.name}-${idx}`} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                  <td className="py-2 px-3">
                    <input
                      type="text"
                      value={g.name}
                      onChange={(e) => updateRow(idx, { name: e.target.value })}
                      className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]"
                    />
                  </td>
                  <td className="py-2 px-3 text-center">
                    <input
                      type="number"
                      min={1}
                      value={g.order_shift_1}
                      onChange={(e) =>
                        updateRow(idx, { order_shift_1: Math.max(1, Number(e.target.value) || 1) })
                      }
                      aria-label={`Urutan Shift 1 ${g.name}`}
                      className="luxury-input w-20 px-2 py-1.5 rounded-lg text-center font-mono font-bold text-xs text-amber-800 dark:text-amber-300"
                    />
                  </td>
                  <td className="py-2 px-3 text-center">
                    <input
                      type="number"
                      min={1}
                      value={g.order_shift_2}
                      onChange={(e) =>
                        updateRow(idx, { order_shift_2: Math.max(1, Number(e.target.value) || 1) })
                      }
                      aria-label={`Urutan Shift 2 ${g.name}`}
                      className="luxury-input w-20 px-2 py-1.5 rounded-lg text-center font-mono font-bold text-xs text-sky-700 dark:text-sky-300"
                    />
                  </td>
                  <td className="py-2 px-3 text-center">
                    <input
                      type="number"
                      min={1}
                      value={g.order_shift_3}
                      onChange={(e) =>
                        updateRow(idx, { order_shift_3: Math.max(1, Number(e.target.value) || 1) })
                      }
                      aria-label={`Urutan Shift 3 ${g.name}`}
                      className="luxury-input w-20 px-2 py-1.5 rounded-lg text-center font-mono font-bold text-xs text-emerald-700 dark:text-emerald-300"
                    />
                  </td>
                  <td className="py-2 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={g.is_active}
                      onChange={(e) => updateRow(idx, { is_active: e.target.checked })}
                      className="accent-amber-600 dark:accent-[#f59e0b] w-4 h-4 cursor-pointer"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </DraggableModal>
  );
};
