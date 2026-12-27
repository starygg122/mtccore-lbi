import React, { useMemo, useRef, useState } from 'react';
import { supabase, getErrorMessage } from '../../lib/supabase';
import { withUploadGuard } from '../../stores/useUploadGuardStore';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  MASTER_SIGNATURE_ROLE_CATEGORIES,
  MasterSignatureRecord,
  MasterSignatureRoleCategory,
  resolveSignaturePublicUrl,
  useCreateMasterSignature,
  useDeleteMasterSignature,
  useMasterSignatures,
  useUpdateMasterSignature,
} from '../../hooks/useWoFr13Queries';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SignatureCanvas } from '../../components/ui/SignatureCanvas';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { EmptyState } from '../../components/ui/EmptyState';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

export const MasterSignatureModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canManage = isAdminOrSuper(currentUser?.role);

  const { data: signatures = [], isLoading } = useMasterSignatures(true);
  const createMut = useCreateMasterSignature();
  const updateMut = useUpdateMasterSignature();
  const deleteMut = useDeleteMasterSignature();

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | MasterSignatureRoleCategory>('all');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MasterSignatureRecord | null>(null);
  const [fullName, setFullName] = useState('');
  const [department, setDepartment] = useState('');
  const [roleCategory, setRoleCategory] = useState<MasterSignatureRoleCategory>('Pemohon');
  const [sigUrl, setSigUrl] = useState('');
  const [storagePath, setStoragePath] = useState('');
  const [inputTab, setInputTab] = useState<'upload' | 'canvas'>('upload');
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const departments = useMemo(() => {
    const set = new Set<string>();
    signatures.forEach((s) => {
      if (s.department.trim()) set.add(s.department.trim());
    });
    return Array.from(set).sort();
  }, [signatures]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return signatures.filter((s) => {
      if (roleFilter !== 'all' && s.role_category !== roleFilter) return false;
      if (deptFilter !== 'all' && s.department.trim() !== deptFilter) return false;
      if (statusFilter === 'active' && !s.is_active) return false;
      if (statusFilter === 'inactive' && s.is_active) return false;
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.department.toLowerCase().includes(q) ||
        s.role_category.toLowerCase().includes(q)
      );
    });
  }, [signatures, roleFilter, deptFilter, statusFilter, search]);

  const openCreateModal = () => {
    setEditing(null);
    setFullName('');
    setDepartment('');
    setRoleCategory('Pemohon');
    setSigUrl('');
    setStoragePath('');
    setInputTab('upload');
    setNotice(null);
    setModalOpen(true);
  };

  const openEditModal = (rec: MasterSignatureRecord) => {
    setEditing(rec);
    setFullName(rec.full_name);
    setDepartment(rec.department);
    setRoleCategory(rec.role_category);
    setSigUrl(rec.signature_url);
    setStoragePath(rec.storage_path || '');
    setInputTab('upload');
    setNotice(null);
    setModalOpen(true);
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNotice({ type: 'err', text: 'File harus berupa gambar PNG transparan.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setNotice({ type: 'err', text: 'Ukuran file gambar TTD maksimal 5 MB.' });
      return;
    }
    setUploading(true);
    setNotice(null);
    try {
      const uploaded = await withUploadGuard(async () => {
        const rawExt = file.name.split('.').pop()?.toLowerCase() || 'png';
        const ext = ['png', 'webp', 'jpg', 'jpeg'].includes(rawExt) ? rawExt : 'png';
        const path = `master_sig_${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from('cmms-signatures')
          .upload(path, file, { contentType: file.type, upsert: false });
        if (upErr) throw upErr;
        const { data: pub } = supabase.storage.from('cmms-signatures').getPublicUrl(path);
        return { path, publicUrl: pub.publicUrl };
      });
      setStoragePath(uploaded.path);
      setSigUrl(uploaded.publicUrl);
    } catch (err) {
      setNotice({ type: 'err', text: getErrorMessage(err, 'Gagal mengunggah gambar TTD.') });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!fullName.trim()) {
      setNotice({ type: 'err', text: 'Nama lengkap wajib diisi.' });
      return;
    }
    if (!sigUrl.trim()) {
      setNotice({ type: 'err', text: 'Gambar TTD (PNG transparan atau kanvas) wajib diisi.' });
      return;
    }
    try {
      if (editing) {
        await updateMut.mutateAsync({
          id: editing.id,
          full_name: fullName,
          department,
          role_category: roleCategory,
          signature_url: sigUrl,
          storage_path: storagePath,
        });
        setNotice({ type: 'ok', text: `Master TTD "${fullName}" berhasil diperbarui.` });
      } else {
        await createMut.mutateAsync({
          full_name: fullName,
          department,
          role_category: roleCategory,
          signature_url: sigUrl,
          storage_path: storagePath,
        });
        setNotice({ type: 'ok', text: `Master TTD "${fullName}" berhasil ditambahkan.` });
      }
      setModalOpen(false);
    } catch (err) {
      setNotice({ type: 'err', text: getErrorMessage(err, 'Gagal menyimpan Master TTD.') });
    }
  };

  const handleToggleActive = async (rec: MasterSignatureRecord) => {
    try {
      await updateMut.mutateAsync({ id: rec.id, is_active: !rec.is_active });
      setNotice({
        type: 'ok',
        text: `TTD "${rec.full_name}" ${rec.is_active ? 'dinonaktifkan' : 'diaktifkan kembali'}.`,
      });
    } catch (err) {
      setNotice({ type: 'err', text: getErrorMessage(err, 'Gagal mengubah status TTD.') });
    }
  };

  const handleDelete = async (rec: MasterSignatureRecord) => {
    if (!window.confirm(`Hapus permanen Master TTD "${rec.full_name}"?`)) return;
    try {
      await deleteMut.mutateAsync(rec.id);
      setNotice({ type: 'ok', text: `Master TTD "${rec.full_name}" dihapus.` });
    } catch (err) {
      setNotice({ type: 'err', text: getErrorMessage(err, 'Gagal menghapus Master TTD.') });
    }
  };

  if (!canManage) {
    return (
      <div className="p-6">
        <EmptyState
          icon="lock"
          title="Akses Terbatas"
          description="Modul Master Database Tanda Tangan hanya dapat dikelola oleh Super Admin & Admin."
        />
      </div>
    );
  }

  return (
    <div className="w-full px-4 sm:px-6 py-5 pb-20 space-y-5">
      {/* Header */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2.5">
            <FlaticonIcon name="pencil" variant="sr" size="md" className="text-amber-700 dark:text-amber-300" />
            Master Database Tanda Tangan (All TTD)
          </h1>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-1">
            Repositori TTD PNG transparan terpusat lintas modul (WO FR.PMT.13, PM, Activity Log).
            Dipakai ulang otomatis oleh Hybrid Signature Picker &amp; Export PDF.
          </p>
        </div>

        <TactileButton
          variant="gold"
          onClick={openCreateModal}
          icon="plus"
          className="px-4 py-2 text-xs"
        >
          Tambah Master TTD
        </TactileButton>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <FlaticonIcon
            name="search"
            size="xs"
            className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama, divisi, atau kategori role..."
            className="luxury-input w-full pl-8 pr-3 py-1.5 rounded-xl text-xs"
          />
        </div>

        <SearchableSelect
          value={roleFilter}
          onChange={(val) => setRoleFilter(val as typeof roleFilter)}
          className="luxury-input px-3 py-1.5 rounded-xl text-xs"
        >
          <option value="all">Semua Kategori Role ({signatures.length})</option>
          {MASTER_SIGNATURE_ROLE_CATEGORIES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </SearchableSelect>

        <SearchableSelect
          value={deptFilter}
          onChange={(val) => setDeptFilter(val)}
          className="luxury-input px-3 py-1.5 rounded-xl text-xs"
        >
          <option value="all">Semua Divisi</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </SearchableSelect>

        <SearchableSelect
          value={statusFilter}
          onChange={(val) => setStatusFilter(val as typeof statusFilter)}
          className="luxury-input px-3 py-1.5 rounded-xl text-xs"
        >
          <option value="all">Semua Status</option>
          <option value="active">Aktif</option>
          <option value="inactive">Nonaktif</option>
        </SearchableSelect>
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

      {/* Grid Master Signatures */}
      {isLoading ? (
        <div className="text-center py-10 text-xs text-[#475569] dark:text-slate-400">
          Memuat Master Tanda Tangan...
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="pencil"
          title="Belum ada Master Tanda Tangan"
          description="Tambahkan TTD Pemohon, Head Dept, Teknisi, QC, User, dan Koor Maintenance agar bisa dipilih instan saat input WO."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((rec) => (
            <div
              key={rec.id}
              className={`bg-white dark:bg-[#152033] rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                rec.is_active
                  ? 'border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55'
                  : 'border-slate-200 dark:border-slate-700/60 opacity-65'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc] truncate">{rec.full_name}</h3>
                    <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
                      {rec.department || 'Tanpa Divisi'}
                    </p>
                  </div>
                  <StatusBadge
                    tone={rec.is_active ? 'normal' : 'neutral'}
                    label={rec.is_active ? 'Aktif' : 'Nonaktif'}
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40">
                    {rec.role_category}
                  </span>
                </div>

                {/* Preview di atas background putih persis seperti PDF */}
                <div className="rounded-xl bg-white border border-slate-200 p-3 flex flex-col items-center justify-center min-h-[84px]">
                  <img
                    src={resolveSignaturePublicUrl(rec.signature_url)}
                    alt={`TTD ${rec.full_name}`}
                    className="max-h-14 max-w-full object-contain"
                  />
                  <div className="w-3/4 border-b-2 border-double border-black mt-1" />
                  <span className="text-[10px] text-slate-800 font-semibold mt-0.5 truncate max-w-full">
                    {rec.full_name}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                <button
                  type="button"
                  onClick={() => openEditModal(rec)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-slate-700/60 text-[11px] font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer flex items-center gap-1"
                >
                  <FlaticonIcon name="edit" size="xs" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleActive(rec)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-slate-700/60 text-[11px] font-semibold text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                >
                  {rec.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(rec)}
                  className="px-2 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-500/20 border border-rose-500/25 text-[11px] font-semibold text-rose-700 dark:text-rose-300 cursor-pointer"
                  title="Hapus Permanen"
                >
                  <FlaticonIcon name="trash" size="xs" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal Tambah / Edit Master TTD */}
      <DraggableModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Master TTD — ${editing.full_name}` : 'Tambah Master Tanda Tangan'}
        icon="pencil"
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#475569] dark:text-slate-400 mb-1">
                Nama Lengkap *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Contoh: Muthia Rahmawati"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569] dark:text-slate-400 mb-1">
                Divisi / Departemen
              </label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Contoh: Produksi - Packaging"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#475569] dark:text-slate-400 mb-1">
              Kategori Role *
            </label>
            <SearchableSelect
              value={roleCategory}
              onChange={(val) => setRoleCategory(val as MasterSignatureRoleCategory)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              {MASTER_SIGNATURE_ROLE_CATEGORIES.map((rc) => (
                <option key={rc} value={rc}>
                  {rc}
                </option>
              ))}
            </SearchableSelect>
          </div>

          {/* Sumber Gambar TTD */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setInputTab('upload')}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                  inputTab === 'upload'
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                }`}
              >
                Upload PNG Transparan
              </button>
              <button
                type="button"
                onClick={() => setInputTab('canvas')}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                  inputTab === 'canvas'
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                }`}
              >
                Gambar di Kanvas
              </button>
            </div>

            {inputTab === 'upload' ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-600/80 bg-slate-100 dark:bg-[#1e293b] p-4 text-center space-y-3">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  onChange={handleUploadFile}
                  className="hidden"
                />
                {sigUrl ? (
                  <div className="bg-white rounded-xl p-3 inline-flex flex-col items-center">
                    <img
                      src={resolveSignaturePublicUrl(sigUrl)}
                      alt="Preview TTD"
                      className="max-h-20 object-contain"
                    />
                  </div>
                ) : (
                  <p className="text-xs text-[#475569] dark:text-slate-400">
                    Unggah file PNG transparan agar TTD tampil bersih tanpa bingkai di PDF.
                  </p>
                )}
                <div>
                  <TactileButton
                    type="button"
                    variant="secondary"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    icon="upload"
                    className="px-4 py-2 text-xs"
                  >
                    {uploading ? 'Mengunggah...' : sigUrl ? 'Ganti File PNG' : 'Pilih File PNG'}
                  </TactileButton>
                </div>
              </div>
            ) : (
              <SignatureCanvas
                label="Goreskan Tanda Tangan"
                signerName={fullName || undefined}
                filePrefix="master_sig"
                height={140}
                initialPreviewUrl={sigUrl ? resolveSignaturePublicUrl(sigUrl) : null}
                onSave={(res) => {
                  setSigUrl(res.publicUrl);
                  setStoragePath(res.storagePath);
                }}
                onClear={() => {
                  setSigUrl('');
                  setStoragePath('');
                }}
              />
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
            <TactileButton
              type="button"
              variant="secondary"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              type="submit"
              variant="gold"
              disabled={createMut.isPending || updateMut.isPending}
              icon="check"
              className="px-4 py-2 text-xs"
            >
              {editing ? 'Simpan Perubahan' : 'Simpan ke Master TTD'}
            </TactileButton>
          </div>
        </form>
      </DraggableModal>
    </div>
  );
};
