import React, { useEffect, useMemo, useState } from 'react';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import {
  useDeleteMonitoringItem,
  useMergeAndDeleteMonitoringItem,
  type MonitoringItem,
  type MonitoringItemHistoryCheck,
} from '../../hooks/useMonitoringQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';

interface MonitoringDeleteMergeModalProps {
  open: boolean;
  onClose: () => void;
  sourceItem: MonitoringItem | null;
  historyInfo: MonitoringItemHistoryCheck | null;
  allItems: MonitoringItem[];
  onCompleted: (message: string) => void;
}

type DeleteStrategy = 'merge' | 'archive';

export const MonitoringDeleteMergeModal: React.FC<MonitoringDeleteMergeModalProps> = ({
  open,
  onClose,
  sourceItem,
  historyInfo,
  allItems,
  onCompleted,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const canDelete = isAdminOrSuper(currentUser?.role);

  const deleteMutation = useDeleteMonitoringItem();
  const mergeMutation = useMergeAndDeleteMonitoringItem();

  const [strategy, setStrategy] = useState<DeleteStrategy>('merge');
  const [targetItemId, setTargetItemId] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mergeCandidates = useMemo(() => {
    if (!sourceItem) return [];
    const activeOthers = allItems.filter(
      (it) => it.id !== sourceItem.id && it.is_active
    );
    if (activeOthers.length > 0) return activeOthers;
    return allItems.filter((it) => it.id !== sourceItem.id);
  }, [allItems, sourceItem]);

  useEffect(() => {
    if (!open || !sourceItem) return;
    const id = window.setTimeout(() => {
      setStrategy(mergeCandidates.length > 0 ? 'merge' : 'archive');
      setTargetItemId(mergeCandidates[0]?.id || '');
      setErrorMsg(null);
    }, 0);
    return () => window.clearTimeout(id);
  }, [open, sourceItem, mergeCandidates]);

  if (!open || !sourceItem || !historyInfo || !canDelete) return null;

  const historyCount = historyInfo.history_count || 0;
  const targetItem = mergeCandidates.find((c) => c.id === targetItemId) || null;
  const isBusy = deleteMutation.isPending || mergeMutation.isPending;

  const handleHardDelete = async () => {
    setErrorMsg(null);
    try {
      const res = await deleteMutation.mutateAsync({
        itemId: sourceItem.id,
        mode: 'hard_delete',
        callerRole: currentUser?.role,
      });
      const msg = `Titik ukur "${res.item_name}" (${res.item_code}) berhasil dihapus permanen dan urutan nomor diperbarui.`;
      showRealtimeToast(msg, 'info', 4000);
      onCompleted(msg);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus titik secara permanen.');
    }
  };

  const handleConfirmWithHistory = async () => {
    setErrorMsg(null);
    if (strategy === 'merge') {
      if (!targetItem) {
        setErrorMsg('Pilih titik tujuan penggabungan terlebih dahulu.');
        return;
      }
      try {
        const res = await mergeMutation.mutateAsync({
          sourceItemId: sourceItem.id,
          targetItemId: targetItem.id,
          callerRole: currentUser?.role,
        });
        const dupInfo =
          res.skipped_duplicate_count > 0
            ? ` (${res.skipped_duplicate_count} slot yang sudah terisi di titik tujuan dipertahankan)`
            : '';
        const msg = `Berhasil menggabungkan ${res.moved_count} riwayat dari "${res.source_name}" ke "${res.target_name}"${dupInfo} dan menghapus titik lama.`;
        showRealtimeToast(msg, 'info', 5000);
        onCompleted(msg);
        onClose();
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal menggabungkan riwayat titik.');
      }
      return;
    }

    try {
      const res = await deleteMutation.mutateAsync({
        itemId: sourceItem.id,
        mode: 'archive',
        callerRole: currentUser?.role,
      });
      const msg = `Titik ukur "${res.item_name}" (${res.item_code}) berhasil diarsipkan dari master setting. ${res.history_count} data riwayat lama tetap aman.`;
      showRealtimeToast(msg, 'info', 4500);
      onCompleted(msg);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengarsipkan titik ukur.');
    }
  };

  // ALUR 1: Belum memiliki riwayat data (history_count === 0)
  if (historyCount === 0) {
    return (
      <DraggableModal
        open={open}
        onClose={onClose}
        title="Konfirmasi Hapus Titik Ukur"
        icon="trash"
        size="sm"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <TactileButton
              variant="secondary"
              onClick={onClose}
              disabled={isBusy}
              className="px-4 py-2 text-xs font-semibold"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="danger"
              icon="trash"
              iconSize="sm"
              disabled={isBusy}
              onClick={() => void handleHardDelete()}
              className="px-4 py-2 text-xs font-bold"
            >
              {isBusy ? 'Menghapus...' : 'Hapus Permanen'}
            </TactileButton>
          </div>
        }
      >
        <div className="space-y-3">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/45 text-xs text-red-700 dark:text-red-300 font-semibold">
              {errorMsg}
            </div>
          )}

          <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-500/15 border border-red-500/35 flex items-start gap-3">
            <FlaticonIcon
              name="triangle-warning"
              variant="sr"
              size="lg"
              className="text-red-600 dark:text-red-400 shrink-0 mt-0.5"
            />
            <p className="text-xs text-[#0f172a] dark:text-[#f8fafc] leading-relaxed">
              Titik ukur <strong className="text-amber-800 dark:text-amber-300">&apos;{sourceItem.name}&apos;</strong> (
              <code className="font-mono text-red-700 dark:text-red-300">{sourceItem.code}</code>) belum memiliki
              riwayat monitoring. Hapus permanen dari sistem?
            </p>
          </div>
        </div>
      </DraggableModal>
    );
  }

  // ALUR 2: Sudah memiliki riwayat data (history_count > 0)
  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title="Hapus / Gabungkan Riwayat Titik Ukur"
      icon="triangle-warning"
      size="lg"
      badge={<StatusBadge tone="waspada" label={`${historyCount} Riwayat`} />}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2 w-full">
          <TactileButton
            variant="secondary"
            onClick={onClose}
            disabled={isBusy}
            className="px-4 py-2 text-xs font-semibold"
          >
            Batal
          </TactileButton>
          <TactileButton
            variant={strategy === 'merge' ? 'gold' : 'danger'}
            icon={strategy === 'merge' ? 'refresh' : 'trash'}
            iconSize="sm"
            disabled={isBusy || (strategy === 'merge' && !targetItem)}
            onClick={() => void handleConfirmWithHistory()}
            className="px-5 py-2 text-xs font-bold"
          >
            {isBusy
              ? 'Memproses...'
              : strategy === 'merge'
              ? 'Gabungkan & Hapus Titik Lama'
              : 'Arsipkan dari Master'}
          </TactileButton>
        </div>
      }
    >
      <div className="space-y-4">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/45 text-xs text-red-700 dark:text-red-300 font-semibold">
            {errorMsg}
          </div>
        )}

        <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-500/40 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
          <FlaticonIcon
            name="triangle-warning"
            variant="sr"
            size="md"
            className="text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
          />
          <p className="font-semibold leading-relaxed">
            Titik ukur <strong className="text-[#0f172a] dark:text-[#f8fafc]">&apos;{sourceItem.name}&apos;</strong> (
            <code className="font-mono">{sourceItem.code}</code>) memiliki{' '}
            <strong className="text-red-700 dark:text-red-300">{historyCount} data riwayat monitoring</strong>. Pilih
            tindakan agar laporan historis dan grafik tetap aman:
          </p>
        </div>

        {/* Opsi A — Gabungkan Riwayat ke Titik Lain (Merge) */}
        <div
          onClick={() => mergeCandidates.length > 0 && setStrategy('merge')}
          className={`p-4 rounded-2xl border transition cursor-pointer space-y-3 ${
            strategy === 'merge'
              ? 'bg-[#D4AF37]/[0.07] border-amber-400/60 dark:border-[#f59e0b]/40'
              : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="radio"
                name="delete-strategy"
                checked={strategy === 'merge'}
                disabled={mergeCandidates.length === 0}
                onChange={() => setStrategy('merge')}
                className="accent-amber-600 dark:accent-[#f59e0b]"
              />
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc]">
                    Opsi A — Gabungkan Riwayat ke Titik Lain (Merge)
                  </span>
                  <StatusBadge tone="gold" label="Direkomendasikan" />
                </div>
                <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5">
                  Pindahkan seluruh riwayat &amp; foto titik lama ke titik tujuan, lalu hapus titik
                  lama dari master.
                </p>
              </div>
            </label>
          </div>

          {strategy === 'merge' && (
            <div className="pl-6 space-y-3" onClick={(e) => e.stopPropagation()}>
              <div>
                <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                  Pilih Titik Tujuan Penggabungan *
                </label>
                <SearchableSelect
                  value={targetItemId}
                  onChange={(val) => setTargetItemId(val)}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                >
                  {mergeCandidates.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      #{cand.sort_order} · {cand.name} ({cand.code}) — {cand.area_zone} ·{' '}
                      {cand.group_name}
                      {!cand.is_active ? ' [Nonaktif]' : ''}
                    </option>
                  ))}
                </SearchableSelect>
              </div>

              {targetItem && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  Seluruh <strong className="text-amber-800 dark:text-amber-300">{historyCount}</strong> riwayat
                  monitoring &amp; foto dari{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">&apos;{sourceItem.name}&apos;</strong> akan
                  digabungkan ke{' '}
                  <strong className="text-emerald-700 dark:text-emerald-300">&apos;{targetItem.name}&apos;</strong>, dan{' '}
                  <strong className="text-red-700 dark:text-red-300">&apos;{sourceItem.name}&apos;</strong> akan
                  dihapus dari master. Lanjutkan?
                  <span className="block text-[11px] text-[#475569] dark:text-slate-400 mt-1">
                    Catatan: Jika pada Shift &amp; Tanggal yang sama titik tujuan sudah terisi,
                    data titik tujuan dipertahankan agar tidak duplikat.
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Opsi B — Hapus dari Master Tanpa Menggabungkan (Arsip / Soft-Delete) */}
        <div
          onClick={() => setStrategy('archive')}
          className={`p-4 rounded-2xl border transition cursor-pointer ${
            strategy === 'archive'
              ? 'bg-red-500/[0.08] border-red-500/55'
              : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
          }`}
        >
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="radio"
              name="delete-strategy"
              checked={strategy === 'archive'}
              onChange={() => setStrategy('archive')}
              className="accent-red-500 mt-0.5"
            />
            <div>
              <span className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc] block">
                Opsi B — Hapus dari Master Tanpa Menggabungkan (Arsip)
              </span>
              <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5 leading-relaxed">
                Titik disembunyikan dari daftar aktif Master Setting, Form Input, Teks WA, dan PDF,
                namun seluruh {historyCount} data riwayat lamanya tetap tersimpan utuh di tabel
                riwayat dengan nama &apos;{sourceItem.name}&apos;.
              </p>
            </div>
          </label>
        </div>
      </div>
    </DraggableModal>
  );
};
