import React, { useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { withUploadGuard } from '../../stores/useUploadGuardStore';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  MASTER_SIGNATURE_ROLE_CATEGORIES,
  MasterSignatureRecord,
  MasterSignatureRoleCategory,
  WoSingleSignatureData,
  resolveSignaturePublicUrl,
  useCreateMasterSignature,
  useMasterSignatures,
} from '../../hooks/useWoFr13Queries';
import { SignatureCanvas } from './SignatureCanvas';
import { FlaticonIcon } from './FlaticonIcon';
import { TactileButton } from './MotionPrimitives';
import { SearchableSelect } from './SearchableSelect';

export interface HybridSignatureValue {
  name: string;
  department: string;
  signature_url: string;
  storage_path: string;
  master_signature_id?: string | null;
  status: 'Signed' | 'Pending' | 'N/A';
}

interface HybridSignaturePickerProps {
  label: string;
  roleCategory: MasterSignatureRoleCategory;
  value: HybridSignatureValue;
  onChange: (next: HybridSignatureValue) => void;
  required?: boolean;
  allowSkip?: boolean;
  allowNA?: boolean;
  defaultDepartment?: string;
  compact?: boolean;
}

type PickerMode = 'master' | 'new';

/**
 * Komponen Hybrid Signature Picker 3-Mode:
 * 1. Pilih dari Master (Searchable Dropdown) -> auto-fill Nama, Divisi, & TTD PNG
 * 2. Tambah Baru & Simpan ke Master (Admin/Super Admin dengan centang "Simpan ke Master TTD")
 * 3. Tambah Sekali Pakai (Tanpa Save ke Master)
 */
