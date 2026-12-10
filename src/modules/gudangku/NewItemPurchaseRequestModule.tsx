import React, { useMemo, useRef, useState } from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import {
  canVerifyNewItemPr,
  isAdminOrSuper,
  isOperationalRole,
} from '../../lib/rbac';
import { useAssets } from '../../hooks/useCmmsQueries';
import { useUomUnits } from '../../hooks/useMasterDatabaseQueries';
import { verifyTechnicianSecurityBeforeSave } from '../../hooks/useSecurityGuard';
import {
  DEFAULT_SHIFT_SCHEDULES,
  useShiftSchedules,
} from '../../hooks/useMonitoringQueries';
import { resolveActiveShiftState, useServerTime } from '../../hooks/useServerTime';
import {
  shiftCodeToNumber,
  shiftNumberToCode,
  useShiftSessionStore,
} from '../../store/useShiftSessionStore';
import {
  evaluateEditPermission,
  useCreateNewItemPr,
  useDeleteNewItemPr,
  useNewItemPurchaseRequests,
  type NewItemFotoInfo,
  type NewItemPriority,
  type NewItemPrItemInput,
  type NewItemPrRecord,
  type NewItemPrStatus,
} from '../../hooks/useNewItemPrQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { ShiftTechnicianSelector } from '../../components/shift/ShiftTechnicianSelector';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SkeletonTableRows } from '../../components/ui/SkeletonShimmer';
import { EquipmentHybridInput } from './new-item-pr/EquipmentHybridInput';
import {
  NewItemSignaturePad,
  type NewItemSignaturePadHandle,
} from './new-item-pr/NewItemSignaturePad';
import { WoPmPickerModal, type WoPmSelection } from './new-item-pr/WoPmPickerModal';
import {
  NewItemPrRadialActionMenu,
  type NewItemPrRadialActionKey,
} from './new-item-pr/NewItemPrRadialActionMenu';
import {
  NewItemPrDetailModal,
  NewItemPrEditModal,
  NewItemPrVerifyModal,
} from './new-item-pr/NewItemPrModals';
import {
  DEFAULT_SATUAN_OPTIONS,
  JENIS_KEBUTUHAN_OPTIONS,
  newItemStatusTone,
  PRIORITAS_OPTIONS,
} from './new-item-pr/newItemPrConstants';
import { NewItemPrPrintModal } from './new-item-pr/NewItemPrPrintModal';

interface Props {
  parentTab: WorkspaceTab;
}

type SectionKey = 'input' | 'history';

interface FormLineItem {
  key: string;
  nama_spek: string;
  part_no_merk: string;
  asset_id: string | null;
  mesin_unit: string;
  jenis_kebutuhan: string;
  qty_diminta: string;
  satuan: string;
  prioritas: NewItemPriority;
  foto_info_grup: NewItemFotoInfo;
  admin_pr_status: string;
  keterangan: string;
}

function createEmptyLine(): FormLineItem {
  return {
    key: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    nama_spek: '',
    part_no_merk: '',
    asset_id: null,
    mesin_unit: '',
    jenis_kebutuhan: 'Sparepart',
    qty_diminta: '1',
    satuan: 'Pcs',
    prioritas: 'Normal',
    foto_info_grup: 'Belum',
    admin_pr_status: '',
    keterangan: '',
  };
}

