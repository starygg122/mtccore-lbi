import React, { useEffect, useMemo, useState } from 'react';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { useTechnicians } from '../../hooks/useCmmsQueries';
import {
  ToolMasterRecord,
  useSparepartCategories,
  useToolsMaster,
} from '../../hooks/useMasterDatabaseQueries';
import {
  ToolLoanRecord,
  useBorrowOrReturnTool,
  useCreateToolFromLoan,
  useToolLoans,
  useWorkOrdersV4,
} from '../../hooks/useMaintenanceQueries';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { guardOfflineSubmit, handleSubmitNetworkError } from '../../hooks/useNetworkStatus';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { AnnouncementsBanner } from '../../components/maintenance/AnnouncementsBanner';
import { calcNextToolCodes } from '../../lib/masterAutoNumber';

interface Props {
  parentTab: WorkspaceTab;
}

type ToolLoanSecView = 'available' | 'active_loans' | 'history';

export const ToolLoanModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const [secView, setSecView] = usePersistedTabSection<ToolLoanSecView>(
    parentTab.id,
    'available',
    ['available', 'active_loans', 'history'] as const
  );
  const toolPerm = useModulePermission('tool_loans', secView);
  const canOperate = isOperationalRole(currentUser?.role) && (toolPerm.create || toolPerm.edit);

  const { data: tools = [], isLoading: loadingTools } = useToolsMaster();
  const { data: toolCategories = [] } = useSparepartCategories();
  const { data: loans = [], isLoading: loadingLoans } = useToolLoans();
  const { data: technicians = [] } = useTechnicians();
  const { data: workOrders = [] } = useWorkOrdersV4();

  const borrowOrReturn = useBorrowOrReturnTool();
  const createTool = useCreateToolFromLoan();

  const [secCollapsed, setSecCollapsed] = useState(false);

  // Borrow Drawer
  const [borrowTool, setBorrowTool] = useState<ToolMasterRecord | null>(null);
  const [borrowQty, setBorrowQty] = useState('1');
  const [borrowTechId, setBorrowTechId] = useState('');
  const [borrowWoId, setBorrowWoId] = useState('');
  const [borrowKeperluan, setBorrowKeperluan] = useState('');
  const [borrowDue, setBorrowDue] = useState('');

  // Return Drawer
  const [returnLoan, setReturnLoan] = useState<ToolLoanRecord | null>(null);
  const [returnKondisi, setReturnKondisi] = useState<'Baik' | 'Perlu Perbaikan' | 'Rusak'>('Baik');
  const [returnCatatan, setReturnCatatan] = useState('');

  // Add Tool Drawer (auto-sync to Database -> Master Alat)
  const [addToolOpen, setAddToolOpen] = useState(false);
  const [newNama, setNewNama] = useState('');
  const [newKategori, setNewKategori] = useState('Alat Kerja MTC');
  const [newLokasi, setNewLokasi] = useState('Workshop MTC');
  const [newTotal, setNewTotal] = useState('1');
  const [newKondisi, setNewKondisi] = useState<'Baik' | 'Perlu Perbaikan' | 'Rusak'>('Baik');

  const borrowDraftData = useMemo(
    () => ({ borrowQty, borrowTechId, borrowWoId, borrowKeperluan, borrowDue }),
    [borrowQty, borrowTechId, borrowWoId, borrowKeperluan, borrowDue]
  );
  const borrowDraft = useLocalDraftSync({
    formKey: 'tool_loan_borrow',
    contextId: borrowTool?.id || 'none',
    data: borrowDraftData,
    enabled: Boolean(borrowTool && canOperate),
    isDirty: (d) => Boolean(d.borrowKeperluan.trim() || d.borrowWoId || d.borrowDue || d.borrowQty !== '1'),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.borrowQty === 'string') setBorrowQty(d.borrowQty);
      if (typeof d.borrowTechId === 'string') setBorrowTechId(d.borrowTechId);
      if (typeof d.borrowWoId === 'string') setBorrowWoId(d.borrowWoId);
      if (typeof d.borrowKeperluan === 'string') setBorrowKeperluan(d.borrowKeperluan);
      if (typeof d.borrowDue === 'string') setBorrowDue(d.borrowDue);
    },
  });

  const addToolDraftData = useMemo(
    () => ({ newNama, newKategori, newLokasi, newTotal, newKondisi }),
    [newNama, newKategori, newLokasi, newTotal, newKondisi]
  );
  const addToolDraft = useLocalDraftSync({
    formKey: 'tool_loan_add_tool',
    contextId: 'new',
    data: addToolDraftData,
    enabled: addToolOpen && canOperate,
    isDirty: (d) => Boolean(d.newNama.trim() || d.newTotal !== '1'),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.newNama === 'string') setNewNama(d.newNama);
      if (typeof d.newKategori === 'string' && d.newKategori) setNewKategori(d.newKategori);
      if (typeof d.newLokasi === 'string' && d.newLokasi) setNewLokasi(d.newLokasi);
      if (typeof d.newTotal === 'string' && d.newTotal) setNewTotal(d.newTotal);
      if (d.newKondisi === 'Baik' || d.newKondisi === 'Perlu Perbaikan' || d.newKondisi === 'Rusak') {
        setNewKondisi(d.newKondisi);
      }
    },
  });

  const nextNewToolAuto = useMemo(
    () => calcNextToolCodes(tools, toolCategories, newKategori),
    [tools, toolCategories, newKategori]
  );

  const activeLoans = useMemo(
    () => loans.filter((l) => l.status !== 'Dikembalikan'),
    [loans]
  );

  const secItems: SecBarItem[] = toolPerm.filterSecItems([
    { id: 'available', label: 'Daftar Alat', icon: 'tool-box', badge: tools.length, badgeTone: 'gold' },
    {
      id: 'active_loans',
      label: 'Sedang Dipinjam',
      icon: 'clock',
      badge: activeLoans.length,
      badgeTone: activeLoans.length > 0 ? 'waspada' : 'normal',
    },
    { id: 'history', label: 'Riwayat Peminjaman', icon: 'list', badge: loans.length },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === secView)) {
      setSecView(secItems[0].id as ToolLoanSecView);
    }
  }, [secItems, secView]);

  const handleBorrowSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!borrowTool || !canOperate) return;
    if (!(await guardOfflineSubmit(() => borrowDraft.saveNow()))) return;
    const tech = technicians.find((t) => t.id === borrowTechId);
    const wo = workOrders.find((w) => w.id === borrowWoId);
    try {
      await borrowOrReturn.mutateAsync({
        action: 'borrow',
        tool_id: borrowTool.id,
        qty: Math.max(1, Number(borrowQty) || 1),
        peminjam_user_id: tech?.id || currentUser?.id || null,
        peminjam_nama: tech?.full_name || currentUser?.full_name || 'Teknisi',
        keperluan: borrowKeperluan,
        work_order_id: wo?.id || null,
        no_wo: wo?.wo_number || '',
        rencana_kembali: borrowDue ? new Date(borrowDue).toISOString() : null,
      });
      borrowDraft.clearDraft();
      setBorrowTool(null);
      setBorrowQty('1');
      setBorrowKeperluan('');
      setBorrowWoId('');
      setBorrowDue('');
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err, () => borrowDraft.saveNow())) return;
      alert(err instanceof Error ? err.message : 'Gagal meminjam alat.');
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnLoan || !canOperate) return;
    if (!(await guardOfflineSubmit())) return;
    try {
      await borrowOrReturn.mutateAsync({
        action: 'return',
        loan_id: returnLoan.id,
        kondisi_kembali: returnKondisi,
        catatan: returnCatatan,
      });
      setReturnLoan(null);
      setReturnCatatan('');
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err)) return;
      alert(err instanceof Error ? err.message : 'Gagal mengembalikan alat.');
    }
  };

  const handleAddTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate || !newNama.trim()) return;
    if (!(await guardOfflineSubmit(() => addToolDraft.saveNow()))) return;
    try {
      await createTool.mutateAsync({
        kode_alat: nextNewToolAuto.kodeAlat,
        nama_alat: newNama.trim(),
        kategori: newKategori.trim(),
        lokasi_simpan: newLokasi.trim(),
        jumlah_total: Math.max(1, Number(newTotal) || 1),
        kondisi: newKondisi,
      });
      addToolDraft.clearDraft();
      setAddToolOpen(false);
      setNewNama('');
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err, () => addToolDraft.saveNow())) return;
      alert(err instanceof Error ? err.message : 'Gagal menambah alat baru.');
    }
  };

  const toolColumns: VirtualColumn<ToolMasterRecord>[] = [
    {
      key: 'kode',
      header: 'Kode Alat',
      width: '120px',
      sortValue: (t) => t.kode_alat || '',
      filterValue: (t) => t.kode_alat || '',
      render: (t) => <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{t.kode_alat}</span>,
    },
    {
      key: 'nama',
      header: 'Nama Alat Kerja',
      sortValue: (t) => t.nama_alat || '',
      filterValue: (t) => `${t.nama_alat} ${t.kategori} ${t.lokasi_simpan}`,
      render: (t) => (
        <div>
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{t.nama_alat}</p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400">
            {t.kategori} · {t.lokasi_simpan}
          </p>
        </div>
      ),
    },
    {
      key: 'stok',
      header: 'Tersedia',
      width: '110px',
      align: 'center',
      sortValue: (t) => Number(t.jumlah_tersedia ?? 0),
      filterValue: (t) => `${t.jumlah_tersedia} / ${t.jumlah_total}`,
      render: (t) => (
        <span className="font-mono font-semibold tabular-nums text-amber-800 dark:text-amber-300">
          {t.jumlah_tersedia} / {t.jumlah_total}
        </span>
      ),
    },
    {
      key: 'kondisi',
      header: 'Kondisi',
      width: '130px',
      sortValue: (t) => t.kondisi || '',
      filterValue: (t) => t.kondisi || '',
      render: (t) => (
        <StatusBadge
          tone={t.kondisi === 'Baik' ? 'normal' : t.kondisi === 'Perlu Perbaikan' ? 'waspada' : 'kritis'}
          dot
          label={t.kondisi}
        />
      ),
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '110px',
      align: 'right',
      render: (t) => (
        <TactileButton
          variant="gold"
          disabled={!canOperate || t.jumlah_tersedia <= 0 || !t.is_active}
          onClick={(e) => {
            e.stopPropagation();
            setBorrowTool(t);
          }}
          icon="plus"
          className="px-3 py-1 text-xs"
        >
          Pinjam
        </TactileButton>
      ),
    },
  ];

  const loanColumns: VirtualColumn<ToolLoanRecord>[] = [
    {
      key: 'code',
      header: 'Kode Pinjam',
      width: '125px',
      sortValue: (l) => l.loan_code || '',
      filterValue: (l) => l.loan_code || '',
      render: (l) => <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{l.loan_code}</span>,
    },
    {
      key: 'alat',
      header: 'Alat & Keperluan',
      sortValue: (l) => `${l.nama_alat} ${l.kode_alat}`,
      filterValue: (l) => `${l.kode_alat} ${l.nama_alat} ${l.no_wo || ''} ${l.keperluan || ''}`,
      render: (l) => (
        <div>
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            {l.kode_alat} — {l.nama_alat} ({l.qty}x)
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400">
            {l.no_wo ? `WO: ${l.no_wo} · ` : ''}
            {l.keperluan || '-'}
          </p>
        </div>
      ),
    },
    {
      key: 'peminjam',
      header: 'Peminjam',
      width: '140px',
      sortValue: (l) => l.peminjam_nama || '',
      filterValue: (l) => l.peminjam_nama || '',
      render: (l) => <span className="text-slate-700 dark:text-slate-200">{l.peminjam_nama}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      width: '130px',
      sortValue: (l) => l.status || '',
      filterValue: (l) => l.status || '',
      render: (l) => (
        <StatusBadge
          tone={l.status === 'Dikembalikan' ? 'normal' : l.status === 'Terlambat' ? 'kritis' : 'waspada'}
          dot
          label={l.status}
        />
      ),
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '120px',
      align: 'right',
      render: (l) =>
        l.status !== 'Dikembalikan' && canOperate ? (
          <TactileButton
            variant="emerald"
            onClick={(e) => {
              e.stopPropagation();
              setReturnLoan(l);
              setReturnKondisi('Baik');
            }}
            icon="check"
            className="px-3 py-1 text-xs"
          >
            Kembalikan
          </TactileButton>
        ) : (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">{l.kondisi_kembali || '-'}</span>
        ),
    },
  ];

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10 space-y-4" data-tab={parentTab.id}>
      <AnnouncementsBanner />

      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <SecondarySidebar
          title="Inventaris Alat"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => setSecView(id as ToolLoanSecView)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((c) => !c)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Peminjaman Alat
            </h2>
            {canOperate && (
              <TactileButton
                variant="obsidian"
                onClick={() => {
                  const defCat =
                    toolCategories.find((c) => c.kode_prefix.toUpperCase() === 'ALT')?.kategori ||
                    toolCategories.find((c) => c.kode_prefix.toUpperCase() === 'TL')?.kategori ||
                    'Alat Kerja MTC';
                  setNewKategori(defCat);
                  setAddToolOpen(true);
                }}
                icon="plus"
                iconVariant="sr"
                className="px-4 py-2 text-xs"
              >
                Tambah Alat Baru
              </TactileButton>
            )}
          </div>

          {secView === 'available' && (
            <VirtualTable
              data={tools}
              columns={toolColumns}
              getRowKey={(t) => t.id}
              isLoading={loadingTools}
              emptyIcon="tool-box"
              emptyTitle="Belum ada alat kerja terdaftar"
            />
          )}

          {secView === 'active_loans' && (
            <VirtualTable
              data={activeLoans}
              columns={loanColumns}
              getRowKey={(l) => l.id}
              isLoading={loadingLoans}
              emptyIcon="check-circle"
              emptyTitle="Semua alat sudah dikembalikan"
            />
          )}

          {secView === 'history' && (
            <VirtualTable
              data={loans}
              columns={loanColumns}
              getRowKey={(l) => l.id}
              isLoading={loadingLoans}
              emptyIcon="list"
              emptyTitle="Belum ada riwayat peminjaman alat"
            />
          )}
        </div>
      </div>

      {/* Modal Pinjam Alat */}
      <DraggableModal
        open={Boolean(borrowTool)}
        onClose={() => setBorrowTool(null)}
        title={borrowTool ? `Pinjam Alat · ${borrowTool.kode_alat} — ${borrowTool.nama_alat}` : ''}
        icon="tool-box"
        size="sm"
        footer={
          <>
            <TactileButton variant="secondary" onClick={() => setBorrowTool(null)} className="px-4 py-2 text-xs">
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={borrowOrReturn.isPending}
              onClick={handleBorrowSubmit}
              icon="check"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              {borrowOrReturn.isPending ? 'Memproses...' : 'Konfirmasi Pinjam'}
            </TactileButton>
          </>
        }
      >
        {borrowTool && (
          <form onSubmit={handleBorrowSubmit} className="space-y-3 text-xs">
            <LocalDraftBadge
              hasDraft={borrowDraft.hasDraft}
              lastSavedAt={borrowDraft.lastSavedAt}
              onResetDraft={() => {
                borrowDraft.clearDraft();
                setBorrowQty('1');
                setBorrowTechId('');
                setBorrowWoId('');
                setBorrowKeperluan('');
                setBorrowDue('');
              }}
              compact
            />
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Teknisi Peminjam (Super Admin dikecualikan)
              </label>
              <SearchableSelect
                value={borrowTechId}
                onChange={(val) => setBorrowTechId(val)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="">{currentUser?.full_name || '-- Pilih Teknisi --'}</option>
                {technicians.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name} ({t.department})
                  </option>
                ))}
              </SearchableSelect>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Jumlah Pinjam (Tersedia: {borrowTool.jumlah_tersedia})
              </label>
              <input
                type="number"
                min={1}
                max={borrowTool.jumlah_tersedia}
                value={borrowQty}
                onChange={(e) => setBorrowQty(e.target.value)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Tautkan ke Work Order (Opsional)
              </label>
              <SearchableSelect
                value={borrowWoId}
                onChange={(val) => setBorrowWoId(val)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="">-- Tidak terhubung WO --</option>
                {workOrders
                  .filter((w) => !['Verified', 'Cancelled'].includes(w.status))
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.wo_number} · {w.master_assets?.asset_code || w.objek_non_mesin}
                    </option>
                  ))}
              </SearchableSelect>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Keperluan</label>
              <input
                type="text"
                value={borrowKeperluan}
                onChange={(e) => setBorrowKeperluan(e.target.value)}
                placeholder="Pekerjaan perbaikan / PM..."
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Rencana Kembali</label>
              <input
                type="datetime-local"
                value={borrowDue}
                onChange={(e) => setBorrowDue(e.target.value)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </form>
        )}
      </DraggableModal>

      {/* Modal Kembalikan Alat */}
      <DraggableModal
        open={Boolean(returnLoan)}
        onClose={() => setReturnLoan(null)}
        title={returnLoan ? `Kembalikan · ${returnLoan.loan_code} — ${returnLoan.nama_alat}` : ''}
        icon="check-circle"
        size="sm"
        footer={
          <>
            <TactileButton variant="secondary" onClick={() => setReturnLoan(null)} className="px-4 py-2 text-xs">
              Batal
            </TactileButton>
            <TactileButton
              variant="emerald"
              disabled={borrowOrReturn.isPending}
              onClick={handleReturnSubmit}
              icon="check"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              {borrowOrReturn.isPending ? 'Menyimpan...' : 'Konfirmasi Kembali'}
            </TactileButton>
          </>
        }
      >
        {returnLoan && (
          <form onSubmit={handleReturnSubmit} className="space-y-3 text-xs">
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Kondisi Saat Kembali</label>
              <SearchableSelect
                value={returnKondisi}
                onChange={(val) =>
                  setReturnKondisi(val as 'Baik' | 'Perlu Perbaikan' | 'Rusak')
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="Baik">Baik</option>
                <option value="Perlu Perbaikan">Perlu Perbaikan</option>
                <option value="Rusak">Rusak</option>
              </SearchableSelect>
            </div>
            <textarea
              rows={3}
              value={returnCatatan}
              onChange={(e) => setReturnCatatan(e.target.value)}
              placeholder="Catatan kondisi pengembalian..."
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </form>
        )}
      </DraggableModal>

      {/* Modal Tambah Alat Baru -> Sinkron Master Alat */}
      <DraggableModal
        open={addToolOpen}
        onClose={() => setAddToolOpen(false)}
        title="Tambah Alat Baru (Sinkron ke Master Alat)"
        icon="tool-box"
        size="sm"
        footer={
          <>
            <TactileButton variant="secondary" onClick={() => setAddToolOpen(false)} className="px-4 py-2 text-xs">
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={createTool.isPending}
              onClick={handleAddTool}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              {createTool.isPending ? 'Menyimpan...' : 'Simpan ke Master Alat'}
            </TactileButton>
          </>
        }
      >
        <form onSubmit={handleAddTool} className="space-y-3 text-xs">
          <LocalDraftBadge
            hasDraft={addToolDraft.hasDraft}
            lastSavedAt={addToolDraft.lastSavedAt}
            onResetDraft={() => {
              addToolDraft.clearDraft();
              setNewNama('');
              setNewKategori('Alat Kerja MTC');
              setNewLokasi('Workshop MTC');
              setNewTotal('1');
              setNewKondisi('Baik');
            }}
            compact
          />
          <div className="grid grid-cols-2 gap-2">
            <AutoCodeField
              label="ID Alat"
              value={nextNewToolAuto.idItem}
              leadingIcon="database"
            />
            <AutoCodeField
              label="Kode Alat"
              value={nextNewToolAuto.kodeAlat}
              leadingIcon="qrcode"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
              Kategori Alat
            </label>
            <SearchableSelect
              value={newKategori}
              onChange={(val) => setNewKategori(val)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              {!toolCategories.some((c) => c.kategori === newKategori) && (
                <option value={newKategori}>{newKategori}</option>
              )}
              {toolCategories.map((c) => (
                <option key={c.id} value={c.kategori}>
                  {c.kategori} ({c.kode_prefix})
                </option>
              ))}
            </SearchableSelect>
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
              Nama Alat Kerja *
            </label>
            <input
              required
              type="text"
              value={newNama}
              onChange={(e) => setNewNama(e.target.value)}
              placeholder="Nama Alat Kerja"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <input
            type="text"
            value={newLokasi}
            onChange={(e) => setNewLokasi(e.target.value)}
            placeholder="Lokasi Simpan"
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min={1}
              value={newTotal}
              onChange={(e) => setNewTotal(e.target.value)}
              className="luxury-input px-3 py-2 rounded-xl text-xs tabular-nums"
            />
            <SearchableSelect
              value={newKondisi}
              onChange={(val) => setNewKondisi(val as 'Baik' | 'Perlu Perbaikan' | 'Rusak')}
              className="luxury-input px-3 py-2 rounded-xl text-xs"
            >
              <option value="Baik">Baik</option>
              <option value="Perlu Perbaikan">Perlu Perbaikan</option>
              <option value="Rusak">Rusak</option>
            </SearchableSelect>
          </div>
        </form>
      </DraggableModal>
    </div>
  );
};
