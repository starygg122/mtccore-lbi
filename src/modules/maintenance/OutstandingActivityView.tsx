import React, { useMemo, useState } from 'react';
import { useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import {
  ActivityLogFr43,
  ActivityOutstandingRecord,
  BagianDept,
  useActivityLogsFr43,
  useActivityOutstandings,
  useOverrideOutstandingShift,
} from '../../hooks/useActivityFr43Queries';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { EmptyState } from '../../components/ui/EmptyState';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { AnnouncementsBanner } from '../../components/maintenance/AnnouncementsBanner';
import { OutstandingChainModal } from './OutstandingChainModal';
import { FrPmt43PdfTemplate } from './FrPmt43PdfTemplate';
import { SignaturePadModal } from './SignaturePadModal';

export const OutstandingWoPlaceholder: React.FC = () => (
  <div className="w-full px-3 sm:px-5 lg:px-6 py-8">
    <EmptyState
      icon="clock"
      title="Outstanding WO — Akan Segera Hadir"
      description="Antrean tindak lanjut Work Order lintas shift sedang disiapkan untuk pembaruan berikutnya."
    />
  </div>
);

export const OutstandingActivityView: React.FC = () => {
  const { currentUser, openTab, setPendingOutstandingContinue } = useTabStore();
  const canOperate = isOperationalRole(currentUser?.role);
  const canOverride = isAdminOrSuper(currentUser?.role);

  const { data: outstandings = [], isLoading } = useActivityOutstandings();
  const { data: activities = [] } = useActivityLogsFr43();
  const overrideShift = useOverrideOutstandingShift();

  const [filterBagian, setFilterBagian] = useState<'all' | BagianDept>('all');
  const [filterShift, setFilterShift] = useState<'all' | '1' | '2' | '3'>('all');
  const [showDone, setShowDone] = useState(false);

  const [chainTarget, setChainTarget] = useState<ActivityOutstandingRecord | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<ActivityOutstandingRecord | null>(null);
  const [overrideToShift, setOverrideToShift] = useState<number>(1);
  const [overrideNote, setOverrideNote] = useState('');
  const [pdfAct, setPdfAct] = useState<ActivityLogFr43 | null>(null);
  const [signAct, setSignAct] = useState<ActivityLogFr43 | null>(null);

  const actById = useMemo(() => {
    const map = new Map<string, ActivityLogFr43>();
    activities.forEach((a) => map.set(a.id, a));
    return map;
  }, [activities]);

  const filtered = useMemo(() => {
    return outstandings.filter((o) => {
      if (!showDone && o.status !== 'Open') return false;
      if (filterBagian !== 'all' && o.bagian !== filterBagian) return false;
      if (filterShift !== 'all' && String(o.target_shift) !== filterShift) return false;
      return true;
    });
  }, [outstandings, showDone, filterBagian, filterShift]);

  const openCount = outstandings.filter((o) => o.status === 'Open').length;

  const handleContinue = (o: ActivityOutstandingRecord, latestAct?: ActivityLogFr43) => {
    if (!latestAct) return;
    setPendingOutstandingContinue({
      outstanding_id: o.id,
      outstanding_code: o.outstanding_code,
      parent_activity_id: latestAct.id,
      parent_activity_code: latestAct.activity_code,
      parent_date: latestAct.tanggal,
      parent_shift: latestAct.shift,
      bagian_dept: latestAct.bagian_dept,
      area_id: latestAct.area_id,
      room_id: latestAct.room_id,
      room_name: latestAct.room_name,
      asset_id: latestAct.asset_id,
      is_non_machine: latestAct.is_non_machine,
    });
    openTab({
      id: 'tab-act-logbook',
      moduleKey: 'act_logbook',
      title: 'Activity (Logbook Shift)',
      defaultSubTabTitle: 'Input Logbook',
    });
  };

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <AnnouncementsBanner />

      <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-luxury-card)]">
        <div>
          <span className="text-[11px] font-medium text-[#E8C670]">
            Linked Chain Handover · FR.PMT.43-00
          </span>
          <h2 className="text-lg font-semibold text-[#F8FAFC] mt-0.5">
            Outstanding Activity Lintas Shift
          </h2>
          <p className="text-xs text-[#A1A1AA]">
            Pilih pekerjaan Temporary prioritas lalu klik Lanjutkan untuk mencatat eksekusi shift berjalan.
          </p>
        </div>
        <StatusBadge
          tone={openCount > 0 ? 'kritis' : 'normal'}
          dot
          label={`${openCount} Outstanding Aktif`}
        />
      </div>

      {/* Filter Bar */}
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterBagian}
            onChange={(e) => setFilterBagian(e.target.value as 'all' | BagianDept)}
            className="luxury-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">Semua Bagian</option>
            <option value="Machine">Machine</option>
            <option value="Facility">Facility</option>
          </select>
          <select
            value={filterShift}
            onChange={(e) => setFilterShift(e.target.value as 'all' | '1' | '2' | '3')}
            className="luxury-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">Semua Target Shift</option>
            <option value="1">Target Shift 1</option>
            <option value="2">Target Shift 2</option>
            <option value="3">Target Shift 3</option>
          </select>
        </div>

        <label className="flex items-center gap-2 text-xs text-[#A1A1AA] cursor-pointer">
          <input
            type="checkbox"
            checked={showDone}
            onChange={(e) => setShowDone(e.target.checked)}
          />
          Tampilkan yang sudah Done
        </label>
      </div>

      {isLoading ? (
        <p className="text-xs text-[#A1A1AA]">Memuat antrean Outstanding...</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="check-circle"
          title="Tidak ada Outstanding Activity aktif"
          description="Seluruh pekerjaan maintenance shift sebelumnya telah tuntas (Final)."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filtered.map((o) => {
            const latest = o.latest_activity_id ? actById.get(o.latest_activity_id) : undefined;
            const chainCount = activities.filter((a) => a.outstanding_id === o.id).length;

            return (
              <div
                key={o.id}
                className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2.5 shadow-[var(--shadow-luxury-card)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#E8C670]">
                      {o.outstanding_code}
                    </span>
                    <StatusBadge tone="gold" icon={false} label={`Target Shift ${o.target_shift}`} />
                    <StatusBadge tone="neutral" icon={false} label={o.bagian} />
                  </div>
                  <StatusBadge
                    tone={
                      o.status === 'Done'
                        ? 'normal'
                        : o.temporary_sub_status === 'Not Done'
                        ? 'kritis'
                        : 'waspada'
                    }
                    dot
                    label={o.status === 'Done' ? 'Done' : o.temporary_sub_status}
                  />
                </div>

                {latest && (
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[#F8FAFC]">
                      {latest.nama_mesin || latest.lokasi || 'Umum / Non-Mesin'}{' '}
                      <span className="font-mono text-[11px] text-[#A1A1AA]">
                        ({latest.activity_code})
                      </span>
                    </p>
                    <p className="text-xs text-[#A1A1AA] line-clamp-2">{latest.issue_text}</p>
                    <p className="text-[11px] text-[#71717A]">
                      Terakhir: {latest.tanggal} Shift {latest.shift} · PIC: {latest.pic_names} ·{' '}
                      {chainCount} rantai log
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
                  <TactileButton
                    variant="secondary"
                    onClick={() => setChainTarget(o)}
                    icon="layers"
                    className="px-3 py-1.5 text-xs"
                  >
                    Rantai ({chainCount})
                  </TactileButton>
                  {canOverride && o.status === 'Open' && (
                    <TactileButton
                      variant="obsidian"
                      onClick={() => {
                        setOverrideTarget(o);
                        setOverrideToShift(o.target_shift);
                        setOverrideNote('');
                      }}
                      icon="exchange"
                      className="px-3 py-1.5 text-xs"
                    >
                      Atur Shift
                    </TactileButton>
                  )}
                  {canOperate && o.status === 'Open' && latest && (
                    <TactileButton
                      variant="gold"
                      onClick={() => handleContinue(o, latest)}
                      icon="play"
                      iconVariant="sr"
                      className="px-3.5 py-1.5 text-xs"
                    >
                      Lanjutkan
                    </TactileButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Timeline Linked Chain */}
      <OutstandingChainModal
        open={Boolean(chainTarget)}
        onClose={() => setChainTarget(null)}
        outstanding={chainTarget}
        chainActivities={
          chainTarget ? activities.filter((a) => a.outstanding_id === chainTarget.id) : []
        }
        onPrintPdf={(act) => setPdfAct(act)}
        onOpenSign={(act) => setSignAct(act)}
      />

      {/* Modal Override Target Shift (Admin / Super Admin) */}
      <DraggableModal
        open={Boolean(overrideTarget)}
        onClose={() => setOverrideTarget(null)}
        title={overrideTarget ? `Atur Shift Tujuan · ${overrideTarget.outstanding_code}` : ''}
        icon="exchange"
        size="sm"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setOverrideTarget(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={overrideShift.isPending}
              onClick={async () => {
                if (!overrideTarget) return;
                await overrideShift.mutateAsync({
                  outstanding_id: overrideTarget.id,
                  target_shift: overrideToShift,
                  catatan: overrideNote,
                });
                setOverrideTarget(null);
              }}
              icon="check"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan Target Shift
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
              Tampilkan Banner &amp; Antrean pada Shift:
            </label>
            <select
              value={overrideToShift}
              onChange={(e) => setOverrideToShift(Number(e.target.value))}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              <option value={1}>Shift 1 (07:00 - 15:00)</option>
              <option value={2}>Shift 2 (15:00 - 23:00)</option>
              <option value={3}>Shift 3 (23:00 - 07:00)</option>
            </select>
          </div>
          <textarea
            rows={3}
            value={overrideNote}
            onChange={(e) => setOverrideNote(e.target.value)}
            placeholder="Catatan handover untuk shift tujuan..."
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>
      </DraggableModal>

      <SignaturePadModal open={Boolean(signAct)} onClose={() => setSignAct(null)} activity={signAct} />
      <FrPmt43PdfTemplate open={Boolean(pdfAct)} onClose={() => setPdfAct(null)} activity={pdfAct} />
    </div>
  );
};