export const NewItemPurchaseRequestModule: React.FC<Props> = ({ parentTab }) => {
  const { currentUser, setTabDirty } = useTabStore();
  const isAdmin = isAdminOrSuper(currentUser?.role);
  const canCreate = isOperationalRole(currentUser?.role);
  const canVerify = canVerifyNewItemPr(currentUser?.role);

  // Server Time WIB & Shift Session Engine (identik dengan Monitoring Suhu)
  const { serverNowMs, isSynced, wibDate, wibTimeShort } = useServerTime(1000);
  const { data: schedules = DEFAULT_SHIFT_SCHEDULES } = useShiftSchedules();
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);

  const activeServerShift = useMemo(
    () => resolveActiveShiftState(schedules, serverNowMs, 'suhu', () => 0),
    [schedules, serverNowMs]
  );

  // Queries
  const { data: assets = [] } = useAssets();
  const { data: uomUnits = [] } = useUomUnits();
  const { data: requests = [], isLoading: loadingRequests } = useNewItemPurchaseRequests(300);

  // Mutations
  const createMut = useCreateNewItemPr();
  const deleteMut = useDeleteNewItemPr();

  // Navigation state
  const [section, setSection] = useState<SectionKey>(canCreate ? 'input' : 'history');
  const [secCollapsed, setSecCollapsed] = useState(false);

  // Admin manual date/shift override; Teknisi terkunci ke shift aktif server WIB
  const [adminDateOverride, setAdminDateOverride] = useState<string | null>(null);
  const [adminShiftOverride, setAdminShiftOverride] = useState<number | null>(null);

  const effectiveDate = isAdmin
    ? adminDateOverride ?? sessionOpDate ?? activeServerShift?.operationalDate ?? wibDate
    : sessionOpDate ?? activeServerShift?.operationalDate ?? wibDate;

  const effectiveShift = isAdmin
    ? adminShiftOverride ??
      (sessionShiftCode ? shiftCodeToNumber(sessionShiftCode) : activeServerShift?.shift ?? 1)
    : sessionShiftCode
      ? shiftCodeToNumber(sessionShiftCode)
      : activeServerShift?.shift ?? 1;

  const currentSchedule = useMemo(
    () => schedules.find((s) => s.shift === effectiveShift) || DEFAULT_SHIFT_SCHEDULES[0],
    [schedules, effectiveShift]
  );

  const shiftLabel = useMemo(() => {
    const start = String(currentSchedule.start_time || '07:00').slice(0, 5);
    const end = String(currentSchedule.end_time || '15:00').slice(0, 5);
    return `Shift ${effectiveShift} (${start} - ${end})`;
  }, [currentSchedule, effectiveShift]);

  // Form Header State (manual selection override; jika kosong otomatis auto-bind dari shift on-duty)
  const [selectedTechId, setSelectedTechId] = useState<string | null>(null);
  const [selectedTechName, setSelectedTechName] = useState<string>('');
  const [refMode, setRefMode] = useState<'manual' | 'auto'>('manual');
  const [refType, setRefType] = useState<'' | 'WO' | 'PM'>('');
  const [refWoId, setRefWoId] = useState<string | null>(null);
  const [refPmPlanId, setRefPmPlanId] = useState<string | null>(null);
  const [refPmHistoryId, setRefPmHistoryId] = useState<string | null>(null);
  const [woPmNumber, setWoPmNumber] = useState('');
  const [woPickerOpen, setWoPickerOpen] = useState(false);

  // Dynamic Item Rows
  const [lines, setLines] = useState<FormLineItem[]>(() => [createEmptyLine()]);
  const techSigRef = useRef<NewItemSignaturePadHandle | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ text: string; createdId?: string } | null>(null);

  // History Filters & Modals
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | NewItemPrStatus>('all');
  const [radialState, setRadialState] = useState<{
    record: NewItemPrRecord;
    centerX: number;
    centerY: number;
  } | null>(null);
  const [editRecord, setEditRecord] = useState<NewItemPrRecord | null>(null);
  const [verifyRecord, setVerifyRecord] = useState<NewItemPrRecord | null>(null);
  const [detailRecord, setDetailRecord] = useState<NewItemPrRecord | null>(null);
  const [printRecord, setPrintRecord] = useState<NewItemPrRecord | null>(null);

  // Auto-bind Nama Teknisi secara derivatif dari tim shift on-duty (0 cascading render)
  const resolvedTech = useMemo(() => {
    const pool =
      activeTechnicians.length > 0 ? activeTechnicians : isAdmin ? allMasterTechnicians : [];
    if (selectedTechId) {
      const found = pool.find((t) => t.id === selectedTechId);
      if (found) return { id: found.id, nama: found.nama };
      if (selectedTechName) return { id: selectedTechId, nama: selectedTechName };
    }
    if (pool.length === 0) return { id: '', nama: '' };

    const matchedSelf = pool.find(
      (t) =>
        (t.user_id && currentUser?.id && t.user_id === currentUser.id) ||
        (currentUser?.full_name &&
          t.nama.trim().toLowerCase() === currentUser.full_name.trim().toLowerCase())
    );
    if (matchedSelf) return { id: matchedSelf.id, nama: matchedSelf.nama };
    if (activeTechnicians.length === 1) {
      return { id: activeTechnicians[0].id, nama: activeTechnicians[0].nama };
    }
    return { id: '', nama: '' };
  }, [activeTechnicians, allMasterTechnicians, currentUser, isAdmin, selectedTechId, selectedTechName]);

  const technicianId = resolvedTech.id;
  const technicianName = resolvedTech.nama;

  const satuanList = useMemo(() => {
    const set = new Set<string>(DEFAULT_SATUAN_OPTIONS);
    uomUnits.forEach((u) => {
      if (u.is_active && u.kode_satuan) set.add(u.kode_satuan);
    });
    return Array.from(set);
  }, [uomUnits]);

  const updateLine = (key: string, patch: Partial<FormLineItem>) => {
    setTabDirty(parentTab.id, true);
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const addLine = () => {
    setTabDirty(parentTab.id, true);
    setLines((prev) => [...prev, createEmptyLine()]);
  };

  const removeLine = (key: string) => {
    if (lines.length <= 1) return;
    setTabDirty(parentTab.id, true);
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const handleSelectWoPm = (sel: WoPmSelection) => {
    setTabDirty(parentTab.id, true);
    setRefMode('auto');
    setRefType(sel.refType);
    setRefWoId(sel.refWoId);
    setRefPmPlanId(sel.refPmPlanId);
    setRefPmHistoryId(sel.refPmHistoryId);
    setWoPmNumber(sel.woPmNumber);

    // Jika baris pertama belum memiliki Mesin/Unit, bantu isi otomatis dari WO/PM terpilih
    if (sel.machineName && sel.machineName !== '-') {
      setLines((prev) =>
        prev.map((l, idx) =>
          idx === 0 && !l.mesin_unit.trim()
            ? { ...l, mesin_unit: sel.machineName, asset_id: sel.assetId }
            : l
        )
      );
    }
  };

  const resetForm = () => {
    setRefMode('manual');
    setRefType('');
    setRefWoId(null);
    setRefPmPlanId(null);
    setRefPmHistoryId(null);
    setWoPmNumber('');
    setLines([createEmptyLine()]);
    techSigRef.current?.clear();
    setFormError(null);
    setTabDirty(parentTab.id, false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate || submitting) return;
    setFormError(null);
    setBanner(null);

    if (!technicianName.trim()) {
      setFormError('Pilih Nama Teknisi yang bertugas pada shift aktif terlebih dahulu.');
      return;
    }

    if (!techSigRef.current?.hasSignature()) {
      setFormError('Tanda tangan digital Teknisi wajib digoreskan pada canvas sebelum submit.');
      return;
    }

    const parsedItems: NewItemPrItemInput[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.nama_spek.trim()) {
        setFormError(`Baris ${i + 1}: Nama Sparepart & Spesifikasi Teknis wajib diisi.`);
        return;
      }
      const qtyNum = Number(l.qty_diminta);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        setFormError(`Baris ${i + 1}: Qty Diminta harus lebih dari 0.`);
        return;
      }
      parsedItems.push({
        nama_spek: l.nama_spek.trim(),
        part_no_merk: l.part_no_merk.trim(),
        asset_id: l.asset_id,
        mesin_unit: l.mesin_unit.trim(),
        jenis_kebutuhan: l.jenis_kebutuhan.trim() || 'Sparepart',
        qty_diminta: qtyNum,
        satuan: l.satuan.trim() || 'Pcs',
        prioritas: l.prioritas,
        foto_info_grup: l.foto_info_grup,
        admin_pr_status: isAdmin ? l.admin_pr_status.trim() : '',
        keterangan: l.keterangan.trim(),
      });
    }

    setSubmitting(true);
    try {
      const secOk = await verifyTechnicianSecurityBeforeSave();
      if (!secOk) return;

      const uploadedSig = await techSigRef.current.captureAndUpload(
        `tek_${effectiveDate}_S${effectiveShift}`
      );
      if (!uploadedSig || (!uploadedSig.storagePath && !uploadedSig.publicUrl)) {
        throw new Error('Gagal mengunggah tanda tangan digital Teknisi.');
      }

      const res = await createMut.mutateAsync({
        request_date: effectiveDate,
        shift: effectiveShift,
        shift_code: shiftNumberToCode(effectiveShift),
        shift_label: shiftLabel,
        technician_id: technicianId || null,
        technician_name: technicianName.trim(),
        ref_mode: refMode,
        ref_type: refType,
        ref_wo_id: refWoId,
        ref_pm_plan_id: refPmPlanId,
        ref_pm_history_id: refPmHistoryId,
        wo_pm_number: woPmNumber.trim(),
        tech_signature_path: uploadedSig.storagePath,
        tech_signature_url: uploadedSig.publicUrl,
        items: parsedItems,
      });

      resetForm();
      setBanner({
        text: `Permintaan ${res.request_code} (${res.item_count} item) berhasil dikirim.`,
        createdId: res.id,
      });
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Gagal mengirim permintaan barang baru.');
    } finally {
      setSubmitting(false);
    }
  };

  // Filtered history list
  const filteredRequests = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return requests.filter((rec) => {
      if (historyStatusFilter !== 'all' && rec.status !== historyStatusFilter) return false;
      if (!q) return true;
      const inHeader =
        rec.request_code.toLowerCase().includes(q) ||
        rec.technician_name.toLowerCase().includes(q) ||
        rec.wo_pm_number.toLowerCase().includes(q) ||
        rec.shift_label.toLowerCase().includes(q) ||
        rec.coordinator_name.toLowerCase().includes(q);
      if (inHeader) return true;
      return rec.items.some(
        (it) =>
          it.nama_spek.toLowerCase().includes(q) ||
          it.part_no_merk.toLowerCase().includes(q) ||
          it.mesin_unit.toLowerCase().includes(q) ||
          it.admin_pr_status.toLowerCase().includes(q)
      );
    });
  }, [requests, historySearch, historyStatusFilter]);

  const waitingVerifyCount = useMemo(
    () => requests.filter((r) => r.status === 'Menunggu Verifikasi').length,
    [requests]
  );

  const handleRadialAction = async (
    record: NewItemPrRecord,
    action: NewItemPrRadialActionKey
  ) => {
    if (action === 'pdf') {
      setPrintRecord(record);
      return;
    }
    if (action === 'view') {
      setDetailRecord(record);
      return;
    }
    if (action === 'edit') {
      const perm = evaluateEditPermission(record, currentUser?.role, currentUser?.id);
      if (!perm.canEdit) {
        alert(perm.reason || 'Akses edit terkunci.');
        return;
      }
      setEditRecord(record);
      return;
    }
    if (action === 'verify') {
      if (!canVerify) return;
      setVerifyRecord(record);
      return;
    }
    if (action === 'delete') {
      if (!isAdmin) return;
      if (
        !window.confirm(
          `Hapus permanen permintaan "${record.request_code}" (${record.technician_name})?`
        )
      ) {
        return;
      }
      try {
        await deleteMut.mutateAsync(record.id);
        setBanner({ text: `Permintaan ${record.request_code} berhasil dihapus.` });
      } catch (err: unknown) {
        alert(err instanceof Error ? err.message : 'Gagal menghapus data.');
      }
    }
  };

  const secItems: SecBarItem[] = [
    ...(canCreate
      ? [
          {
            id: 'input',
            label: 'Input Pengajuan',
            icon: 'document' as const,
            badge: lines.length,
            badgeTone: 'gold' as const,
          },
        ]
      : []),
    {
      id: 'history',
      label: 'Riwayat Pengajuan',
      icon: 'list',
      badge: waitingVerifyCount > 0 ? waitingVerifyCount : requests.length || undefined,
      badgeTone: waitingVerifyCount > 0 ? 'waspada' : 'normal',
    },
  ];

  const radialEditPerm = radialState
    ? evaluateEditPermission(radialState.record, currentUser?.role, currentUser?.id)
    : { canEdit: false, reason: '' };

  const newlyCreatedRecord = useMemo(
    () => (banner?.createdId ? requests.find((r) => r.id === banner.createdId) || null : null),
    [banner, requests]
  );

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20">
      <div className="flex flex-col lg:flex-row items-start gap-4 lg:gap-5">
        <SecondarySidebar
          title="Barang Baru"
          subtitle="Permintaan Pembelian"
          items={secItems}
          activeItemId={section}
          onSelect={(id) => setSection(id as SectionKey)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
          layoutIdPrefix="new-item-pr-secbar"
          className="w-full lg:w-auto"
          footer={
            <div className="flex items-center justify-between">
              <span>Server WIB</span>
              <span className="font-mono font-semibold text-[#F3DC99] tabular-nums">
                {wibTimeShort}
              </span>
            </div>
          }
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          {banner && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/12 border border-emerald-500/35 text-xs text-[#6EE7B7] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                <FlaticonIcon name="check-circle" variant="sr" size="md" />
                <span>{banner.text}</span>
              </div>
              <div className="flex items-center gap-2">
                {newlyCreatedRecord && (
                  <TactileButton
                    variant="gold"
                    icon="print"
                    iconVariant="sr"
                    onClick={() => setPrintRecord(newlyCreatedRecord)}
                    className="px-3 py-1.5 text-xs"
                  >
                    Export PDF
                  </TactileButton>
                )}
                <button
                  type="button"
                  onClick={() => setBanner(null)}
                  className="text-[11px] text-[#A1A1AA] hover:text-white px-2 py-1 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* VIEW 1: INPUT PENGAJUAN (MINIMALIST & ZERO-DELAY ALA SUHU)     */}
          {/* ============================================================== */}
          {section === 'input' && canCreate && (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Top Bar Ringkas */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/12 text-[#6EE7B7] border border-emerald-500/30">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      {isSynced ? `WIB ${wibTimeShort}` : 'Sinkronisasi...'}
                    </span>
                    <span className="text-[11px] font-mono text-[#A1A1AA]">{shiftLabel}</span>
                  </div>
                  <h1 className="text-xl font-semibold text-[#F8FAFC] mt-0.5">
                    Form Permintaan Pembelian Barang Baru
                  </h1>
                </div>

                <div className="flex items-center gap-2">
                  <TactileButton
                    variant="secondary"
                    icon="list"
                    onClick={() => setSection('history')}
                    className="px-3.5 py-2 text-xs"
                  >
                    Riwayat ({requests.length})
                  </TactileButton>
                  <TactileButton
                    type="submit"
                    variant="gold"
                    disabled={submitting}
                    icon="disk"
                    iconVariant="sr"
                    className="px-4 py-2 text-xs font-semibold"
                  >
                    {submitting ? 'Mengirim...' : 'Kirim Permintaan'}
                  </TactileButton>
                </div>
              </div>

              {/* Header Form 4 Field (Auto-bind Shift, Tanggal WIB, Teknisi On-Duty, No. WO/PM) */}
              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
                <div>
                  <ShiftTechnicianSelector
                    mode="single"
                    required
                    label="Nama Teknisi"
                    value={technicianId}
                    onChange={(id, tech) => {
                      setSelectedTechId(id || null);
                      setSelectedTechName(tech?.nama || '');
                      setTabDirty(parentTab.id, true);
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block">
                    Shift / Jam
                  </label>
                  {isAdmin ? (
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setAdminShiftOverride(s)}
                          className={`flex-1 py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                            effectiveShift === s
                              ? 'luxury-btn-gold border-[#F3DC99]/40'
                              : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA] hover:text-white'
                          }`}
                        >
                          Shift {s}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono text-[#F3DC99] flex items-center justify-between">
                      <span>{shiftLabel}</span>
                      <FlaticonIcon name="lock" size="xs" className="text-[#71717A]" />
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block">
                    Tanggal Pengajuan
                  </label>
                  {isAdmin ? (
                    <input
                      type="date"
                      value={effectiveDate}
                      onChange={(e) => setAdminDateOverride(e.target.value)}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono tabular-nums"
                    />
                  ) : (
                    <div className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono tabular-nums text-[#F8FAFC] flex items-center justify-between">
                      <span>{effectiveDate}</span>
                      <FlaticonIcon name="calendar-check" size="xs" className="text-[#71717A]" />
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-[#A1A1AA]">
                      No. WO / PM (jika ada)
                    </label>
                    <div className="inline-flex rounded-lg bg-[#0B0D12] p-0.5 border border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => {
                          setRefMode('manual');
                          setRefType('');
                          setRefWoId(null);
                          setRefPmPlanId(null);
                          setRefPmHistoryId(null);
                        }}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                          refMode === 'manual'
                            ? 'bg-[#D4AF37] text-[#0B0D12]'
                            : 'text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        Manual
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRefMode('auto');
                          setWoPickerOpen(true);
                        }}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                          refMode === 'auto'
                            ? 'bg-[#D4AF37] text-[#0B0D12]'
                            : 'text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        Pilih WO/PM
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={woPmNumber}
                      readOnly={refMode === 'auto'}
                      onClick={() => {
                        if (refMode === 'auto') setWoPickerOpen(true);
                      }}
                      onChange={(e) => {
                        setWoPmNumber(e.target.value);
                        setTabDirty(parentTab.id, true);
                      }}
                      placeholder={
                        refMode === 'auto'
                          ? 'Klik untuk pilih dari WO / PM'
                          : 'Ketik No. WO / PM (opsional)'
                      }
                      className={`luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono ${
                        refMode === 'auto' ? 'cursor-pointer border-[#D4AF37]/35 text-[#F3DC99]' : ''
                      }`}
                    />
                    {refMode === 'auto' && (
                      <button
                        type="button"
                        onClick={() => setWoPickerOpen(true)}
                        aria-label="Buka daftar WO / PM"
                        className="luxury-tactile px-2.5 py-2 rounded-xl bg-[#141821] border border-[#D4AF37]/35 text-[#F3DC99] cursor-pointer shrink-0"
                      >
                        <FlaticonIcon name="search" size="xs" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Tabel Item Barang 11 Kolom (Header Persis Dokumen Fisik) */}
              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#141821]/60">
                  <span className="text-xs font-semibold text-[#F8FAFC] tabular-nums">
                    Item Permintaan ({lines.length} baris)
                  </span>
                  <TactileButton
                    variant="secondary"
                    icon="plus"
                    onClick={addLine}
                    className="px-3 py-1.5 text-xs"
                  >
                    + Tambah Baris
                  </TactileButton>
                </div>

                <div className="overflow-x-auto lenis-scroller">
                  <table className="w-full min-w-[1260px] text-xs border-collapse">
                    <thead className="bg-[#141821] text-[#A1A1AA] border-b border-white/[0.08]">
                      <tr>
                        <th className="px-2 py-2.5 text-center w-9 font-semibold">No</th>
                        <th className="px-2 py-2.5 text-left min-w-[240px] font-semibold">
                          Nama Sparepart &amp; Spesifikasi Teknis
                        </th>
                        <th className="px-2 py-2.5 text-left w-36 font-semibold">Part No. / Merek</th>
                        <th className="px-2 py-2.5 text-left w-48 font-semibold">Mesin / Unit</th>
                        <th className="px-2 py-2.5 text-left w-32 font-semibold">Jenis kebutuhan</th>
                        <th className="px-2 py-2.5 text-center w-20 font-semibold">Qty Diminta</th>
                        <th className="px-2 py-2.5 text-left w-24 font-semibold">Satuan</th>
                        <th className="px-2 py-2.5 text-left w-28 font-semibold">Prioritas</th>
                        <th className="px-2 py-2.5 text-center w-28 font-semibold">Foto info ke grup</th>
                        <th className="px-2 py-2.5 text-left w-40 font-semibold">
                          isi sudah diajukan (admin)
                        </th>
                        <th className="px-2 py-2.5 text-left w-44 font-semibold">Keterangan</th>
                        <th className="px-2 py-2.5 text-center w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {lines.map((line, idx) => (
                        <tr key={line.key} className="align-top hover:bg-white/[0.015]">
                          <td className="px-2 py-2.5 text-center font-mono text-[#A1A1AA] tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="px-1.5 py-2">
                            <input
                              type="text"
                              value={line.nama_spek}
                              onChange={(e) => updateLine(line.key, { nama_spek: e.target.value })}
                              placeholder="Mechanical Seal Pompa Chilled Water CHWP-02 (Dia. Shaft 45 mm, SiC/SiC/Viton)"
                              className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                            />
                          </td>
                          <td className="px-1.5 py-2">
                            <input
                              type="text"
                              value={line.part_no_merk}
                              onChange={(e) =>
                                updateLine(line.key, { part_no_merk: e.target.value })
                              }
                              placeholder="Burgmann MG1-45"
                              className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                            />
                          </td>
                          <td className="px-1.5 py-2">
                            <EquipmentHybridInput
                              assets={assets}
                              value={line.mesin_unit}
                              assetId={line.asset_id}
                              onChange={(mesin_unit, asset_id) =>
                                updateLine(line.key, { mesin_unit, asset_id })
                              }
                            />
                          </td>
                          <td className="px-1.5 py-2">
                            <select
                              value={line.jenis_kebutuhan}
                              onChange={(e) =>
                                updateLine(line.key, { jenis_kebutuhan: e.target.value })
                              }
                              className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                            >
                              {JENIS_KEBUTUHAN_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1.5 py-2">
                            <input
                              type="number"
                              min="0.001"
                              step="any"
                              value={line.qty_diminta}
                              onChange={(e) =>
                                updateLine(line.key, { qty_diminta: e.target.value })
                              }
                              className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs text-center font-mono tabular-nums"
                            />
                          </td>
                          <td className="px-1.5 py-2">
                            <input
                              list="fpb-main-satuan-list"
                              value={line.satuan}
                              onChange={(e) => updateLine(line.key, { satuan: e.target.value })}
                              placeholder="Pcs"
                              className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                            />
                          </td>
                          <td className="px-1.5 py-2">
                            <select
                              value={line.prioritas}
                              onChange={(e) =>
                                updateLine(line.key, {
                                  prioritas: e.target.value as NewItemPriority,
                                })
                              }
                              className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                            >
                              {PRIORITAS_OPTIONS.map((p) => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1.5 py-2">
                            <div className="flex items-center justify-center gap-1 bg-[#0B0D12] p-0.5 rounded-lg border border-white/[0.08]">
                              {(['Sudah', 'Belum'] as const).map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => updateLine(line.key, { foto_info_grup: opt })}
                                  className={`flex-1 px-1.5 py-1 rounded-md text-[10px] font-semibold cursor-pointer transition-colors ${
                                    line.foto_info_grup === opt
                                      ? opt === 'Sudah'
                                        ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40'
                                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                      : 'text-[#71717A] hover:text-[#E4E4E7]'
                                  }`}
                                >
                                  {opt}
                                </button>
                              ))}
                            </div>
                          </td>
                          <td className="px-1.5 py-2">
                            <input
                              type="text"
                              value={line.admin_pr_status}
                              disabled={!isAdmin}
                              onChange={(e) =>
                                updateLine(line.key, { admin_pr_status: e.target.value })
                              }
                              placeholder={isAdmin ? 'No. PR / Status' : 'Diisi Admin'}
                              className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                            />
                          </td>
                          <td className="px-1.5 py-2">
                            <input
                              type="text"
                              value={line.keterangan}
                              onChange={(e) =>
                                updateLine(line.key, { keterangan: e.target.value })
                              }
                              placeholder="Unit stop, seal bocor"
                              className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                            />
                          </td>
                          <td className="px-1.5 py-2 text-center">
                            <button
                              type="button"
                              disabled={lines.length <= 1}
                              onClick={() => removeLine(line.key)}
                              aria-label="Hapus baris"
                              className="w-7 h-7 rounded-lg bg-white/[0.04] hover:bg-red-500/20 text-[#71717A] hover:text-red-300 inline-flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            >
                              <FlaticonIcon name="trash" size="xs" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <datalist id="fpb-main-satuan-list">
                    {satuanList.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
              </div>

              {/* Tanda Tangan Digital Teknisi (WAJIB, tanpa upload gambar untuk Teknisi) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                <NewItemSignaturePad
                  ref={techSigRef}
                  label="Diajukan oleh — TTD Teknisi"
                  signerName={technicianName || currentUser?.full_name}
                  required
                  allowImageUpload={isAdmin}
                  height={132}
                  onStateChange={(filled) => {
                    if (filled) setTabDirty(parentTab.id, true);
                  }}
                />

                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 flex flex-col justify-between gap-3 min-h-[196px]">
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-[#F8FAFC]">
                      Diperiksa &amp; Diajukan oleh — Koordinator
                    </p>
                    <p className="text-[11px] text-[#71717A]">
                      Verifikasi, pengisian nomor PR admin, dan TTD Koordinator dilakukan melalui menu Riwayat setelah pengajuan dikirim.
                    </p>
                  </div>

                  {formError && (
                    <div className="p-3 rounded-xl mieruka-pill-kritis text-xs font-medium flex items-center gap-2">
                      <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
                      <span>{formError}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
                    <TactileButton
                      variant="secondary"
                      onClick={resetForm}
                      icon="refresh"
                      className="px-3.5 py-2 text-xs"
                    >
                      Reset
                    </TactileButton>
                    <TactileButton
                      type="submit"
                      variant="gold"
                      disabled={submitting}
                      icon="check"
                      iconVariant="sr"
                      className="px-5 py-2 text-xs font-semibold"
                    >
                      {submitting ? 'Mengirim...' : 'Submit Permintaan'}
                    </TactileButton>
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* ============================================================== */}
          {/* VIEW 2: RIWAYAT PENGAJUAN + RADIAL ACTION MENU ALA MODUL PM    */}
          {/* ============================================================== */}
          {section === 'history' && (
            <div className="space-y-4">
              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-[#F8FAFC]">
                    Riwayat Permintaan Pembelian Barang Baru
                  </h2>
                  <p className="text-xs text-[#A1A1AA] tabular-nums">
                    {filteredRequests.length} dokumen · {waitingVerifyCount} menunggu verifikasi
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-56">
                    <FlaticonIcon
                      name="search"
                      size="xs"
                      className="text-[#71717A] absolute left-3 top-2.5 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Cari kode, teknisi, sparepart, WO/PM"
                      className="luxury-input w-full pl-8 pr-3 py-2 rounded-xl text-xs"
                    />
                  </div>

                  <select
                    value={historyStatusFilter}
                    onChange={(e) =>
                      setHistoryStatusFilter(e.target.value as 'all' | NewItemPrStatus)
                    }
                    className="luxury-input px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Status</option>
                    <option value="Menunggu Verifikasi">Menunggu Verifikasi</option>
                    <option value="Diproses Admin">Diproses Admin</option>
                    <option value="Sudah Diajukan PR">Sudah Diajukan PR</option>
                    <option value="Ditolak">Ditolak</option>
                  </select>

                  {canCreate && (
                    <TactileButton
                      variant="gold"
                      icon="plus"
                      iconVariant="sr"
                      onClick={() => setSection('input')}
                      className="px-3.5 py-2 text-xs font-semibold"
                    >
                      Buat Pengajuan
                    </TactileButton>
                  )}
                </div>
              </div>

              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-hidden">
                <div className="overflow-x-auto lenis-scroller">
                  <table className="w-full min-w-[960px] text-xs text-left border-collapse">
                    <thead className="bg-[#141821] text-[#A1A1AA] border-b border-white/[0.08]">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold w-36">No. Dokumen</th>
                        <th className="px-3.5 py-2.5 font-semibold w-28">Tanggal</th>
                        <th className="px-3.5 py-2.5 font-semibold w-44">Teknisi &amp; Shift</th>
                        <th className="px-3.5 py-2.5 font-semibold w-36">No. WO / PM</th>
                        <th className="px-3.5 py-2.5 font-semibold">Ringkasan Item</th>
                        <th className="px-3.5 py-2.5 font-semibold w-36">Status</th>
                        <th className="px-3.5 py-2.5 font-semibold w-36">Koordinator</th>
                        <th className="px-3.5 py-2.5 font-semibold text-center w-20">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {loadingRequests ? (
                        <tr>
                          <td colSpan={8} className="p-4">
                            <SkeletonTableRows rows={5} />
                          </td>
                        </tr>
                      ) : filteredRequests.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-[#71717A]">
                            Belum ada data permintaan pembelian barang baru.
                          </td>
                        </tr>
                      ) : (
                        filteredRequests.map((rec) => {
                          const firstItem = rec.items[0];
                          const extraCount = Math.max(0, rec.items.length - 1);
                          const editPerm = evaluateEditPermission(
                            rec,
                            currentUser?.role,
                            currentUser?.id
                          );
                          const isRadialOpenForRow = radialState?.record.id === rec.id;

                          return (
                            <tr
                              key={rec.id}
                              className="hover:bg-white/[0.02] transition-colors align-middle"
                            >
                              <td className="px-3.5 py-3">
                                <div className="font-mono font-semibold text-[#F3DC99]">
                                  {rec.request_code}
                                </div>
                                {!isAdmin && (
                                  <div className="text-[10px] text-[#71717A] tabular-nums mt-0.5">
                                    {editPerm.canEdit
                                      ? `Edit ${rec.edit_count}/1`
                                      : 'Terkunci (Read-Only)'}
                                  </div>
                                )}
                              </td>
                              <td className="px-3.5 py-3 font-mono tabular-nums text-[#E4E4E7]">
                                {rec.request_date}
                              </td>
                              <td className="px-3.5 py-3">
                                <div className="font-medium text-[#F8FAFC] truncate max-w-[170px]">
                                  {rec.technician_name}
                                </div>
                                <div className="text-[10px] text-[#A1A1AA] font-mono">
                                  {rec.shift_label || `Shift ${rec.shift}`}
                                </div>
                              </td>
                              <td className="px-3.5 py-3 font-mono text-[#E4E4E7]">
                                {rec.wo_pm_number ? (
                                  <span className="inline-flex items-center gap-1">
                                    {rec.ref_type && (
                                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-[#E8C670]">
                                        {rec.ref_type}
                                      </span>
                                    )}
                                    <span>{rec.wo_pm_number}</span>
                                  </span>
                                ) : (
                                  <span className="text-[#52525B]">-</span>
                                )}
                              </td>
                              <td className="px-3.5 py-3">
                                {firstItem ? (
                                  <div>
                                    <div className="text-[#F8FAFC] font-medium truncate max-w-[260px]">
                                      {firstItem.nama_spek}
                                    </div>
                                    <div className="text-[10px] text-[#A1A1AA] tabular-nums">
                                      {firstItem.qty_diminta} {firstItem.satuan} ·{' '}
                                      {firstItem.prioritas}
                                      {extraCount > 0 ? ` · +${extraCount} item lainnya` : ''}
                                      {firstItem.admin_pr_status
                                        ? ` · PR: ${firstItem.admin_pr_status}`
                                        : ''}
                                    </div>
                                  </div>
                                ) : (
                                  '-'
                                )}
                              </td>
                              <td className="px-3.5 py-3">
                                <StatusBadge
                                  tone={newItemStatusTone(rec.status)}
                                  label={rec.status}
                                />
                              </td>
                              <td className="px-3.5 py-3">
                                <div className="text-[#E4E4E7] truncate max-w-[130px]">
                                  {rec.coordinator_name || '-'}
                                </div>
                                {rec.coordinator_signature_path && (
                                  <span className="text-[10px] text-emerald-400">TTD Lengkap</span>
                                )}
                              </td>
                              <td className="px-3.5 py-3 text-center">
                                <button
                                  type="button"
                                  aria-label={`Menu aksi ${rec.request_code}`}
                                  onClick={(e) => {
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    setRadialState({
                                      record: rec,
                                      centerX: rect.left + rect.width / 2,
                                      centerY: rect.top + rect.height / 2,
                                    });
                                  }}
                                  className={`luxury-tactile w-8 h-8 rounded-full border inline-flex items-center justify-center cursor-pointer transition-colors ${
                                    isRadialOpenForRow
                                      ? 'bg-[#D4AF37] border-[#F3DC99] text-[#0B0D12]'
                                      : 'bg-[#141821] border-white/[0.12] text-[#E8C670] hover:border-[#D4AF37]/50'
                                  }`}
                                >
                                  <FlaticonIcon name="apps" size="sm" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Picker WO / PM Mode Auto */}
      <WoPmPickerModal
        open={woPickerOpen}
        onClose={() => setWoPickerOpen(false)}
        onSelect={handleSelectWoPm}
      />

      {/* Radial Action Menu (identik dengan modul Preventive PM) */}
      <NewItemPrRadialActionMenu
        open={Boolean(radialState)}
        anchorRect={
          radialState ? { centerX: radialState.centerX, centerY: radialState.centerY } : null
        }
        canEdit={radialEditPerm.canEdit}
        editDisabledReason={radialEditPerm.reason}
        canVerify={canVerify}
        canDelete={isAdmin}
        onClose={() => setRadialState(null)}
        onAction={(action) => {
          if (radialState) {
            void handleRadialAction(radialState.record, action);
          }
        }}
      />

      {/* Draggable Edit Modal */}
      <NewItemPrEditModal
        open={Boolean(editRecord)}
        record={editRecord}
        isAdmin={isAdmin}
        assets={assets}
        uomUnits={uomUnits}
        onClose={() => setEditRecord(null)}
        onSaved={(msg) => setBanner({ text: msg })}
      />

      {/* Draggable Verify & TTD Koordinator Modal */}
      <NewItemPrVerifyModal
        open={Boolean(verifyRecord)}
        record={verifyRecord}
        defaultCoordinatorName={currentUser?.full_name || ''}
        allowUploadSignature={isAdmin}
        onClose={() => setVerifyRecord(null)}
        onVerified={(msg) => setBanner({ text: msg })}
      />

      {/* Draggable Detail Modal */}
      <NewItemPrDetailModal
        open={Boolean(detailRecord)}
        record={detailRecord}
        onClose={() => setDetailRecord(null)}
        onOpenPrint={(rec) => setPrintRecord(rec)}
      />

      {/* Pixel-Perfect A4 Landscape PDF Export Modal */}
      <NewItemPrPrintModal
        open={Boolean(printRecord)}
        record={printRecord}
        onClose={() => setPrintRecord(null)}
      />
    </div>
  );
};
