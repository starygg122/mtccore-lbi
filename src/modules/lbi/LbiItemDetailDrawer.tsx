import React, { useMemo, useState } from 'react';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SkeletonBlock } from '../../components/ui/SkeletonShimmer';
import {
  useLbiItemCardHistory,
  useLbiReplaceComponent,
  type LbiLayoutItemHealth,
} from '../../hooks/useLayoutLbiQueries';
import { useSpareparts } from '../../hooks/useCmmsQueries';
import { useTabStore } from '../../stores/useTabStore';
import { isOperationalRole } from '../../lib/rbac';
import {
  CONDITION_META,
  LBI_LAYER_MAP,
  formatNumberId,
  getActionTypeLabel,
  getItemTypeLabel,
} from './lbiConstants';

interface LbiItemDetailDrawerProps {
  item: LbiLayoutItemHealth | null;
  open: boolean;
  onClose: () => void;
}

type DetailTab = 'info' | 'replace' | 'history';

export const LbiItemDetailDrawer: React.FC<LbiItemDetailDrawerProps> = ({
  item,
  open,
  onClose,
}) => {
  if (!item) {
    return (
      <SlideOverLayer open={false} onClose={onClose} title="Detail Titik">
        <div />
      </SlideOverLayer>
    );
  }

  return <LbiItemDetailDrawerInner key={item.id} item={item} open={open} onClose={onClose} />;
};

