import React from 'react';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import type {
  MonitoringZoneProgressStatus,
  MonitoringZoneScope,
} from '../../hooks/useMonitoringQueries';
import { formatIsoToWibHHMM } from '../../utils/monitoringReportGenerator';

interface MonitoringAreaPickerModalProps {
  open: boolean;
  onClose: () => void;
  shift: number;
  logDate: string;
  areaLuarCount: number;
  areaDalamCount: number;
  areaLuarStatus: MonitoringZoneProgressStatus;
  areaDalamStatus: MonitoringZoneProgressStatus;
  areaLuarStartedAt?: string | null;
  areaLuarCompletedAt?: string | null;
  areaDalamStartedAt?: string | null;
  areaDalamCompletedAt?: string | null;
  onSelectScope: (scope: MonitoringZoneScope) => void;
}

function renderZoneStatusPill(status: MonitoringZoneProgressStatus) {
  if (status === 'selesai') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/45 text-emerald-700 dark:text-emerald-300">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
        Sudah Selesai
      </span>
    );
  }
  if (status === 'sedang_diisi') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 dark:bg-amber-500/15 border border-amber-500/50 text-amber-800 dark:text-amber-300">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
        Sedang Diisi
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400">
      <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
      Belum Diisi
    </span>
  );
}

export const MonitoringAreaPickerModal: React.FC<MonitoringAreaPickerModalProps> = ({
  open,
  onClose,
  shift,
  logDate,
  areaLuarCount,
  areaDalamCount,
  areaLuarStatus,
  areaDalamStatus,
  areaLuarStartedAt,
  areaLuarCompletedAt,
  areaDalamStartedAt,
  areaDalamCompletedAt,
  onSelectScope,
}) => {
  const totalCount = areaLuarCount + areaDalamCount;
  const bothDone = areaLuarStatus === 'selesai' && areaDalamStatus === 'selesai';
  const anyWorking = areaLuarStatus === 'sedang_diisi' || areaDalamStatus === 'sedang_diisi';

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`Pilih Area Pengisian • Shift ${shift}`}
      icon="map-marker"
      size="lg"
      footer={
        <TactileButton
          variant="secondary"
          onClick={onClose}
          className="px-4 py-2 text-xs font-semibold"
        >
          Batal
        </TactileButton>
      }
    >
      <div className="space-y-4">
        <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-400/25 text-xs text-sky-700 dark:text-sky-300 flex items-start gap-2.5">
          <FlaticonIcon name="refresh" variant="sr" size="sm" className="text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Sinkronisasi Real-Time Multi-Perangkat • Tanggal {logDate} (Shift {shift})
            </p>
            <p className="leading-relaxed text-sky-800 dark:text-sky-200/90">
              Pilih zona yang akan Anda kerjakan. Status <strong>Sedang Diisi</strong> /{' '}
              <strong>Sudah Selesai</strong> diperbarui langsung ke seluruh HP yang login pada akun
              ini, dan hasil Area Luar &amp; Area Dalam otomatis digabung tanpa saling menimpa.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {/* Pilihan 1: Area Luar */}
          <button
            type="button"
            disabled={areaLuarCount === 0}
            onClick={() => onSelectScope('Area Luar')}
            className="luxury-tactile w-full text-left p-4 rounded-2xl bg-white dark:bg-[#152033] border border-sky-500/35 hover:border-sky-400/70 hover:bg-sky-500/[0.06] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                  <FlaticonIcon name="map-marker" variant="sr" size="md" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc]">1. Area Luar</h4>
                  <p className="text-xs text-[#475569] dark:text-slate-400">
                    <strong className="text-sky-700 dark:text-sky-300">{areaLuarCount} titik aktif</strong> (Container
                    Reefer, Cold Storage Luar, Panel &amp; Meter Energi, dll.)
                  </p>
                </div>
              </div>
              {renderZoneStatusPill(areaLuarStatus)}
            </div>
            {(areaLuarStartedAt || areaLuarCompletedAt) && (
              <p className="text-[11px] font-mono text-[#475569] dark:text-slate-400 mt-2 pl-11">
                {areaLuarStartedAt ? `Mulai: ${formatIsoToWibHHMM(areaLuarStartedAt)} WIB` : ''}
                {areaLuarCompletedAt
                  ? ` • Selesai: ${formatIsoToWibHHMM(areaLuarCompletedAt)} WIB`
                  : ''}
              </p>
            )}
          </button>

          {/* Pilihan 2: Area Dalam */}
          <button
            type="button"
            disabled={areaDalamCount === 0}
            onClick={() => onSelectScope('Area Dalam')}
            className="luxury-tactile w-full text-left p-4 rounded-2xl bg-white dark:bg-[#152033] border border-emerald-500/35 hover:border-emerald-400/70 hover:bg-emerald-500/[0.06] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center text-emerald-700 dark:text-emerald-300 shrink-0">
                  <FlaticonIcon name="thermometer-half" variant="sr" size="md" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc]">2. Area Dalam</h4>
                  <p className="text-xs text-[#475569] dark:text-slate-400">
                    <strong className="text-emerald-700 dark:text-emerald-300">{areaDalamCount} titik aktif</strong> (CHRM,
                    Chiller Daging, Panel CHD, Ruang Produksi, dll.)
                  </p>
                </div>
              </div>
              {renderZoneStatusPill(areaDalamStatus)}
            </div>
            {(areaDalamStartedAt || areaDalamCompletedAt) && (
              <p className="text-[11px] font-mono text-[#475569] dark:text-slate-400 mt-2 pl-11">
                {areaDalamStartedAt ? `Mulai: ${formatIsoToWibHHMM(areaDalamStartedAt)} WIB` : ''}
                {areaDalamCompletedAt
                  ? ` • Selesai: ${formatIsoToWibHHMM(areaDalamCompletedAt)} WIB`
                  : ''}
              </p>
            )}
          </button>

          {/* Pilihan 3: Semua Area (Luar & Dalam) */}
          <button
            type="button"
            disabled={totalCount === 0}
            onClick={() => onSelectScope('Semua Area')}
            className="luxury-tactile w-full text-left p-4 rounded-2xl bg-white dark:bg-[#152033] border border-amber-400/60 dark:border-[#f59e0b]/40 hover:border-[#F3DC99]/70 hover:bg-[#D4AF37]/[0.06] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 flex items-center justify-center text-amber-800 dark:text-amber-300 shrink-0">
                  <FlaticonIcon name="layers" variant="sr" size="md" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc]">
                    3. Semua Area (Luar &amp; Dalam)
                  </h4>
                  <p className="text-xs text-[#475569] dark:text-slate-400">
                    <strong className="text-amber-800 dark:text-amber-300">{totalCount} titik aktif</strong> — pengisian
                    lengkap seluruh zona sekaligus oleh 1 petugas.
                  </p>
                </div>
              </div>
              {bothDone
                ? renderZoneStatusPill('selesai')
                : anyWorking
                ? renderZoneStatusPill('sedang_diisi')
                : renderZoneStatusPill('belum')}
            </div>
          </button>
        </div>
      </div>
    </DraggableModal>
  );
};
