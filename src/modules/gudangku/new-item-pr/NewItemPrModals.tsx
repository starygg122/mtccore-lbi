import React, {
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Asset, Sparepart } from '../../../hooks/useCmmsQueries';
import type { UomUnit } from '../../../hooks/useMasterDatabaseQueries';
import {
  normalizeDisplayStatus,
  resolveSignatureImageUrl,
  useUpdateNewItemPr,
  useVerifyNewItemPr,
  type NewItemFotoInfo,
  type NewItemPriority,
  type NewItemPrItemInput,
  type NewItemPrItemRecord,
  type NewItemPrRecord,
  type NewItemPrStatus,
} from '../../../hooks/useNewItemPrQueries';
import { verifyTechnicianSecurityBeforeSave } from '../../../hooks/useSecurityGuard';
import { useShiftSessionStore } from '../../../store/useShiftSessionStore';
import { DraggableModal } from '../../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { TactileButton } from '../../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../../components/ui/SearchableSelect';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { EquipmentHybridInput } from './EquipmentHybridInput';
import { NewItemSignaturePad, type NewItemSignaturePadHandle } from './NewItemSignaturePad';
import { WoPmPickerModal, type WoPmSelection } from './WoPmPickerModal';
import { RegisterToWarehouseModal } from './RegisterToWarehouseModal';
import { findSimilarSpareparts } from './sparepartMatchUtils';
import {
  DEFAULT_SATUAN_OPTIONS,
  JENIS_KEBUTUHAN_OPTIONS,
  newItemPriorityTone,
  newItemStatusTone,
  PRIORITAS_OPTIONS,
} from './newItemPrConstants';