const LbiItemDetailDrawerInner: React.FC<{
  item: LbiLayoutItemHealth;
  open: boolean;
  onClose: () => void;
}> = ({ item, open, onClose }) => {
  const { currentUser, openTab } = useTabStore();
  const canOperate = isOperationalRole(currentUser?.role);
  const [activeTab, setActiveTab] = useState<DetailTab>('info');

  // Form Ganti Komponen / Baterai (Atomik)
  const [actionType, setActionType] = useState<
    'ganti_komponen' | 'ganti_baterai' | 'perbaikan' | 'reset_jam'
  >(item.layer_key === 'emg_lamp' ? 'ganti_baterai' : 'ganti_komponen');
  const [sparepartId, setSparepartId] = useState<string>(item.sparepart_id || '');
  const [sparepartSearch, setSparepartSearch] = useState('');
  const [qtyUsed, setQtyUsed] = useState<number>(1);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const { data: spareparts = [] } = useSpareparts();
  const replaceMutation = useLbiReplaceComponent();
  const { data: cardHistory, isLoading: historyLoading } = useLbiItemCardHistory(
    open ? item.id : null,
    open ? item.asset_id : null,
    open ? item.item_code : null
  );

  const filteredSpareparts = useMemo(() => {
    const q = sparepartSearch.trim().toLowerCase();
    if (!q) return spareparts.slice(0, 80);
    return spareparts
      .filter(
        (sp) =>
          sp.part_name.toLowerCase().includes(q) ||
          sp.part_code.toLowerCase().includes(q) ||
          (sp.id_item || '').toLowerCase().includes(q)
      )
      .slice(0, 80);
  }, [spareparts, sparepartSearch]);

  const selectedPart = useMemo(
    () => spareparts.find((sp) => sp.id === sparepartId) || null,
    [spareparts, sparepartId]
  );

  const layerMeta = LBI_LAYER_MAP[item.layer_key];
  const condMeta = CONDITION_META[item.effective_condition] ?? CONDITION_META.normal;
  const extra = item.extra_props || {};
  const isAssetLike =
    item.layer_key === 'ac_unit' || item.layer_key === 'air_curtain' || Boolean(item.asset_id);
  const wearBarPct = Math.min(100, Math.max(0, Number(item.wear_pct || 0)));

  const handleReplaceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!reason.trim()) {
      setFeedback({ type: 'err', text: 'Isi alasan penggantian atau tindakan perbaikan terlebih dahulu.' });
      return;
    }

    try {
      const res = await replaceMutation.mutateAsync({
        layout_item_id: item.id,
        action_type: actionType,
        reason: reason.trim(),
        sparepart_id: sparepartId || null,
        qty_used: sparepartId ? Math.max(0, Number(qtyUsed) || 0) : 0,
        notes: notes.trim(),
      });
      setFeedback({
        type: 'ok',
        text: `Tercatat ${res.replacement_code} · Activity ${res.activity_code}${
          res.mutasi_code ? ` · Mutasi stok ${res.mutasi_code}` : ''
        }.`,
      });
      setReason('');
      setNotes('');
      setActiveTab('history');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan penggantian komponen.',
      });
    }
  };

  return (
    <SlideOverLayer
      open={open}
      onClose={onClose}
      title={`${item.item_code} — ${item.room_name || item.area_title}`}
      subtitle={`${item.area_title} · ${layerMeta.label} (${getItemTypeLabel(item.layer_key, item.item_type)})`}
      icon={layerMeta.icon}
      size="lg"
      badge={<StatusBadge tone={condMeta.tone} label={condMeta.label} />}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TactileButton
            variant="secondary"
            icon="wrench-simple"
            iconSize="sm"
            onClick={() => {
              openTab({
                id: 'tab-wo-main',
                moduleKey: 'wo_list',
                title: 'Work Order (WO)',
                defaultSubTabTitle: 'Daftar Work Order',
              });
              onClose();
            }}
            className="px-3.5 py-2 text-xs"
          >
            Buka Modul Work Order
          </TactileButton>

          {canOperate && activeTab !== 'replace' && (
            <TactileButton
              variant="gold"
              icon="refresh"
              iconSize="sm"
              onClick={() => setActiveTab('replace')}
              className="px-4 py-2 text-xs"
            >
              Ganti Komponen / Catat Aksi
            </TactileButton>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {/* Sub-Navigasi Drawer */}
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#0B0D12] border border-white/[0.08]">
          {[
            { id: 'info' as const, label: isAssetLike ? 'Kartu & Spek' : 'Spesifikasi', icon: 'document' as const },
            { id: 'history' as const, label: isAssetLike ? 'Riwayat WO / PM' : 'Riwayat Ganti', icon: 'time-past' as const },
            { id: 'replace' as const, label: 'Ganti / Aksi', icon: 'refresh' as const },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              disabled={t.id === 'replace' && !canOperate}
              onClick={() => setActiveTab(t.id)}
              className={`luxury-tactile flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 ${
                activeTab === t.id
                  ? 'bg-[#181C26] text-[#F3DC99] border border-[#D4AF37]/35'
                  : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
              }`}
            >
              <FlaticonIcon name={t.icon} variant={activeTab === t.id ? 'sr' : 'rr'} size="xs" />
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-start gap-2 ${
              feedback.type === 'ok'
                ? 'mieruka-pill-normal'
                : 'mieruka-pill-kritis'
            }`}
          >
            <FlaticonIcon
              name={feedback.type === 'ok' ? 'check-circle' : 'triangle-warning'}
              variant="sr"
              size="sm"
              className="mt-0.5"
            />
            <span>{feedback.text}</span>
          </div>
        )}

        {/* TAB 1: SPESIFIKASI & WEAR BAR */}
        {activeTab === 'info' && (
          <div className="space-y-4">
            {/* Indikator Wear Umur Pakai */}
            <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#A1A1AA] font-medium">Status Umur Pakai (Wear)</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    item.wear_pct >= 100
                      ? 'text-red-400'
                      : item.wear_pct >= 80
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                  }`}
                >
                  {formatNumberId(item.wear_pct, 1)}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#141821] overflow-hidden border border-white/[0.06]">
                <div
                  className={`h-full rounded-full ${
                    item.wear_pct >= 100
                      ? 'bg-red-500'
                      : item.wear_pct >= 80
                      ? 'bg-amber-400'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${wearBarPct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#A1A1AA] tabular-nums">
                <span>Terpakai: {formatNumberId(item.jam_terpakai, 0)} jam</span>
                <span>
                  Target: {formatNumberId(item.effective_target_hours ?? item.target_hours, 0)} jam
                </span>
                <span>Pasang: {item.installed_at}</span>
              </div>
            </div>

            {/* Panel Khusus AC Unit & Air Curtain (Kartu Mesin) */}
            {(item.layer_key === 'ac_unit' || item.layer_key === 'air_curtain') && (
              <div className="rounded-2xl bg-[#0E1117] border border-[#D4AF37]/25 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FlaticonIcon name={layerMeta.icon} variant="sr" size="sm" className="text-[#E8C670]" />
                    <h4 className="text-xs font-semibold text-[#F8FAFC]">
                      Parameter Teknis {layerMeta.label}
                    </h4>
                  </div>
                  {item.linked_asset_code && (
                    <StatusBadge tone="gold" label={`Aset ${item.linked_asset_code}`} />
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-xl bg-[#141821] border border-white/[0.06] p-3">
                    <p className="text-[11px] text-[#71717A]">Kapasitas</p>
                    <p className="font-semibold text-[#F8FAFC] mt-0.5">
                      {String(extra.kapasitas || 'Belum diisi')}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#141821] border border-white/[0.06] p-3">
                    <p className="text-[11px] text-[#71717A]">Jenis Freon</p>
                    <p className="font-semibold text-[#F8FAFC] mt-0.5">
                      {String(extra.freon || (item.layer_key === 'air_curtain' ? 'Non-Freon' : 'Belum diisi'))}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#141821] border border-white/[0.06] p-3">
                    <p className="text-[11px] text-[#71717A]">Jadwal PM</p>
                    <p className="font-semibold text-[#E8C670] mt-0.5">
                      {String(extra.jadwal_pm || item.linked_pm_frekuensi || 'Bulanan')}
                    </p>
                  </div>
                </div>

                {item.linked_asset_name && (
                  <div className="rounded-xl bg-[#141821] border border-white/[0.06] px-3 py-2 text-xs flex items-center justify-between">
                    <span className="text-[#A1A1AA]">
                      Terhubung ke Master Aset: <strong className="text-[#F8FAFC]">{item.linked_asset_name}</strong>
                    </span>
                    {item.linked_pm_plan_code && (
                      <span className="font-mono text-[11px] text-[#E8C670]">
                        {item.linked_pm_plan_code}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Detail Spesifikasi Umum & Spesifik Layer */}
            <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-[11px] text-[#71717A]">Spesifikasi</p>
                <p className="font-medium text-[#F8FAFC] mt-0.5">{item.spec_name || item.master_spec_name || '-'}</p>
              </div>
              <div>
                <p className="text-[11px] text-[#71717A]">Merk / Model</p>
                <p className="font-medium text-[#F8FAFC] mt-0.5">
                  {[item.brand, item.model].filter(Boolean).join(' · ') || '-'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#71717A]">Daya / Watt</p>
                <p className="font-medium text-[#F8FAFC] mt-0.5 tabular-nums">{item.watt || '-'}</p>
              </div>
              <div>
                <p className="text-[11px] text-[#71717A]">Jam Operasi Harian</p>
                <p className="font-medium text-[#F8FAFC] mt-0.5 tabular-nums">{item.daily_hours} jam/hari</p>
              </div>
              <div>
                <p className="text-[11px] text-[#71717A]">Jumlah / Rusak</p>
                <p className="font-medium text-[#F8FAFC] mt-0.5 tabular-nums">
                  {item.pcs} pcs (rusak: {item.rusak_pcs})
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#71717A]">Sparepart Gudangku</p>
                <p className="font-medium text-[#F8FAFC] mt-0.5">
                  {item.sparepart_code
                    ? `${item.sparepart_code} (Stok: ${formatNumberId(item.sparepart_stock)} ${item.sparepart_unit || ''})`
                    : 'Belum ditautkan'}
                </p>
              </div>

              {/* Layer EMG */}
              {item.layer_key === 'emg_lamp' && (
                <>
                  <div>
                    <p className="text-[11px] text-[#71717A]">Backup &amp; Umur Baterai</p>
                    <p className="font-medium text-[#F8FAFC] mt-0.5 tabular-nums">
                      {String(extra.backupMinutes ?? 180)} mnt · {String(extra.batteryLifeMonths ?? 24)} bln
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#71717A]">Tanggal Baterai / Tes Terakhir</p>
                    <p className="font-medium text-[#F8FAFC] mt-0.5 tabular-nums">
                      {String(extra.batteryDate || item.installed_at)}
                      {extra.lastTestMinutes ? ` (${String(extra.lastTestMinutes)} mnt)` : ''}
                    </p>
                  </div>
                </>
              )}

              {/* Layer Panel Listrik */}
              {item.layer_key === 'panel_listrik' && (
                <>
                  <div>
                    <p className="text-[11px] text-[#71717A]">Rating / Beban / Tegangan</p>
                    <p className="font-medium text-[#F8FAFC] mt-0.5 tabular-nums">
                      {String(extra.ratingA ?? 100)}A / {String(extra.loadA ?? 0)}A · {String(extra.voltage ?? 380)}V
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#71717A]">Interval Thermography</p>
                    <p className="font-medium text-[#F8FAFC] mt-0.5 tabular-nums">
                      {String(extra.thermoIntervalDays ?? 90)} hari
                      {extra.maxTempC ? ` · Max ${String(extra.maxTempC)}°C` : ''}
                    </p>
                  </div>
                </>
              )}

              {/* Layer CCTV */}
              {item.layer_key === 'cctv' && (
                <div>
                  <p className="text-[11px] text-[#71717A]">Channel NVR</p>
                  <p className="font-medium text-[#F8FAFC] mt-0.5">{String(extra.nvrChannel || '-')}</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: RIWAYAT KARTU MESIN (WO, PM, ACTIVITY, PENGGANTIAN) */}
        {activeTab === 'history' && (
          <div className="space-y-4">
            {historyLoading ? (
              <div className="space-y-2.5">
                <SkeletonBlock className="h-16 w-full rounded-xl" />
                <SkeletonBlock className="h-16 w-full rounded-xl" />
                <SkeletonBlock className="h-16 w-full rounded-xl" />
              </div>
            ) : (
              <>
                {/* Riwayat Penggantian Komponen */}
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#F3DC99]">
                    Riwayat Penggantian Komponen ({cardHistory?.replacements.length || 0})
                  </h4>
                  {(cardHistory?.replacements.length || 0) === 0 ? (
                    <p className="text-xs text-[#71717A] rounded-xl bg-[#0E1117] border border-white/[0.06] p-3">
                      Belum ada riwayat penggantian pada titik ini.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {cardHistory?.replacements.map((r) => (
                        <div
                          key={r.id}
                          className="rounded-xl bg-[#0E1117] border border-white/[0.08] p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-[#E8C670]">
                              {r.replacement_code} · {getActionTypeLabel(r.action_type)}
                            </span>
                            <span className="text-[11px] text-[#71717A] tabular-nums">
                              {r.replaced_at.slice(0, 10)}
                            </span>
                          </div>
                          <p className="text-[#F8FAFC]">{r.reason || '-'}</p>
                          <div className="flex flex-wrap gap-2 text-[11px] text-[#A1A1AA]">
                            <span>Petugas: {r.performed_by_name}</span>
                            {r.sparepart_code && (
                              <span>
                                · Part: {r.sparepart_code} ({r.qty_used})
                              </span>
                            )}
                            {r.activity_code && <span>· Act: {r.activity_code}</span>}
                            {r.mutasi_code && <span>· Stok: {r.mutasi_code}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Riwayat WO (Kartu Mesin AC / Air Curtain / Linked Asset) */}
                {isAssetLike && (
                  <>
                    <section className="space-y-2">
                      <h4 className="text-xs font-semibold text-[#F3DC99]">
                        Riwayat Work Order ({cardHistory?.workOrders.length || 0})
                      </h4>
                      {(cardHistory?.workOrders.length || 0) === 0 ? (
                        <p className="text-xs text-[#71717A] rounded-xl bg-[#0E1117] border border-white/[0.06] p-3">
                          {item.asset_id
                            ? 'Belum ada Work Order tercatat pada aset ini.'
                            : 'Tautkan titik ini ke Master Aset di Editor Web-CAD untuk menampilkan riwayat WO otomatis.'}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {cardHistory?.workOrders.map((wo) => (
                            <div
                              key={wo.id}
                              className="rounded-xl bg-[#0E1117] border border-white/[0.08] p-3 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-semibold text-[#F8FAFC]">
                                  {wo.wo_number}
                                </span>
                                <StatusBadge
                                  tone={
                                    wo.status === 'Verified' || wo.status === 'Done'
                                      ? 'normal'
                                      : wo.status === 'Cancelled'
                                      ? 'neutral'
                                      : 'waspada'
                                  }
                                  label={wo.status}
                                />
                              </div>
                              <p className="text-[#A1A1AA]">{wo.issue_description}</p>
                              {wo.action_taken && (
                                <p className="text-[11px] text-emerald-300">Tindakan: {wo.action_taken}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="space-y-2">
                      <h4 className="text-xs font-semibold text-[#F3DC99]">
                        Riwayat Preventive Maintenance ({cardHistory?.pmHistories.length || 0})
                      </h4>
                      {(cardHistory?.pmHistories.length || 0) === 0 ? (
                        <p className="text-xs text-[#71717A] rounded-xl bg-[#0E1117] border border-white/[0.06] p-3">
                          Belum ada riwayat PM pada aset ini.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {cardHistory?.pmHistories.map((pm) => (
                            <div
                              key={pm.id}
                              className="rounded-xl bg-[#0E1117] border border-white/[0.08] p-3 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-semibold text-[#F8FAFC]">
                                  {pm.history_code} ({pm.frekuensi})
                                </span>
                                <StatusBadge
                                  tone={pm.hasil === 'Normal' ? 'normal' : 'waspada'}
                                  label={pm.hasil}
                                />
                              </div>
                              <p className="text-[11px] text-[#A1A1AA]">
                                {pm.tanggal} · Teknisi: {pm.teknisi_1 || '-'}
                              </p>
                              {pm.catatan && <p className="text-[#CBD5E1]">{pm.catatan}</p>}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </>
                )}

                {/* Riwayat Activity Logbook */}
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#F3DC99]">
                    Riwayat Activity Logbook ({cardHistory?.activities.length || 0})
                  </h4>
                  {(cardHistory?.activities.length || 0) === 0 ? (
                    <p className="text-xs text-[#71717A] rounded-xl bg-[#0E1117] border border-white/[0.06] p-3">
                      Belum ada catatan Activity pada titik ini.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {cardHistory?.activities.map((act) => (
                        <div
                          key={act.id}
                          className="rounded-xl bg-[#0E1117] border border-white/[0.08] p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-[#F8FAFC]">
                              {act.activity_code || 'ACT'} · Shift {act.shift}
                            </span>
                            <span className="text-[11px] text-[#71717A] tabular-nums">{act.tanggal}</span>
                          </div>
                          <p className="text-[#CBD5E1]">{act.problems || act.do_action || '-'}</p>
                          <p className="text-[11px] text-[#A1A1AA]">PIC: {act.pic_names}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        {/* TAB 3: FORM GANTI KOMPONEN / BATERAI ATOMIK */}
        {activeTab === 'replace' && canOperate && (
          <form onSubmit={handleReplaceSubmit} className="space-y-4">
            <div className="rounded-xl bg-[#0E1117] border border-[#D4AF37]/25 p-3.5 text-xs text-[#A1A1AA] leading-relaxed">
              Simpan penggantian di sini secara <strong className="text-[#F3DC99]">atomik</strong> akan
              mereset umur pakai &amp; status titik menjadi Normal, memotong stok{' '}
              <strong className="text-[#F8FAFC]">Master Sparepart</strong> (bila part dipilih), dan
              otomatis mencatat entri di <strong className="text-[#F8FAFC]">Activity Logbook</strong>.
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#CBD5E1]">Jenis Tindakan</label>
              <select
                value={actionType}
                onChange={(e) =>
                  setActionType(
                    e.target.value as 'ganti_komponen' | 'ganti_baterai' | 'perbaikan' | 'reset_jam'
                  )
                }
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              >
                <option value="ganti_komponen">Ganti Komponen Baru (Reset Tanggal Pasang)</option>
                <option value="ganti_baterai">Ganti Baterai EMG (Reset Tanggal Baterai)</option>
                <option value="perbaikan">Perbaikan Ringan (Status Normal)</option>
                <option value="reset_jam">Reset Jam Pemakaian</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#CBD5E1]">
                Sparepart Digunakan (Opsional — Potong Stok Gudangku)
              </label>
              <input
                type="text"
                value={sparepartSearch}
                onChange={(e) => setSparepartSearch(e.target.value)}
                placeholder="Cari kode / nama sparepart"
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs mb-1.5"
              />
              <select
                value={sparepartId}
                onChange={(e) => setSparepartId(e.target.value)}
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              >
                <option value="">-- Tanpa pemotongan stok sparepart --</option>
                {filteredSpareparts.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.part_code} — {sp.part_name} (Stok: {sp.current_stock} {sp.unit})
                  </option>
                ))}
              </select>
              {selectedPart && (
                <div className="flex items-center gap-3 pt-1">
                  <div className="flex-1 text-[11px] text-[#A1A1AA]">
                    Stok saat ini:{' '}
                    <strong className="text-[#F3DC99] tabular-nums">
                      {formatNumberId(selectedPart.current_stock)} {selectedPart.unit}
                    </strong>
                  </div>
                  <div className="w-28">
                    <label className="text-[11px] text-[#71717A] block mb-0.5">Qty Keluar</label>
                    <input
                      type="number"
                      min={0.01}
                      step="any"
                      value={qtyUsed}
                      onChange={(e) => setQtyUsed(Number(e.target.value))}
                      className="luxury-input w-full rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#CBD5E1]">Alasan / Temuan Kerusakan</label>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Misal: Lampu redup/mati, wear >= 80%, baterai drop"
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#CBD5E1]">Catatan Tambahan</label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Catatan teknis pekerjaan di lapangan"
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs resize-none"
              />
            </div>

            <TactileButton
              type="submit"
              variant="gold"
              icon="check-circle"
              iconSize="sm"
              disabled={replaceMutation.isPending}
              className="w-full py-2.5 text-xs"
            >
              {replaceMutation.isPending ? 'Memproses transaksi atomik' : 'Simpan Penggantian & Potong Stok'}
            </TactileButton>
          </form>
        )}
      </div>
    </SlideOverLayer>
  );
};