export const HybridSignaturePicker: React.FC<HybridSignaturePickerProps> = ({
  label,
  roleCategory,
  value,
  onChange,
  required = false,
  allowSkip = false,
  allowNA = false,
  defaultDepartment = '',
  compact = false,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canSaveMaster = isAdminOrSuper(currentUser?.role);
  const { data: masterList = [], isLoading } = useMasterSignatures(false);
  const createMaster = useCreateMasterSignature();

  const [mode, setMode] = useState<PickerMode>('master');
  const [search, setSearch] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [showAllRoles, setShowAllRoles] = useState(false);

  // State mode tambah baru (Mode 2 & Mode 3)
  const [newName, setNewName] = useState(value.name || '');
  const [newDept, setNewDept] = useState(value.department || defaultDepartment);
  const [newRoleCat, setNewRoleCat] = useState<MasterSignatureRoleCategory>(roleCategory);
  const [saveToMaster, setSaveToMaster] = useState<boolean>(canSaveMaster);
  const [inputMethod, setInputMethod] = useState<'canvas' | 'upload'>('canvas');
  const [tempSigUrl, setTempSigUrl] = useState<string>('');
  const [tempStoragePath, setTempStoragePath] = useState<string>('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [savingNew, setSavingNew] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredMaster = useMemo(() => {
    const q = search.trim().toLowerCase();
    return masterList.filter((m) => {
      if (!showAllRoles && m.role_category !== roleCategory) return false;
      if (!q) return true;
      return (
        m.full_name.toLowerCase().includes(q) ||
        m.department.toLowerCase().includes(q) ||
        m.role_category.toLowerCase().includes(q)
      );
    });
  }, [masterList, roleCategory, search, showAllRoles]);

  const handleSelectMaster = (item: MasterSignatureRecord) => {
    onChange({
      name: item.full_name,
      department: item.department,
      signature_url: item.signature_url,
      storage_path: item.storage_path || item.signature_url,
      master_signature_id: item.id,
      status: 'Signed',
    });
    setDropdownOpen(false);
    setSearch('');
  };

  const handleClear = () => {
    onChange({
      name: '',
      department: defaultDepartment,
      signature_url: '',
      storage_path: '',
      master_signature_id: null,
      status: 'Pending',
    });
    setTempSigUrl('');
    setTempStoragePath('');
    setErrorMsg(null);
  };

  const handleUploadPng = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('File harus berupa gambar PNG transparan / gambar tanda tangan.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Ukuran file gambar TTD maksimal 5 MB.');
      return;
    }
    setUploadingFile(true);
    setErrorMsg(null);
    try {
      const uploaded = await withUploadGuard(async () => {
        const rawExt = file.name.split('.').pop()?.toLowerCase() || 'png';
        const ext = ['png', 'webp', 'jpg', 'jpeg'].includes(rawExt) ? rawExt : 'png';
        const safeRole = roleCategory.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
        const storagePath = `hybrid_${safeRole}_${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from('cmms-signatures')
          .upload(storagePath, file, { contentType: file.type, upsert: false });
        if (upErr) throw upErr;
        const { data: pub } = supabase.storage.from('cmms-signatures').getPublicUrl(storagePath);
        return { storagePath, publicUrl: pub.publicUrl };
      });
      setTempStoragePath(uploaded.storagePath);
      setTempSigUrl(uploaded.publicUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengunggah gambar TTD.');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyNewSignature = async () => {
    setErrorMsg(null);
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setErrorMsg('Nama penanda tangan wajib diisi.');
      return;
    }
    if (!tempSigUrl) {
      setErrorMsg('Silakan gambar atau unggah file TTD terlebih dahulu (klik Simpan TTD pada kanvas).');
      return;
    }

    setSavingNew(true);
    try {
      let masterId: string | null = null;
      if (canSaveMaster && saveToMaster) {
        const created = await createMaster.mutateAsync({
          full_name: trimmedName,
          department: newDept.trim(),
          role_category: newRoleCat,
          signature_url: tempSigUrl,
          storage_path: tempStoragePath,
        });
        masterId = created.id;
      }

      onChange({
        name: trimmedName,
        department: newDept.trim(),
        signature_url: tempSigUrl,
        storage_path: tempStoragePath || tempSigUrl,
        master_signature_id: masterId,
        status: 'Signed',
      });
      setMode('master');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan tanda tangan.');
    } finally {
      setSavingNew(false);
    }
  };

  const previewUrl = resolveSignaturePublicUrl(value.signature_url || value.storage_path);
  const isSigned = value.status === 'Signed' && Boolean(previewUrl);
  const isNA = value.status === 'N/A';

  return (
    <div
      className={`bg-white dark:bg-[#152033] rounded-2xl border ${
        isSigned
          ? 'border-emerald-500/35'
          : isNA
            ? 'border-slate-200 dark:border-slate-700/60'
            : required
              ? 'border-amber-400/60 dark:border-[#f59e0b]/40'
              : 'border-slate-200 dark:border-slate-700/60'
      } ${compact ? 'p-3' : 'p-3.5'} space-y-2.5`}
    >
      {/* Header Slot */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc] truncate">{label}</span>
          {required ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
              Wajib
            </span>
          ) : allowSkip ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
              Boleh Skip
            </span>
          ) : null}
          {isSigned && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
              Terisi
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {allowNA && (
            <button
              type="button"
              onClick={() =>
                onChange(
                  isNA
                    ? { ...value, status: previewUrl ? 'Signed' : 'Pending' }
                    : {
                        name: '',
                        department: '',
                        signature_url: '',
                        storage_path: '',
                        master_signature_id: null,
                        status: 'N/A',
                      }
                )
              }
              className={`px-2 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer transition-colors ${
                isNA
                  ? 'bg-slate-600/30 border-slate-400/50 text-white'
                  : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
              }`}
            >
              {isNA ? 'Status: N/A' : 'Tandai N/A'}
            </button>
          )}
          {isSigned && (
            <button
              type="button"
              onClick={handleClear}
              className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-rose-50 dark:bg-rose-500/15 border border-rose-500/25 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
            >
              Hapus
            </button>
          )}
        </div>
      </div>

      {/* Preview jika sudah terisi */}
      {isSigned && (
        <div className="rounded-xl bg-white p-2.5 flex items-center justify-between gap-3 border border-emerald-500/30">
          <div className="min-w-0 text-left">
            <p className="text-xs font-bold text-slate-900 truncate">{value.name || '-'}</p>
            {value.department && (
              <p className="text-[11px] text-slate-600 truncate">{value.department}</p>
            )}
            <p className="text-[10px] text-emerald-700 font-semibold mt-0.5">
              {value.master_signature_id ? 'Dari Master TTD' : 'TTD Sekali Pakai'}
            </p>
          </div>
          <img
            src={previewUrl}
            alt={`TTD ${value.name}`}
            className="h-12 max-w-[130px] object-contain shrink-0"
          />
        </div>
      )}

      {!isNA && !isSigned && (
        <>
          {/* Switch Mode: Pilih Master vs Tambah Baru / Sekali Pakai */}
          <div className="grid grid-cols-2 gap-1 bg-white dark:bg-[#0b1220] p-1 rounded-xl border border-slate-200 dark:border-slate-700/60">
            <button
              type="button"
              onClick={() => {
                setMode('master');
                setErrorMsg(null);
              }}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                mode === 'master'
                  ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
              }`}
            >
              <FlaticonIcon name="search" size="xs" />
              Pilih Master TTD
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('new');
                setErrorMsg(null);
              }}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                mode === 'new'
                  ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
              }`}
            >
              <FlaticonIcon name="pencil" size="xs" />
              {canSaveMaster ? 'Tambah Baru / Sekali Pakai' : 'TTD Langsung'}
            </button>
          </div>

          {mode === 'master' ? (
            <div className="relative space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <FlaticonIcon
                    name="search"
                    size="xs"
                    className="text-slate-500 dark:text-slate-400 absolute left-2.5 top-2.5 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={search}
                    onFocus={() => setDropdownOpen(true)}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setDropdownOpen(true);
                    }}
                    placeholder={`Cari nama ${roleCategory} di Master TTD...`}
                    className="luxury-input w-full pl-8 pr-3 py-1.5 rounded-xl text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowAllRoles((v) => !v)}
                  className={`px-2 py-1.5 rounded-xl text-[10px] font-semibold border cursor-pointer whitespace-nowrap ${
                    showAllRoles
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                  }`}
                  title="Tampilkan seluruh kategori Master TTD"
                >
                  {showAllRoles ? 'Semua Role' : roleCategory}
                </button>
              </div>

              {dropdownOpen && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] max-h-48 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700/60 shadow-xl">
                  {isLoading ? (
                    <div className="p-3 text-[11px] text-[#475569] dark:text-slate-400 text-center">
                      Memuat Master TTD...
                    </div>
                  ) : filteredMaster.length === 0 ? (
                    <div className="p-3 text-[11px] text-[#475569] dark:text-slate-400 text-center space-y-1.5">
                      <p>Tidak ada TTD &ldquo;{roleCategory}&rdquo; yang cocok.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('new');
                          setNewName(search.trim());
                          setDropdownOpen(false);
                        }}
                        className="text-amber-700 dark:text-amber-300 hover:underline font-semibold cursor-pointer"
                      >
                        + Buat TTD baru untuk &ldquo;{search.trim() || roleCategory}&rdquo;
                      </button>
                    </div>
                  ) : (
                    filteredMaster.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectMaster(item)}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-white/[0.08] text-left cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                            {item.full_name}
                          </p>
                          <p className="text-[10px] text-[#475569] dark:text-slate-400 truncate">
                            {item.department || '-'} • {item.role_category}
                          </p>
                        </div>
                        <div className="bg-white rounded px-1.5 py-0.5 shrink-0">
                          <img
                            src={resolveSignaturePublicUrl(item.signature_url)}
                            alt={item.full_name}
                            className="h-7 max-w-[72px] object-contain"
                          />
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                    Nama Lengkap *
                  </label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Contoh: Muthia Rahmawati"
                    className="luxury-input w-full px-2.5 py-1.5 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                    Divisi / Departemen
                  </label>
                  <input
                    type="text"
                    value={newDept}
                    onChange={(e) => setNewDept(e.target.value)}
                    placeholder="Contoh: Produksi - Packaging"
                    className="luxury-input w-full px-2.5 py-1.5 rounded-xl text-xs"
                  />
                </div>
              </div>

              {/* Pilih metode: Kanvas atau Upload PNG */}
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setInputMethod('canvas')}
                  className={`px-2.5 py-1 rounded-lg border cursor-pointer font-semibold ${
                    inputMethod === 'canvas'
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                  }`}
                >
                  Gambar TTD (Kanvas)
                </button>
                <button
                  type="button"
                  onClick={() => setInputMethod('upload')}
                  className={`px-2.5 py-1 rounded-lg border cursor-pointer font-semibold ${
                    inputMethod === 'upload'
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                  }`}
                >
                  Upload PNG Transparan
                </button>
              </div>

              {inputMethod === 'canvas' ? (
                <SignatureCanvas
                  label={`Goreskan TTD ${label}`}
                  signerName={newName || undefined}
                  filePrefix={`wo_${roleCategory.toLowerCase().replace(/\s+/g, '_')}`}
                  height={110}
                  initialPreviewUrl={tempSigUrl || null}
                  onSave={(res) => {
                    setTempSigUrl(res.publicUrl);
                    setTempStoragePath(res.storagePath);
                    setErrorMsg(null);
                  }}
                  onClear={() => {
                    setTempSigUrl('');
                    setTempStoragePath('');
                  }}
                />
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-600/80 bg-slate-100 dark:bg-[#1e293b] p-3 text-center space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/webp,image/jpeg"
                    onChange={handleUploadPng}
                    className="hidden"
                  />
                  {tempSigUrl ? (
                    <div className="bg-white rounded-lg p-2 inline-block">
                      <img src={tempSigUrl} alt="Preview TTD" className="h-14 object-contain" />
                    </div>
                  ) : null}
                  <div>
                    <TactileButton
                      type="button"
                      variant="secondary"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploadingFile}
                      icon="upload"
                      className="px-3 py-1.5 text-xs"
                    >
                      {uploadingFile ? 'Mengunggah...' : 'Pilih File PNG TTD'}
                    </TactileButton>
                  </div>
                </div>
              )}

              {/* Checkbox Mode 2 vs Mode 3 */}
              {canSaveMaster && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 dark:bg-[#1e293b] rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-700/60">
                  <label className="flex items-center gap-2 text-xs text-[#0f172a] dark:text-[#f8fafc] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveToMaster}
                      onChange={(e) => setSaveToMaster(e.target.checked)}
                      className="accent-amber-600 dark:accent-[#f59e0b] w-3.5 h-3.5"
                    />
                    <span>
                      <strong>Simpan ke Master TTD</strong>{' '}
                      <span className="text-[#475569] dark:text-slate-400 text-[10px]">
                        (kosongkan untuk sekali pakai)
                      </span>
                    </span>
                  </label>
                  {saveToMaster && (
                    <SearchableSelect
                      value={newRoleCat}
                      onChange={(val) => setNewRoleCat(val as MasterSignatureRoleCategory)}
                      className="luxury-input px-2 py-1 rounded-lg text-[11px]"
                    >
                      {MASTER_SIGNATURE_ROLE_CATEGORIES.map((rc) => (
                        <option key={rc} value={rc}>
                          {rc}
                        </option>
                      ))}
                    </SearchableSelect>
                  )}
                </div>
              )}

              {errorMsg && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">{errorMsg}</p>
              )}

              <div className="flex justify-end gap-2">
                <TactileButton
                  type="button"
                  variant="gold"
                  disabled={savingNew || !tempSigUrl}
                  onClick={handleApplyNewSignature}
                  icon="check"
                  className="px-3.5 py-1.5 text-xs"
                >
                  {savingNew
                    ? 'Menyimpan...'
                    : canSaveMaster && saveToMaster
                      ? 'Simpan ke Master & Pakai'
                      : 'Pakai TTD Ini'}
                </TactileButton>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

// ============================================================================
// MULTI-TEKNISI HYBRID SIGNATURE PICKER (1 - 3 Teknisi Sekaligus)
// ============================================================================
export interface MultiSignerItem {
  name: string;
  department?: string;
  signature_url: string;
  storage_path: string;
  master_signature_id?: string | null;
}

interface MultiTechnicianSignaturePickerProps {
  label?: string;
  signers: MultiSignerItem[];
  onChange: (next: MultiSignerItem[]) => void;
  maxSigners?: number;
}

export const MultiTechnicianSignaturePicker: React.FC<MultiTechnicianSignaturePickerProps> = ({
  label = 'TTD Teknisi Pelaksana (Wajib min. 1, maks. 3)',
  signers,
  onChange,
  maxSigners = 3,
}) => {
  const [slotCount, setSlotCount] = useState<number>(() => Math.max(1, signers.length));

  const updateSlot = (idx: number, val: HybridSignatureValue) => {
    const next = [...signers];
    if (val.status === 'Signed' && val.signature_url) {
      next[idx] = {
        name: val.name,
        department: val.department,
        signature_url: val.signature_url,
        storage_path: val.storage_path,
        master_signature_id: val.master_signature_id,
      };
    } else {
      next.splice(idx, 1);
    }
    onChange(next.filter((s) => Boolean(s && s.signature_url)));
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 bg-slate-50 dark:bg-[#0b1220] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
            <FlaticonIcon name="users" size="xs" />
            {label}
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400">
            TTD Teknisi 1–{maxSigners} akan dirender sejajar horizontal pada PDF FR.PMT.13.
          </p>
        </div>
        {slotCount < maxSigners && (
          <button
            type="button"
            onClick={() => setSlotCount((c) => Math.min(maxSigners, c + 1))}
            className="px-2.5 py-1 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 cursor-pointer"
          >
            + Tambah Teknisi ({slotCount}/{maxSigners})
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
        {Array.from({ length: slotCount }, (_, idx) => {
          const cur = signers[idx];
          const val: HybridSignatureValue = cur
            ? {
                name: cur.name,
                department: cur.department || 'Maintenance',
                signature_url: cur.signature_url,
                storage_path: cur.storage_path,
                master_signature_id: cur.master_signature_id,
                status: 'Signed',
              }
            : {
                name: '',
                department: 'Maintenance',
                signature_url: '',
                storage_path: '',
                master_signature_id: null,
                status: 'Pending',
              };
          return (
            <div key={idx} className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider font-semibold text-[#475569] dark:text-slate-400">
                  Teknisi #{idx + 1} {idx === 0 ? '(Wajib)' : '(Opsional)'}
                </span>
                {idx > 0 && !cur && (
                  <button
                    type="button"
                    onClick={() => setSlotCount((c) => Math.max(1, c - 1))}
                    className="text-[10px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    Tutup Slot
                  </button>
                )}
              </div>
              <HybridSignaturePicker
                label={`Teknisi ${idx + 1}`}
                roleCategory="Teknisi"
                value={val}
                onChange={(next) => updateSlot(idx, next)}
                required={idx === 0}
                defaultDepartment="Maintenance"
                compact
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};

export function toWoSingleSignatureData(val: HybridSignatureValue): WoSingleSignatureData {
  return {
    name: val.name,
    department: val.department,
    signature_url: val.signature_url,
    storage_path: val.storage_path,
    master_signature_id: val.master_signature_id ?? null,
    status: val.status,
    signed_at: val.status === 'Signed' ? new Date().toISOString() : undefined,
  };
}
