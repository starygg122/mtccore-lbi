import React, { useEffect, useState } from 'react';
import { getErrorMessage } from '../../lib/supabase';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  DEFAULT_FR_PMT_13_TEMPLATE,
  MASTER_SIGNATURE_ROLE_CATEGORIES,
  MasterSignatureRoleCategory,
  WoHygieneItemTemplate,
  WoSignatureSlotTemplate,
  useSaveWoFormTemplate,
  useWoFormTemplate,
} from '../../hooks/useWoFr13Queries';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { EmptyState } from '../../components/ui/EmptyState';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

function moveItem<T>(arr: T[], fromIdx: number, toIdx: number): T[] {
  if (toIdx < 0 || toIdx >= arr.length) return arr;
  const copy = [...arr];
  const [moved] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, moved);
  return copy;
}

export const WoFormTemplateSettings: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canEdit = isAdminOrSuper(currentUser?.role);
  const { data: template, isLoading } = useWoFormTemplate('FR.PMT.13');
  const saveMut = useSaveWoFormTemplate();

  const [docNumber, setDocNumber] = useState(DEFAULT_FR_PMT_13_TEMPLATE.doc_number);
  const [revision, setRevision] = useState(DEFAULT_FR_PMT_13_TEMPLATE.revision);
  const [title, setTitle] = useState(DEFAULT_FR_PMT_13_TEMPLATE.title);
  const [hygieneItems, setHygieneItems] = useState<WoHygieneItemTemplate[]>(
    DEFAULT_FR_PMT_13_TEMPLATE.hygiene_items
  );
  const [reqSlots, setReqSlots] = useState<WoSignatureSlotTemplate[]>(
    DEFAULT_FR_PMT_13_TEMPLATE.request_signature_slots
  );
  const [handoverSlots, setHandoverSlots] = useState<WoSignatureSlotTemplate[]>(
    DEFAULT_FR_PMT_13_TEMPLATE.handover_signature_slots
  );
  const [dragHygieneIdx, setDragHygieneIdx] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!template) return;
    setDocNumber(template.doc_number || DEFAULT_FR_PMT_13_TEMPLATE.doc_number);
    setRevision(template.revision || DEFAULT_FR_PMT_13_TEMPLATE.revision);
    setTitle(template.title || DEFAULT_FR_PMT_13_TEMPLATE.title);
    setHygieneItems(
      Array.isArray(template.hygiene_items) && template.hygiene_items.length > 0
        ? [...template.hygiene_items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        : DEFAULT_FR_PMT_13_TEMPLATE.hygiene_items
    );
    setReqSlots(
      Array.isArray(template.request_signature_slots) && template.request_signature_slots.length > 0
        ? [...template.request_signature_slots].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        : DEFAULT_FR_PMT_13_TEMPLATE.request_signature_slots
    );
    setHandoverSlots(
      Array.isArray(template.handover_signature_slots) &&
        template.handover_signature_slots.length > 0
        ? [...template.handover_signature_slots].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        : DEFAULT_FR_PMT_13_TEMPLATE.handover_signature_slots
    );
  }, [template]);

  if (!canEdit) {
    return (
      <EmptyState
        icon="lock"
        title="Akses Terbatas"
        description="Pengaturan Form WO Dinamis hanya dapat diakses oleh Super Admin & Admin."
      />
    );
  }

  const handleAddHygiene = () => {
    const id = `item_${Date.now()}`;
    setHygieneItems((prev) => [
      ...prev,
      {
        id,
        label: 'Item Pemeriksaan Baru',
        default_value: 'no',
        order: prev.length + 1,
      },
    ]);
  };

  const handleResetDefault = () => {
    if (!window.confirm('Kembalikan susunan template ke standar FR.PMT.13 default?')) return;
    setDocNumber(DEFAULT_FR_PMT_13_TEMPLATE.doc_number);
    setRevision(DEFAULT_FR_PMT_13_TEMPLATE.revision);
    setTitle(DEFAULT_FR_PMT_13_TEMPLATE.title);
    setHygieneItems(DEFAULT_FR_PMT_13_TEMPLATE.hygiene_items);
    setReqSlots(DEFAULT_FR_PMT_13_TEMPLATE.request_signature_slots);
    setHandoverSlots(DEFAULT_FR_PMT_13_TEMPLATE.handover_signature_slots);
    setNotice({ type: 'ok', text: 'Draft dikembalikan ke default. Klik Simpan Template untuk menerapkan.' });
  };

  const handleSave = async () => {
    setNotice(null);
    if (!docNumber.trim() || !title.trim()) {
      setNotice({ type: 'err', text: 'No. Dokumen dan Judul wajib diisi.' });
      return;
    }
    try {
      const normalizedHygiene = hygieneItems.map((it, idx) => ({ ...it, order: idx + 1 }));
      const normalizedReq = reqSlots.map((sl, idx) => ({ ...sl, order: idx + 1 }));
      const normalizedHandover = handoverSlots.map((sl, idx) => ({ ...sl, order: idx + 1 }));

      const nextVersion = (template?.version || 1) + 1;
      await saveMut.mutateAsync({
        template_code: 'FR.PMT.13',
        doc_number: docNumber,
        revision,
        title,
        hygiene_items: normalizedHygiene,
        request_signature_slots: normalizedReq,
        handover_signature_slots: normalizedHandover,
        nextVersion,
      });
      setNotice({
        type: 'ok',
        text: `Template Form WO berhasil disimpan (Versi v${nextVersion}). Transaksi WO baru akan menggunakan template ini, sementara WO lama tetap menjaga snapshot historisnya.`,
      });
    } catch (err) {
      setNotice({ type: 'err', text: getErrorMessage(err, 'Gagal menyimpan template Form WO.') });
    }
  };

  const renderSlotEditor = (
    titleLabel: string,
    slots: WoSignatureSlotTemplate[],
    setSlots: React.Dispatch<React.SetStateAction<WoSignatureSlotTemplate[]>>
  ) => (
    <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">{titleLabel}</h3>
          <p className="text-[11px] text-[#475569] dark:text-slate-400">
            Atur urutan, label cetak, kategori Master TTD, serta aturan Wajib/Skip &amp; Multi-TTD.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            setSlots((prev) => [
              ...prev,
              {
                key: `slot_${Date.now()}`,
                label: 'Slot TTD Baru',
                role_category: 'User',
                required: false,
                allow_skip: true,
                multi: false,
                order: prev.length + 1,
              },
            ])
          }
          className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 cursor-pointer"
        >
          + Tambah Slot TTD
        </button>
      </div>

      <div className="space-y-2">
        {slots.map((slot, idx) => (
          <div
            key={slot.key}
            className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center"
          >
            <div className="md:col-span-3">
              <label className="block text-[10px] text-[#475569] dark:text-slate-400 mb-0.5">Label Cetak PDF</label>
              <input
                type="text"
                value={slot.label}
                onChange={(e) =>
                  setSlots((prev) =>
                    prev.map((s, i) => (i === idx ? { ...s, label: e.target.value } : s))
                  )
                }
                className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[10px] text-[#475569] dark:text-slate-400 mb-0.5">Kategori Master TTD</label>
              <SearchableSelect
                value={slot.role_category}
                onChange={(val) =>
                  setSlots((prev) =>
                    prev.map((s, i) =>
                      i === idx
                        ? { ...s, role_category: val as MasterSignatureRoleCategory }
                        : s
                    )
                  )
                }
                className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              >
                {MASTER_SIGNATURE_ROLE_CATEGORIES.map((rc) => (
                  <option key={rc} value={rc}>
                    {rc}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div className="md:col-span-4 flex flex-wrap items-center gap-3 text-[11px] text-[#0f172a] dark:text-[#f8fafc] pt-3">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={slot.required}
                  onChange={(e) =>
                    setSlots((prev) =>
                      prev.map((s, i) =>
                        i === idx
                          ? { ...s, required: e.target.checked, allow_skip: !e.target.checked }
                          : s
                      )
                    )
                  }
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                Wajib
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={slot.allow_skip}
                  onChange={(e) =>
                    setSlots((prev) =>
                      prev.map((s, i) => (i === idx ? { ...s, allow_skip: e.target.checked } : s))
                    )
                  }
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                Boleh Skip
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={slot.multi}
                  onChange={(e) =>
                    setSlots((prev) =>
                      prev.map((s, i) =>
                        i === idx
                          ? { ...s, multi: e.target.checked, max_signers: e.target.checked ? 3 : 1 }
                          : s
                      )
                    )
                  }
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                Multi-TTD (2-3)
              </label>
            </div>

            <div className="md:col-span-2 flex items-center justify-end gap-1">
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => setSlots((prev) => moveItem(prev, idx, idx - 1))}
                className="p-1.5 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white disabled:opacity-30 cursor-pointer"
                title="Geser Naik"
              >
                <FlaticonIcon name="angle-up" size="xs" />
              </button>
              <button
                type="button"
                disabled={idx === slots.length - 1}
                onClick={() => setSlots((prev) => moveItem(prev, idx, idx + 1))}
                className="p-1.5 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white disabled:opacity-30 cursor-pointer"
                title="Geser Turun"
              >
                <FlaticonIcon name="angle-down" size="xs" />
              </button>
              {!['pemohon', 'teknisi'].includes(slot.key) && (
                <button
                  type="button"
                  onClick={() => setSlots((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-500/25 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                  title="Hapus Slot"
                >
                  <FlaticonIcon name="trash" size="xs" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="w-full space-y-4">
      {/* Header */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
            <FlaticonIcon name="settings-sliders" size="md" className="text-amber-700 dark:text-amber-300" />
            Pengaturan Format &amp; Susunan Form WO (FR.PMT.13)
            <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40">
              v{template?.version || 1}
            </span>
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Snapshot Versioning aktif: setiap WO menyimpan salinan template saat dibuat sehingga
            perubahan di masa depan tidak merusak layout PDF WO lama.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <TactileButton
            type="button"
            variant="secondary"
            onClick={handleResetDefault}
            icon="refresh"
            className="px-3.5 py-2 text-xs"
          >
            Reset Default
          </TactileButton>
          <TactileButton
            type="button"
            variant="gold"
            disabled={saveMut.isPending || isLoading}
            onClick={handleSave}
            icon="check"
            className="px-4 py-2 text-xs"
          >
            {saveMut.isPending ? 'Menyimpan...' : 'Simpan Template Form'}
          </TactileButton>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs border ${
            notice.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* 1. Metadata Header Dokumen */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">1. Metadata Header Dokumen PDF</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-[#475569] dark:text-slate-400 mb-1">No. Dokumen</label>
            <input
              type="text"
              value={docNumber}
              onChange={(e) => setDocNumber(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#475569] dark:text-slate-400 mb-1">Revisi</label>
            <input
              type="text"
              value={revision}
              onChange={(e) => setRevision(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#475569] dark:text-slate-400 mb-1">Judul Dokumen</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>
        </div>
      </div>

      {/* 2. Item Hygiene Clearance Checklist (Drag / Reorder) */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              2. Item Hygiene Clearance Checklist (Seret atau Gunakan Panah untuk Urutkan)
            </h3>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Tentukan pertanyaan pemeriksaan dan nilai default (Yes/Good = V, No = X).
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddHygiene}
            className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 cursor-pointer"
          >
            + Tambah Item Checklist
          </button>
        </div>

        <div className="space-y-2">
          {hygieneItems.map((item, idx) => (
            <div
              key={item.id}
              draggable
              onDragStart={() => setDragHygieneIdx(idx)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragHygieneIdx !== null && dragHygieneIdx !== idx) {
                  setHygieneItems((prev) => moveItem(prev, dragHygieneIdx, idx));
                }
                setDragHygieneIdx(null);
              }}
              className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 p-2.5 flex flex-wrap items-center gap-2.5 cursor-grab active:cursor-grabbing"
            >
              <span className="w-6 h-6 rounded-lg bg-white dark:bg-[#152033] text-[11px] font-mono text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                {idx + 1}
              </span>

              <input
                type="text"
                value={item.label}
                onChange={(e) =>
                  setHygieneItems((prev) =>
                    prev.map((it, i) => (i === idx ? { ...it, label: e.target.value } : it))
                  )
                }
                className="luxury-input flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg text-xs"
              />

              <SearchableSelect
                value={item.default_value}
                onChange={(val) =>
                  setHygieneItems((prev) =>
                    prev.map((it, i) =>
                      i === idx
                        ? { ...it, default_value: val as 'yes' | 'no' }
                        : it
                    )
                  )
                }
                className="luxury-input px-2.5 py-1.5 rounded-lg text-xs"
              >
                <option value="yes">Default: Yes/Good (V)</option>
                <option value="no">Default: No (X)</option>
              </SearchableSelect>

              <label className="flex items-center gap-1 text-[11px] text-[#475569] dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(item.separated)}
                  onChange={(e) =>
                    setHygieneItems((prev) =>
                      prev.map((it, i) =>
                        i === idx ? { ...it, separated: e.target.checked } : it
                      )
                    )
                  }
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                Baris Terpisah
              </label>

              <div className="flex items-center gap-1 ml-auto">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => setHygieneItems((prev) => moveItem(prev, idx, idx - 1))}
                  className="p-1.5 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white disabled:opacity-30 cursor-pointer"
                >
                  <FlaticonIcon name="angle-up" size="xs" />
                </button>
                <button
                  type="button"
                  disabled={idx === hygieneItems.length - 1}
                  onClick={() => setHygieneItems((prev) => moveItem(prev, idx, idx + 1))}
                  className="p-1.5 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white disabled:opacity-30 cursor-pointer"
                >
                  <FlaticonIcon name="angle-down" size="xs" />
                </button>
                <button
                  type="button"
                  onClick={() => setHygieneItems((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-500/25 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                >
                  <FlaticonIcon name="trash" size="xs" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Slot TTD Permohonan & Serah Terima */}
      {renderSlotEditor('3. Slot TTD Blok 1 — Permohonan Divisi', reqSlots, setReqSlots)}
      {renderSlotEditor('4. Slot TTD Blok 3 — Serah Terima', handoverSlots, setHandoverSlots)}
    </div>
  );
};
