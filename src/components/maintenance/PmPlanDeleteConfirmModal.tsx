import React from 'react';
import {
  normalizePmFrequency,
  type PmCanonicalFrequency,
} from '../../constants/pmFrequencies';
import { DraggableModal } from '../ui/DraggableModal';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { PmFrequencyBadge } from './PmFrequencyBadge';

export interface PmPlanDeleteTarget {
  id: string;
  plan_code?: string;
  mesin?: string;
  lokasi?: string;
  frekuensi?: string;
  catatan?: string;
  is_active?: boolean;
}

interface PmPlanDeleteConfirmModalProps {
  open: boolean;
  plan: PmPlanDeleteTarget | null;
  isDeleting?: boolean;
  isPausing?: boolean;
  onClose: () => void;
  onConfirmDelete: () => void | Promise<void>;
  /** Opsi alternatif: jeda/nonaktifkan sementara bila plan masih aktif */
  onPauseInstead?: (() => void | Promise<void>) | null;
}

export const PM_PLAN_DELETE_CONFIRM_MESSAGE =
  'Hapus program plan PM ini dari jadwal aktif? Data History PM yang sudah pernah dikerjakan akan TETAP AMAN dan tidak ikut terhapus.';

/**
 * Dialog konfirmasi hapus Program Plan PM (Soft Delete).
 * Menjamin teks konfirmasi konsisten, ramah Light/Dark theme, dan membedakan
 * secara tegas antara "Nonaktifkan / Jeda Sementara" vs "Hapus dari Jadwal Aktif".
 */
export const PmPlanDeleteConfirmModal: React.FC<PmPlanDeleteConfirmModalProps> = ({
  open,
  plan,
  isDeleting = false,
  isPausing = false,
  onClose,
  onConfirmDelete,
  onPauseInstead = null,
}) => {
  if (!open || !plan) return null;

  const effFreq: PmCanonicalFrequency = normalizePmFrequency(plan.frekuensi, plan.catatan);
  const busy = isDeleting || isPausing;
  const canPauseInstead = Boolean(onPauseInstead && plan.is_active !== false);

  return (
    <DraggableModal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title="Hapus Program Plan PM"
      icon="trash"
      size="sm"
      footerLeft={
        canPauseInstead ? (
          <TactileButton
            variant="secondary"
            disabled={busy}
            onClick={() => void onPauseInstead?.()}
            icon="eye-crossed"
            className="px-3 py-2 text-xs"
          >
            {isPausing ? 'Menjeda...' : 'Jeda Sementara Saja'}
          </TactileButton>
        ) : undefined
      }
      footer={
        <>
          <TactileButton
            variant="secondary"
            disabled={busy}
            onClick={onClose}
            className="px-3.5 py-2 text-xs"
          >
            Batal
          </TactileButton>
          <TactileButton
            variant="danger"
            disabled={busy}
            onClick={() => void onConfirmDelete()}
            icon="trash"
            className="px-4 py-2 text-xs"
          >
            {isDeleting ? 'Menghapus...' : 'Ya, Hapus Plan PM'}
          </TactileButton>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        {/* Ringkasan identitas Plan PM yang akan dihapus */}
        <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {plan.plan_code && (
              <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300">
                {plan.plan_code}
              </span>
            )}
            <PmFrequencyBadge frekuensi={effFreq} showShortCode />
          </div>
          {plan.mesin && (
            <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-snug">
              {plan.mesin}
            </p>
          )}
          {plan.lokasi && (
            <p className="text-[11px] text-[#475569] dark:text-slate-400">{plan.lokasi}</p>
          )}
        </div>

        {/* Pesan utama konfirmasi */}
        <p className="text-xs leading-relaxed text-[#0f172a] dark:text-slate-100 font-medium">
          {PM_PLAN_DELETE_CONFIRM_MESSAGE}
        </p>

        {/* Jaminan perlindungan History PM */}
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-300/70 dark:border-emerald-500/35 px-3 py-2.5 flex items-start gap-2.5">
          <FlaticonIcon
            name="shield-check"
            variant="sr"
            size="sm"
            className="text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5"
          />
          <div className="space-y-0.5 text-[11px] leading-relaxed text-emerald-900 dark:text-emerald-200">
            <p className="font-semibold">Data History PM 100% Tetap Utuh</p>
            <p className="opacity-90">
              Seluruh riwayat pengerjaan, hasil checklist, foto bukti, dan laporan cetak PM lama
              tetap tersimpan aman di History PM &amp; Kartu Mesin.
            </p>
          </div>
        </div>

        {/* Penjelasan beda Nonaktifkan/Jeda vs Hapus */}
        <div className="rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 px-3 py-2 text-[11px] text-[#475569] dark:text-slate-400 space-y-1">
          <p className="flex items-start gap-1.5">
            <FlaticonIcon name="eye-crossed" size="xs" className="shrink-0 mt-0.5 text-slate-500" />
            <span>
              <strong className="text-[#0f172a] dark:text-slate-200">Nonaktifkan / Jeda:</strong>{' '}
              hentikan sementara dan masih bisa diaktifkan kembali kapan saja.
            </span>
          </p>
          <p className="flex items-start gap-1.5">
            <FlaticonIcon name="trash" size="xs" className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            <span>
              <strong className="text-[#0f172a] dark:text-slate-200">Hapus Plan PM:</strong>{' '}
              hapus permanen dari daftar plan aktif &amp; jadwal bulanan (riwayat PM tetap tersimpan).
            </span>
          </p>
        </div>
      </div>
    </DraggableModal>
  );
};