interface EditableRow {
  key: string;
  id?: string;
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

function makeEmptyEditRow(): EditableRow {
  return {
    key: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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

function recordToEditableRows(record: NewItemPrRecord): EditableRow[] {
  if (record.items.length === 0) return [makeEmptyEditRow()];
  return record.items.map((it) => ({
    key: it.id,
    id: it.id,
    nama_spek: it.nama_spek,
    part_no_merk: it.part_no_merk,
    asset_id: it.asset_id,
    mesin_unit: it.mesin_unit,
    jenis_kebutuhan: it.jenis_kebutuhan || 'Sparepart',
    qty_diminta: String(it.qty_diminta),
    satuan: it.satuan || 'Pcs',
    prioritas: it.prioritas,
    foto_info_grup: it.foto_info_grup,
    admin_pr_status: it.admin_pr_status || '',
    keterangan: it.keterangan || '',
  }));
}

// ============================================================================
// 1. MODAL EDIT DRAGGABLE (TEKNISI MAKS 1x / ADMIN UNLIMITED)
// ============================================================================
interface NewItemPrEditModalProps {
  open: boolean;
  record: NewItemPrRecord | null;
  isAdmin: boolean;
  assets: Asset[];
  spareparts: Sparepart[];
  uomUnits: UomUnit[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export const NewItemPrEditModal: React.FC<NewItemPrEditModalProps> = ({
  open,
  record,
  ...rest
}) => {
  if (!open || !record) return null;
  return <NewItemPrEditModalInner key={record.id} record={record} {...rest} />;
};

const NewItemPrEditModalInner: React.FC<
  Omit<NewItemPrEditModalProps, 'open' | 'record'> & { record: NewItemPrRecord }
> = ({ record, isAdmin, assets, spareparts, uomUnits, onClose, onSaved }) => {
  const updateMut = useUpdateNewItemPr();
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const techSigRef = useRef<NewItemSignaturePadHandle | null>(null);

  const [requestDate, setRequestDate] = useState(record.request_date);
  const [shift] = useState<number>(record.shift);
  const [shiftLabel, setShiftLabel] = useState(record.shift_label);
  const [technicianId, setTechnicianId] = useState(record.technician_id || '');
  const [technicianName, setTechnicianName] = useState(record.technician_name);
  const [refMode, setRefMode] = useState<'manual' | 'auto'>(record.ref_mode);
  const [refType, setRefType] = useState<'' | 'WO' | 'PM'>(record.ref_type);
  const [refWoId, setRefWoId] = useState<string | null>(record.ref_wo_id);
  const [refPmPlanId, setRefPmPlanId] = useState<string | null>(record.ref_pm_plan_id);
  const [refPmHistoryId, setRefPmHistoryId] = useState<string | null>(record.ref_pm_history_id);
  const [woPmNumber, setWoPmNumber] = useState(record.wo_pm_number);
  const [docNo, setDocNo] = useState(record.doc_no);
  const [revNo, setRevNo] = useState(record.rev_no);
  const [revDate, setRevDate] = useState(record.rev_date);
  const [adminNotes] = useState(record.admin_notes);
  const [rows, setRows] = useState<EditableRow[]>(() => recordToEditableRows(record));
  const deferredRows = useDeferredValue(rows);
  const [woPickerOpen, setWoPickerOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [sigDirty, setSigDirty] = useState(false);

  const handleTechSigStateChange = useCallback(() => {
    if (techSigRef.current?.isModified()) {
      setSigDirty(true);
    }
  }, []);

  const similarMatchesMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof findSimilarSpareparts>>();
    deferredRows.forEach((row) => {
      map.set(row.key, findSimilarSpareparts(spareparts, row.nama_spek, row.part_no_merk, 2));
    });
    return map;
  }, [deferredRows, spareparts]);

  const satuanList = useMemo(() => {
    const set = new Set<string>(DEFAULT_SATUAN_OPTIONS);
    uomUnits.forEach((u) => {
      if (u.is_active && u.kode_satuan) set.add(u.kode_satuan);
    });
    return Array.from(set);
  }, [uomUnits]);

  const techPool = useMemo(() => {
    if (isAdmin && allMasterTechnicians.length > 0) return allMasterTechnicians;
    return activeTechnicians.length > 0 ? activeTechnicians : allMasterTechnicians;
  }, [isAdmin, activeTechnicians, allMasterTechnicians]);

  const updateRow = (key: string, patch: Partial<EditableRow>) => {
    setFormDirty(true);
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const handleSelectWoPm = (sel: WoPmSelection) => {
    setFormDirty(true);
    setRefMode('auto');
    setRefType(sel.refType);
    setRefWoId(sel.refWoId);
    setRefPmPlanId(sel.refPmPlanId);
    setRefPmHistoryId(sel.refPmHistoryId);
    setWoPmNumber(sel.woPmNumber);
  };

  const handleSave = async () => {
    setErrorMsg(null);
    if (!technicianName.trim()) {
      setErrorMsg('Nama Teknisi wajib diisi.');
      return;
    }

    if (!techSigRef.current?.hasSignature()) {
      setErrorMsg('Tanda tangan digital Teknisi wajib terisi sebelum menyimpan perubahan.');
      return;
    }

    const parsedItems: NewItemPrItemInput[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.nama_spek.trim()) {
        setErrorMsg(`Baris ${i + 1}: Nama Sparepart & Spesifikasi Teknis wajib diisi.`);
        return;
      }
      const qtyNum = Number(r.qty_diminta);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        setErrorMsg(`Baris ${i + 1}: Qty Diminta harus berupa angka lebih dari 0.`);
        return;
      }
      parsedItems.push({
        nama_spek: r.nama_spek.trim(),
        part_no_merk: r.part_no_merk.trim(),
        asset_id: r.asset_id,
        mesin_unit: r.mesin_unit.trim(),
        jenis_kebutuhan: r.jenis_kebutuhan.trim() || 'Sparepart',
        qty_diminta: qtyNum,
        satuan: r.satuan.trim() || 'Pcs',
        prioritas: r.prioritas,
        foto_info_grup: r.foto_info_grup,
        admin_pr_status: isAdmin ? r.admin_pr_status.trim() : '',
        keterangan: r.keterangan.trim(),
      });
    }

    setSaving(true);
    try {
      const secOk = await verifyTechnicianSecurityBeforeSave();
      if (!secOk) return;

      let nextSigPath: string | null = null;
      let nextSigUrl: string | null = null;
      if (techSigRef.current?.isModified()) {
        const uploaded = await techSigRef.current.captureAndUpload(`tek_${record.request_code}`);
        if (uploaded) {
          nextSigPath = uploaded.storagePath;
          nextSigUrl = uploaded.publicUrl;
        }
      }

      await updateMut.mutateAsync({
        request_id: record.id,
        request_date: requestDate,
        shift,
        shift_code: shift === 2 ? 'SHIFT_2' : shift === 3 ? 'SHIFT_3' : 'SHIFT_1',
        shift_label: shiftLabel,
        technician_id: technicianId || null,
        technician_name: technicianName.trim(),
        ref_mode: refMode,
        ref_type: refType,
        ref_wo_id: refWoId,
        ref_pm_plan_id: refPmPlanId,
        ref_pm_history_id: refPmHistoryId,
        wo_pm_number: woPmNumber.trim(),
        tech_signature_path: nextSigPath,
        tech_signature_url: nextSigUrl,
        doc_no: isAdmin ? docNo.trim() : null,
        rev_no: isAdmin ? revNo.trim() : null,
        rev_date: isAdmin ? revDate.trim() : null,
        admin_notes: isAdmin ? adminNotes.trim() : null,
        items: parsedItems,
      });

      onSaved(
        isAdmin
          ? `Perubahan ${record.request_code} berhasil disimpan.`
          : `Perubahan ${record.request_code} berhasil disimpan (kuota edit 1x Teknisi terpakai).`
      );
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan perubahan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DraggableModal
        open
        isDirty={formDirty || sigDirty}
        onClose={onClose}
        title={`Edit Permintaan Barang Baru — ${record.request_code}`}
        icon="edit"
        size="2xl"
        badge={
          !isAdmin ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-400/20 text-amber-800 dark:text-amber-300 border border-amber-300/35">
              Kesempatan Edit 1x
            </span>
          ) : undefined
        }
        footer={
          <>
            <TactileButton variant="secondary" onClick={onClose} className="px-4 py-2 text-xs">
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={saving}
              onClick={handleSave}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs font-semibold"
            >
              {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
            </TactileButton>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Nama Teknisi
              </label>
              <SearchableSelect
                value={technicianId}
                onChange={(val) => {
                  const id = val;
                  setFormDirty(true);
                  setTechnicianId(id);
                  const found = techPool.find((t) => t.id === id);
                  if (found) setTechnicianName(found.nama);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="">{technicianName || '-- Pilih Teknisi --'}</option>
                {techPool.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nama} ({t.jabatan || t.divisi})
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Shift / Jam
              </label>
              <input
                type="text"
                value={shiftLabel}
                readOnly={!isAdmin}
                onChange={(e) => {
                  setFormDirty(true);
                  setShiftLabel(e.target.value);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Tanggal Pengajuan
              </label>
              <input
                type="date"
                value={requestDate}
                readOnly={!isAdmin}
                onChange={(e) => {
                  setFormDirty(true);
                  setRequestDate(e.target.value);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                  No. WO / PM (jika ada)
                </label>
                <button
                  type="button"
                  onClick={() => setWoPickerOpen(true)}
                  className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                >
                  Pilih WO/PM
                </button>
              </div>
              <input
                type="text"
                value={woPmNumber}
                onChange={(e) => {
                  setFormDirty(true);
                  setWoPmNumber(e.target.value);
                  setRefMode('manual');
                  setRefType('');
                  setRefWoId(null);
                  setRefPmPlanId(null);
                  setRefPmHistoryId(null);
                }}
                placeholder="Manual atau pilih WO/PM"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>
          </div>

          {isAdmin && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60">
              <div>
                <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                  Doc No. (Kop PDF)
                </label>
                <input
                  type="text"
                  value={docNo}
                  onChange={(e) => {
                    setFormDirty(true);
                    setDocNo(e.target.value);
                  }}
                  className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                  Rev No.
                </label>
                <input
                  type="text"
                  value={revNo}
                  onChange={(e) => {
                    setFormDirty(true);
                    setRevNo(e.target.value);
                  }}
                  className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                  Rev.
                </label>
                <input
                  type="text"
                  value={revDate}
                  onChange={(e) => {
                    setFormDirty(true);
                    setRevDate(e.target.value);
                  }}
                  className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                />
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Daftar Item Barang ({rows.length})
              </span>
              <TactileButton
                variant="secondary"
                icon="plus"
                onClick={() => {
                  setFormDirty(true);
                  setRows((prev) => [...prev, makeEmptyEditRow()]);
                }}
                className="px-3 py-1.5 text-xs"
              >
                Tambah Baris
              </TactileButton>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-x-auto bg-white dark:bg-[#152033] lenis-scroller">
              <table className="w-full min-w-[1180px] text-xs border-collapse">
                <thead className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                  <tr>
                    <th className="px-2 py-2 text-center w-9">No</th>
                    <th className="px-2 py-2 text-left min-w-[230px]">
                      Nama Sparepart &amp; Spesifikasi Teknis
                    </th>
                    <th className="px-2 py-2 text-left w-36">Part No. / Merek</th>
                    <th className="px-2 py-2 text-left w-44">Mesin / Unit</th>
                    <th className="px-2 py-2 text-left w-32">Jenis kebutuhan</th>
                    <th className="px-2 py-2 text-center w-20">Qty Diminta</th>
                    <th className="px-2 py-2 text-left w-24">Satuan</th>
                    <th className="px-2 py-2 text-left w-28">Prioritas</th>
                    <th className="px-2 py-2 text-center w-28">Foto info ke grup</th>
                    <th className="px-2 py-2 text-left w-36">isi sudah diajukan (admin)</th>
                    <th className="px-2 py-2 text-left w-40">Keterangan</th>
                    <th className="px-2 py-2 text-center w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                  {rows.map((r, idx) => {
                    const simMatches = similarMatchesMap.get(r.key) ?? [];
                    return (
                      <tr key={r.key} className="align-top">
                        <td className="px-2 py-2 text-center font-mono text-[#475569] dark:text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="px-1.5 py-1.5 space-y-1">
                          <input
                            type="text"
                            value={r.nama_spek}
                            onChange={(e) => updateRow(r.key, { nama_spek: e.target.value })}
                            placeholder="Nama sparepart & spesifikasi teknis"
                            className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                          />
                          {simMatches.map((m) => (
                            <p
                              key={m.sparepart.id}
                              className="text-[10px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 border border-amber-500/25 rounded-md px-2 py-1 leading-snug"
                            >
                              Item serupa sudah terdaftar di Gudang:{' '}
                              <strong className="font-mono">{m.sparepart.part_code}</strong> -{' '}
                              {m.sparepart.part_name}, Stok:{' '}
                              <strong className="tabular-nums">
                                {m.sparepart.current_stock} {m.sparepart.unit}
                              </strong>
                            </p>
                          ))}
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            value={r.part_no_merk}
                            onChange={(e) => updateRow(r.key, { part_no_merk: e.target.value })}
                            placeholder="Part No. / Merek"
                            className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <EquipmentHybridInput
                            assets={assets}
                            value={r.mesin_unit}
                            assetId={r.asset_id}
                            onChange={(mesin_unit, asset_id) =>
                              updateRow(r.key, { mesin_unit, asset_id })
                            }
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <SearchableSelect
                            value={r.jenis_kebutuhan}
                            onChange={(val) => updateRow(r.key, { jenis_kebutuhan: val })}
                            className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                          >
                            {JENIS_KEBUTUHAN_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </SearchableSelect>
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            min="0.001"
                            step="any"
                            value={r.qty_diminta}
                            onChange={(e) => updateRow(r.key, { qty_diminta: e.target.value })}
                            className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs text-center font-mono tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            list="fpb-edit-satuan-list"
                            value={r.satuan}
                            onChange={(e) => updateRow(r.key, { satuan: e.target.value })}
                            className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <SearchableSelect
                            value={r.prioritas}
                            onChange={(val) =>
                              updateRow(r.key, { prioritas: val as NewItemPriority })
                            }
                            className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                          >
                            {PRIORITAS_OPTIONS.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </SearchableSelect>
                        </td>
                        <td className="px-1.5 py-1.5">
                          <div className="flex items-center justify-center gap-1 bg-slate-50 dark:bg-[#0b1220] p-0.5 rounded-lg border border-slate-200 dark:border-slate-700/60">
                            {(['Sudah', 'Belum'] as const).map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => updateRow(r.key, { foto_info_grup: opt })}
                                className={`flex-1 px-1.5 py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                                  r.foto_info_grup === opt
                                    ? opt === 'Sudah'
                                      ? 'bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                                      : 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40'
                                    : 'text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                                }`}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            value={r.admin_pr_status}
                            disabled={!isAdmin}
                            onChange={(e) => updateRow(r.key, { admin_pr_status: e.target.value })}
                            placeholder={isAdmin ? 'No. PR / Status' : 'Khusus Admin'}
                            className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs disabled:opacity-45 disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            value={r.keterangan}
                            onChange={(e) => updateRow(r.key, { keterangan: e.target.value })}
                            placeholder="Unit stop, seal bocor"
                            className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                          />
                        </td>
                        <td className="px-1.5 py-1.5 text-center">
                          <button
                            type="button"
                            disabled={rows.length <= 1}
                            onClick={() => {
                              setFormDirty(true);
                              setRows((prev) => prev.filter((item) => item.key !== r.key));
                            }}
                            aria-label="Hapus baris"
                            className="w-7 h-7 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-red-500/20 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-300 inline-flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <FlaticonIcon name="trash" size="xs" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <datalist id="fpb-edit-satuan-list">
                {satuanList.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
          </div>

          <NewItemSignaturePad
            ref={techSigRef}
            label="TTD Teknisi (Diajukan oleh)"
            signerName={technicianName}
            required
            allowImageUpload={isAdmin}
            initialPreviewUrl={resolveSignatureImageUrl(
              record.tech_signature_path,
              record.tech_signature_url
            )}
            initialStoragePath={record.tech_signature_path}
            height={110}
            onStateChange={handleTechSigStateChange}
          />

          {errorMsg && (
            <div className="p-3 rounded-xl mieruka-pill-kritis text-xs font-medium flex items-center gap-2">
              <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </DraggableModal>

      <WoPmPickerModal
        open={woPickerOpen}
        onClose={() => setWoPickerOpen(false)}
        onSelect={handleSelectWoPm}
      />
    </>
  );
};

// ============================================================================
// 2. MODAL VERIFIKASI & TTD KOORDINATOR + "+ DAFTARKAN KE MASTER GUDANG"
// ============================================================================
interface NewItemPrVerifyModalProps {
  open: boolean;
  record: NewItemPrRecord | null;
  isAdmin: boolean;
  defaultCoordinatorName: string;
  allowUploadSignature: boolean;
  onClose: () => void;
  onVerified: (message: string) => void;
}

export const NewItemPrVerifyModal: React.FC<NewItemPrVerifyModalProps> = ({
  open,
  record,
  ...rest
}) => {
  if (!open || !record) return null;
  return <NewItemPrVerifyModalInner key={record.id} record={record} {...rest} />;
};

const NewItemPrVerifyModalInner: React.FC<
  Omit<NewItemPrVerifyModalProps, 'open' | 'record'> & { record: NewItemPrRecord }
> = ({ record, isAdmin, defaultCoordinatorName, allowUploadSignature, onClose, onVerified }) => {
  const verifyMut = useVerifyNewItemPr();
  const coordSigRef = useRef<NewItemSignaturePadHandle | null>(null);

  const initialNormalizedStatus = (() => {
    const norm = normalizeDisplayStatus(record.status);
    if (norm === 'Diproses PR' || norm === 'Selesai' || norm === 'Ditolak') {
      return norm as NewItemPrStatus;
    }
    return 'Diproses PR' as NewItemPrStatus;
  })();

  const [status, setStatus] = useState<NewItemPrStatus>(initialNormalizedStatus);
  const [coordinatorName, setCoordinatorName] = useState(
    () => record.coordinator_name || defaultCoordinatorName
  );
  const [adminNotes, setAdminNotes] = useState(record.admin_notes || '');
  const [docNo, setDocNo] = useState(record.doc_no || '');
  const [revNo, setRevNo] = useState(record.rev_no || '');
  const [revDate, setRevDate] = useState(record.rev_date || '');
  const [itemStatuses, setItemStatuses] = useState<Record<string, string>>({});
  const [registeredLocal, setRegisteredLocal] = useState<Record<string, string>>({});
  const [registerTarget, setRegisterTarget] = useState<NewItemPrItemRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [sigDirty, setSigDirty] = useState(false);

  const handleCoordSigStateChange = useCallback(() => {
    if (coordSigRef.current?.isModified()) {
      setSigDirty(true);
    }
  }, []);

  const isPrProcessed =
    status === 'Diproses PR' ||
    status === 'Selesai' ||
    status === 'Diproses Admin' ||
    status === 'Sudah Diajukan PR';

  const handleVerifySave = async () => {
    setErrorMsg(null);
    if (!coordinatorName.trim()) {
      setErrorMsg('Nama Koordinator / Pemeriksa wajib diisi.');
      return;
    }

    setSaving(true);
    try {
      let sigPath: string | null = null;
      let sigUrl: string | null = null;
      if (coordSigRef.current?.isModified()) {
        const uploaded = await coordSigRef.current.captureAndUpload(`koor_${record.request_code}`);
        if (uploaded) {
          sigPath = uploaded.storagePath;
          sigUrl = uploaded.publicUrl;
        }
      }

      await verifyMut.mutateAsync({
        request_id: record.id,
        status,
        coordinator_name: coordinatorName.trim(),
        coordinator_signature_path: sigPath,
        coordinator_signature_url: sigUrl,
        admin_notes: adminNotes.trim(),
        doc_no: docNo.trim(),
        rev_no: revNo.trim(),
        rev_date: revDate.trim(),
        item_updates: record.items.map((it) => ({
          id: it.id,
          admin_pr_status: (itemStatuses[it.id] ?? it.admin_pr_status ?? '').trim(),
        })),
      });

      onVerified(`Verifikasi & TTD Koordinator untuk ${record.request_code} tersimpan.`);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan verifikasi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DraggableModal
        open
        isDirty={formDirty || sigDirty}
        onClose={onClose}
        title={`Verifikasi & TTD Koordinator — ${record.request_code}`}
        icon="shield-check"
        size="2xl"
        footer={
          <>
            <TactileButton variant="secondary" onClick={onClose} className="px-4 py-2 text-xs">
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={saving}
              onClick={handleVerifySave}
              icon="check"
              iconVariant="sr"
              className="px-4 py-2 text-xs font-semibold"
            >
              {saving ? 'Menyimpan...' : 'Simpan Verifikasi & TTD'}
            </TactileButton>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Status Pengajuan
              </label>
              <SearchableSelect
                value={status}
                onChange={(val) => {
                  setFormDirty(true);
                  setStatus(val as NewItemPrStatus);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="Menunggu Verifikasi">Menunggu Verifikasi</option>
                <option value="Diproses PR">Diproses PR</option>
                <option value="Selesai">Selesai</option>
                <option value="Ditolak">Ditolak</option>
              </SearchableSelect>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Nama Koordinator <span className="text-red-600 dark:text-red-400">*</span>
              </label>
              <input
                type="text"
                value={coordinatorName}
                onChange={(e) => {
                  setFormDirty(true);
                  setCoordinatorName(e.target.value);
                }}
                placeholder="Nama pemeriksa / koordinator"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Doc No. / Rev No. / Rev.
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="text"
                  value={docNo}
                  onChange={(e) => {
                    setFormDirty(true);
                    setDocNo(e.target.value);
                  }}
                  placeholder="Doc No."
                  className="luxury-input px-2 py-2 rounded-lg text-[11px]"
                />
                <input
                  type="text"
                  value={revNo}
                  onChange={(e) => {
                    setFormDirty(true);
                    setRevNo(e.target.value);
                  }}
                  placeholder="Rev No."
                  className="luxury-input px-2 py-2 rounded-lg text-[11px]"
                />
                <input
                  type="text"
                  value={revDate}
                  onChange={(e) => {
                    setFormDirty(true);
                    setRevDate(e.target.value);
                  }}
                  placeholder="Rev."
                  className="luxury-input px-2 py-2 rounded-lg text-[11px]"
                />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Catatan Admin
              </label>
              <input
                type="text"
                value={adminNotes}
                onChange={(e) => {
                  setFormDirty(true);
                  setAdminNotes(e.target.value);
                }}
                placeholder="Catatan verifikasi opsional"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-x-auto bg-white dark:bg-[#152033]">
            <table className="w-full min-w-[960px] text-xs border-collapse">
              <thead className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                <tr>
                  <th className="px-2.5 py-2 text-center w-10">No</th>
                  <th className="px-2.5 py-2 text-left">Nama Sparepart &amp; Spesifikasi</th>
                  <th className="px-2.5 py-2 text-left w-36">Mesin / Unit</th>
                  <th className="px-2.5 py-2 text-center w-20">Qty</th>
                  <th className="px-2.5 py-2 text-center w-24">Prioritas</th>
                  <th className="px-2.5 py-2 text-left w-48 text-amber-800 dark:text-amber-300">
                    isi sudah diajukan (admin)
                  </th>
                  {isAdmin && (
                    <th className="px-2.5 py-2 text-right w-48">Master Gudang</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                {record.items.map((it) => {
                  const regCode = registeredLocal[it.id] || it.registered_part_code || '';
                  return (
                    <tr key={it.id}>
                      <td className="px-2.5 py-2 text-center font-mono text-[#475569] dark:text-slate-400">
                        {it.line_no}
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{it.nama_spek}</div>
                        {it.part_no_merk && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">{it.part_no_merk}</div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-[#475569] dark:text-slate-400">{it.mesin_unit || '-'}</td>
                      <td className="px-2.5 py-2 text-center font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                        {it.qty_diminta} {it.satuan}
                      </td>
                      <td className="px-2.5 py-2 text-center">
                        <StatusBadge
                          tone={newItemPriorityTone(it.prioritas)}
                          label={it.prioritas}
                        />
                      </td>
                      <td className="px-2.5 py-1.5">
                        <input
                          type="text"
                          value={itemStatuses[it.id] ?? it.admin_pr_status ?? ''}
                          onChange={(e) => {
                            setFormDirty(true);
                            setItemStatuses((prev) => ({ ...prev, [it.id]: e.target.value }));
                          }}
                          placeholder="Masukkan Nomor PR / status"
                          className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs border-amber-400/60 dark:border-[#f59e0b]/40"
                        />
                      </td>
                      {isAdmin && (
                        <td className="px-2.5 py-1.5 text-right">
                          {regCode ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-mono font-semibold mieruka-pill-normal">
                              <FlaticonIcon name="check-circle" variant="sr" size="xs" />
                              Terdaftar: {regCode}
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={!isPrProcessed}
                              title={
                                isPrProcessed
                                  ? 'Daftarkan item ini ke Master Sparepart Gudang'
                                  : 'Ubah status ke Diproses PR atau Selesai terlebih dahulu'
                              }
                              onClick={() =>
                                setRegisterTarget({
                                  ...it,
                                  admin_pr_status: itemStatuses[it.id] ?? it.admin_pr_status,
                                })
                              }
                              className="luxury-tactile px-2.5 py-1.5 rounded-lg border border-amber-400/60 dark:border-[#f59e0b]/40 bg-slate-100 dark:bg-[#1e293b] hover:bg-[#D4AF37] hover:text-[#0B0D12] text-amber-800 dark:text-amber-300 text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap transition-colors"
                            >
                              + Daftarkan ke Master Gudang
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <NewItemSignaturePad
            ref={coordSigRef}
            label="Diperiksa & Diajukan oleh — TTD Koordinator"
            signerName={coordinatorName}
            allowImageUpload={allowUploadSignature}
            initialPreviewUrl={resolveSignatureImageUrl(
              record.coordinator_signature_path,
              record.coordinator_signature_url
            )}
            initialStoragePath={record.coordinator_signature_path}
            height={128}
            onStateChange={handleCoordSigStateChange}
          />

          {errorMsg && (
            <div className="p-3 rounded-xl mieruka-pill-kritis text-xs font-medium flex items-center gap-2">
              <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </DraggableModal>

      <RegisterToWarehouseModal
        open={Boolean(registerTarget)}
        requestCode={record.request_code}
        item={registerTarget}
        onClose={() => setRegisterTarget(null)}
        onRegistered={(partCode) => {
          if (registerTarget) {
            setRegisteredLocal((prev) => ({ ...prev, [registerTarget.id]: partCode }));
          }
          onVerified(`Item berhasil didaftarkan ke Master Gudang dengan kode ${partCode}.`);
        }}
      />
    </>
  );
};

// ============================================================================
// 3. MODAL DETAIL READ-ONLY DRAGGABLE
// ============================================================================
interface NewItemPrDetailModalProps {
  open: boolean;
  record: NewItemPrRecord | null;
  onClose: () => void;
  onOpenPrint: (record: NewItemPrRecord) => void;
}

export const NewItemPrDetailModal: React.FC<NewItemPrDetailModalProps> = ({
  open,
  record,
  onClose,
  onOpenPrint,
}) => {
  if (!record) return null;

  const techSig = resolveSignatureImageUrl(record.tech_signature_path, record.tech_signature_url);
  const coordSig = resolveSignatureImageUrl(
    record.coordinator_signature_path,
    record.coordinator_signature_url
  );
  const displayStatus = normalizeDisplayStatus(record.status);

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`Detail Permintaan — ${record.request_code}`}
      icon="document"
      size="xl"
      badge={<StatusBadge tone={newItemStatusTone(record.status)} label={displayStatus} />}
      footer={
        <>
          <TactileButton variant="secondary" onClick={onClose} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
          <TactileButton
            variant="gold"
            icon="print"
            iconVariant="sr"
            onClick={() => {
              onClose();
              onOpenPrint(record);
            }}
            className="px-4 py-2 text-xs font-semibold"
          >
            Export PDF (A4 Landscape)
          </TactileButton>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white dark:bg-[#152033] p-3.5 rounded-xl border border-slate-200 dark:border-slate-700/60">
          <div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Nama Teknisi</span>
            <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{record.technician_name}</span>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Shift / Jam</span>
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {record.shift_label || `Shift ${record.shift}`}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Tanggal Pengajuan</span>
            <span className="font-mono font-medium text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
              {record.request_date}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 block">No. WO / PM</span>
            <span className="font-mono font-medium text-amber-800 dark:text-amber-300">
              {record.wo_pm_number || '-'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-x-auto bg-white dark:bg-[#152033]">
          <table className="w-full min-w-[900px] text-xs border-collapse">
            <thead className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
              <tr>
                <th className="px-2 py-2 text-center w-8">No</th>
                <th className="px-2 py-2 text-left">Nama Sparepart &amp; Spesifikasi Teknis</th>
                <th className="px-2 py-2 text-left">Part No. / Merek</th>
                <th className="px-2 py-2 text-left">Mesin / Unit</th>
                <th className="px-2 py-2 text-center">Jenis</th>
                <th className="px-2 py-2 text-center">Qty</th>
                <th className="px-2 py-2 text-center">Prioritas</th>
                <th className="px-2 py-2 text-center">Foto Grup</th>
                <th className="px-2 py-2 text-left">isi sudah diajukan (admin)</th>
                <th className="px-2 py-2 text-left">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
              {record.items.map((it) => (
                <tr key={it.id}>
                  <td className="px-2 py-2 text-center font-mono text-[#475569] dark:text-slate-400">{it.line_no}</td>
                  <td className="px-2 py-2 text-[#0f172a] dark:text-[#f8fafc] font-medium">
                    <div>{it.nama_spek}</div>
                    {it.registered_part_code && (
                      <span className="mt-1 inline-block px-2 py-0.5 rounded-full text-[10px] font-mono mieruka-pill-normal">
                        Master Gudang: {it.registered_part_code}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-[#475569] dark:text-slate-400">{it.part_no_merk || '-'}</td>
                  <td className="px-2 py-2 text-[#475569] dark:text-slate-400">{it.mesin_unit || '-'}</td>
                  <td className="px-2 py-2 text-center text-slate-700 dark:text-slate-200">{it.jenis_kebutuhan}</td>
                  <td className="px-2 py-2 text-center font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                    {it.qty_diminta} {it.satuan}
                  </td>
                  <td className="px-2 py-2 text-center">
                    <StatusBadge tone={newItemPriorityTone(it.prioritas)} label={it.prioritas} />
                  </td>
                  <td className="px-2 py-2 text-center">
                    <StatusBadge
                      tone={it.foto_info_grup === 'Sudah' ? 'normal' : 'waspada'}
                      label={it.foto_info_grup}
                    />
                  </td>
                  <td className="px-2 py-2 font-mono text-amber-800 dark:text-amber-300">{it.admin_pr_status || '-'}</td>
                  <td className="px-2 py-2 text-[#475569] dark:text-slate-400">{it.keterangan || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 text-center space-y-2">
            <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">Diajukan oleh (Teknisi)</p>
            <div className="h-24 rounded-lg bg-[#F8FAFC] flex items-center justify-center p-2">
              {techSig ? (
                <img src={techSig} alt="TTD Teknisi" className="max-h-20 object-contain" />
              ) : (
                <span className="text-slate-500 dark:text-slate-400 text-[11px]">Belum ada TTD</span>
              )}
            </div>
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{record.technician_name}</p>
          </div>
          <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 text-center space-y-2">
            <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
              Diperiksa &amp; Diajukan oleh (Koordinator)
            </p>
            <div className="h-24 rounded-lg bg-[#F8FAFC] flex items-center justify-center p-2">
              {coordSig ? (
                <img src={coordSig} alt="TTD Koordinator" className="max-h-20 object-contain" />
              ) : (
                <span className="text-slate-500 dark:text-slate-400 text-[11px]">Menunggu verifikasi Koordinator</span>
              )}
            </div>
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{record.coordinator_name || '-'}</p>
          </div>
        </div>
      </div>
    </DraggableModal>
  );
};
