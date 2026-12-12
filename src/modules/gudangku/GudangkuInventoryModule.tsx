import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { canApproveGudang, isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { useSpareparts, type Sparepart } from '../../hooks/useCmmsQueries';
import { useGudangkuSettings, useSparepartCategories } from '../../hooks/useMasterDatabaseQueries';
import {
  useReserveStockMutation,
  useSparepartReservations,
  useSparepartTransactions,
  useStockOpnames,
  useSubmitStockOpname,
  type SparepartReservation,
  type SparepartTransaction,
  type StockOpname,
} from '../../hooks/useGudangkuQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { DateNavigator } from '../../components/ui/DateNavigator';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge, type MierukaStatusTone } from '../../components/ui/StatusBadge';
import {
  exportRowsToExcel,
  formatDateId,
  formatQty,
  formatRupiah,
  parseAccurateFile,
  reconcileWithMaster,
  type AccurateReconcileRow,
  type ReconcileStatus,
} from '../../lib/accurateParser';
import { formatStockWithConversions } from '../../lib/uomUtils';
import { MasterUomModule } from '../database/MasterUomModule';

interface Props {
  parentTab: WorkspaceTab;
  initialSection?: InventorySection;
}

type InventorySection = 'stock' | 'mutations' | 'opname' | 'accurate' | 'uom' | 'usage';

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function stockLevel(p: Sparepart): { label: string; tone: MierukaStatusTone; avail: number } {
  const fisik = Number(p.current_stock || 0);
  const rsv = Number(p.stok_reservasi || 0);
  const avail = fisik - rsv;
  if (p.lacak_stok === false) return { label: 'Non-Stok', tone: 'neutral', avail };
  if (fisik <= 0) return { label: 'Habis', tone: 'kritis', avail };
  if (p.min_stock > 0 && avail <= p.min_stock) return { label: 'Di Bawah Min', tone: 'waspada', avail };
  if (p.stok_maksimal && p.stok_maksimal > 0 && fisik > p.stok_maksimal) {
    return { label: 'Overstock', tone: 'info', avail };
  }
  return { label: 'Normal', tone: 'normal', avail };
}

function reconcileTone(st: ReconcileStatus): MierukaStatusTone {
  if (st === 'Cocok') return 'normal';
  if (st === 'Kurang di MTC' || st === 'Tidak di Master') return 'kritis';
  return 'waspada';
}

export const GudangkuInventoryModule: React.FC<Props> = ({ parentTab, initialSection = 'stock' }) => {
  const { currentUser, setTabDirty } = useTabStore();
  const [section, setSection] = useState<InventorySection>(initialSection);
  const invPerm = useModulePermission('gdk_stock', section);
  const canOperate = isOperationalRole(currentUser?.role) && (invPerm.create || invPerm.edit);
  const canApprove = canApproveGudang(currentUser?.role) && (invPerm.create || invPerm.edit);
  const [secCollapsed, setSecCollapsed] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Queries
  const { data: spareparts = [], isLoading: loadingParts } = useSpareparts();
  const { data: categories = [] } = useSparepartCategories();
  const { data: gdkSettings = [] } = useGudangkuSettings();
  const { data: transactions = [], isLoading: loadingTx } = useSparepartTransactions(500);
  const { data: reservations = [], isLoading: loadingRsv } = useSparepartReservations(300);
  const { data: opnames = [], isLoading: loadingOpnames } = useStockOpnames(100);

  // Mutations
  const reserveMut = useReserveStockMutation();
  const submitOpname = useSubmitStockOpname();

  // --- Section 1: Stok Gudang Filters ---
  const [stockSearch, setStockSearch] = useState('');
  const [stockCatFilter, setStockCatFilter] = useState('all');
  const [stockLevelFilter, setStockLevelFilter] = useState<'all' | 'habis' | 'low' | 'normal' | 'reserved'>('all');

  // --- Section 2: Cocokkan Accurate ---
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [accurateLoading, setAccurateLoading] = useState(false);
  const [accurateFileName, setAccurateFileName] = useState('');
  const [accurateWarnings, setAccurateWarnings] = useState<string[]>([]);
  const [reconcileRows, setReconcileRows] = useState<AccurateReconcileRow[]>([]);
  const [reconcileFilter, setReconcileFilter] = useState<'all' | 'diff' | ReconcileStatus>('diff');
  const [reconcileSearch, setReconcileSearch] = useState('');

  // --- Section 3: Mutasi & Reservasi ---
  const [mutSubView, setMutSubView] = useState<'tx' | 'rsv'>('tx');
  const [txTypeFilter, setTxTypeFilter] = useState('all');
  const [txSearch, setTxSearch] = useState('');
  const [isRsvFormOpen, setIsRsvFormOpen] = useState(false);
  const [rsvPartId, setRsvPartId] = useState('');
  const [rsvQty, setRsvQty] = useState(1);
  const [rsvUntuk, setRsvUntuk] = useState('');
  const [rsvNotes, setRsvNotes] = useState('');

  // --- Section 4: Stock Opname ---
  const [isOpnameFormOpen, setIsOpnameFormOpen] = useState(false);
  const [opAuditName, setOpAuditName] = useState('');
  const [opAuditDate, setOpAuditDate] = useState(todayIso());
  const [opAuditNotes, setOpAuditNotes] = useState('');
  const [opCatFilter, setOpCatFilter] = useState('all');
  const [opSearch, setOpSearch] = useState('');
  const [opFisikMap, setOpFisikMap] = useState<Record<string, string>>({});
  const [opCatatanMap, setOpCatatanMap] = useState<Record<string, string>>({});
  const [selectedOpname, setSelectedOpname] = useState<StockOpname | null>(null);

  // --- Section 5: Laporan Penggunaan & Profil Pengambil ---
  const [usageView, setUsageView] = useState<'pengambil' | 'mesin'>('pengambil');
  const [usageFrom, setUsageFrom] = useState('');
  const [usageTo, setUsageTo] = useState('');
  const [usageSearch, setUsageSearch] = useState('');
  const [selectedTaker, setSelectedTaker] = useState<string | null>(null);

  const showSkuCol = useMemo(() => {
    const row = gdkSettings.find((s) => s.key === 'GDK_TAMPIL_SKU');
    return String(row?.value ?? 'Ya').toLowerCase() !== 'tidak';
  }, [gdkSettings]);

  // 1. Filtered Stock
  const filteredStock = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return spareparts.filter((p) => {
      if ((p.status || 'Aktif') !== 'Aktif') return false;
      if (stockCatFilter !== 'all' && p.category !== stockCatFilter) return false;
      const lvl = stockLevel(p);
      if (stockLevelFilter === 'habis' && lvl.label !== 'Habis') return false;
      if (stockLevelFilter === 'low' && lvl.label !== 'Di Bawah Min') return false;
      if (stockLevelFilter === 'normal' && lvl.label !== 'Normal') return false;
      if (stockLevelFilter === 'reserved' && Number(p.stok_reservasi || 0) <= 0) return false;
      if (!q) return true;
      return (
        p.part_code.toLowerCase().includes(q) ||
        (p.id_item || '').toLowerCase().includes(q) ||
        p.part_name.toLowerCase().includes(q) ||
        (p.kode_sku_accurate || '').toLowerCase().includes(q) ||
        (p.rack_location || '').toLowerCase().includes(q)
      );
    });
  }, [spareparts, stockCatFilter, stockLevelFilter, stockSearch]);

  // 2. Accurate Upload & Reconcile
  const handleAccurateFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAccurateLoading(true);
    setFeedback(null);
    setAccurateWarnings([]);
    try {
      const parsed = await parseAccurateFile(file);
      const reconciled = reconcileWithMaster(parsed.rows, spareparts);
      setAccurateFileName(`${file.name} (${parsed.sourceType.toUpperCase()} • ${parsed.rows.length} baris terbaca)`);
      setAccurateWarnings(parsed.warnings);
      setReconcileRows(reconciled);
      setFeedback({
        type: 'ok',
        text: `Rekonsiliasi Accurate selesai: ${reconciled.length} item dibandingkan.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal membaca file Accurate.',
      });
    } finally {
      setAccurateLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const reconcileStats = useMemo(() => {
    const s = { cocok: 0, kurang: 0, lebih: 0, noMaster: 0, noAcc: 0 };
    reconcileRows.forEach((r) => {
      if (r.status === 'Cocok') s.cocok += 1;
      else if (r.status === 'Kurang di MTC') s.kurang += 1;
      else if (r.status === 'Lebih di MTC') s.lebih += 1;
      else if (r.status === 'Tidak di Master') s.noMaster += 1;
      else s.noAcc += 1;
    });
    return s;
  }, [reconcileRows]);

  const filteredReconcile = useMemo(() => {
    const q = reconcileSearch.trim().toLowerCase();
    return reconcileRows.filter((r) => {
      if (reconcileFilter === 'diff' && r.status === 'Cocok') return false;
      if (reconcileFilter !== 'all' && reconcileFilter !== 'diff' && r.status !== reconcileFilter) return false;
      if (!q) return true;
      return (
        r.partCode.toLowerCase().includes(q) ||
        r.skuAccurate.toLowerCase().includes(q) ||
        r.partName.toLowerCase().includes(q)
      );
    });
  }, [reconcileRows, reconcileFilter, reconcileSearch]);

  // 3. Mutations & Reservations
  const filteredTx = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (txTypeFilter !== 'all' && t.tx_type !== txTypeFilter) return false;
      if (!q) return true;
      return (
        (t.id_mutasi || '').toLowerCase().includes(q) ||
        t.doc_no.toLowerCase().includes(q) ||
        (t.master_spareparts?.part_code || '').toLowerCase().includes(q) ||
        (t.master_spareparts?.id_item || '').toLowerCase().includes(q) ||
        (t.master_spareparts?.kode_sku_accurate || '').toLowerCase().includes(q) ||
        (t.master_spareparts?.part_name || '').toLowerCase().includes(q) ||
        t.oleh_penerima.toLowerCase().includes(q) ||
        t.area_mesin.toLowerCase().includes(q)
      );
    });
  }, [transactions, txTypeFilter, txSearch]);

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!rsvPartId || rsvQty <= 0) {
      setFeedback({ type: 'err', text: 'Pilih sparepart dan isi qty reservasi > 0.' });
      return;
    }
    try {
      await reserveMut.mutateAsync({
        action: 'CREATE',
        sparepart_id: rsvPartId,
        qty: Number(rsvQty),
        untuk: rsvUntuk.trim(),
        keterangan: rsvNotes.trim(),
      });
      setIsRsvFormOpen(false);
      setRsvPartId('');
      setRsvQty(1);
      setRsvUntuk('');
      setRsvNotes('');
      setFeedback({ type: 'ok', text: 'Reservasi stok berhasil dibuat.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal membuat reservasi.' });
    }
  };

  const handleReservationAction = async (rsv: SparepartReservation, action: 'RELEASE' | 'COMPLETE') => {
    setFeedback(null);
    try {
      await reserveMut.mutateAsync({ action, reservation_id: rsv.id });
      setFeedback({
        type: 'ok',
        text:
          action === 'COMPLETE'
            ? `Reservasi ${rsv.reservation_code} direalisasikan & stok dipotong.`
            : `Reservasi ${rsv.reservation_code} dilepas kembali ke stok tersedia.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memproses reservasi.' });
    }
  };

  // 4. Stock Opname candidates
  const opnameCandidates = useMemo(() => {
    const q = opSearch.trim().toLowerCase();
    return spareparts.filter((p) => {
      if ((p.status || 'Aktif') !== 'Aktif' || p.lacak_stok === false) return false;
      if (opCatFilter !== 'all' && p.category !== opCatFilter) return false;
      if (!q) return true;
      return (
        p.part_code.toLowerCase().includes(q) ||
        p.part_name.toLowerCase().includes(q) ||
        (p.rack_location || '').toLowerCase().includes(q)
      );
    });
  }, [spareparts, opCatFilter, opSearch]);

  const openOpnameForm = () => {
    setOpAuditName(`Stock Opname Internal MTC ${formatDateId(todayIso())}`);
    setOpAuditDate(todayIso());
    setOpAuditNotes('');
    setOpCatFilter('all');
    setOpSearch('');
    setOpFisikMap({});
    setOpCatatanMap({});
    setIsOpnameFormOpen(true);
    setTabDirty(parentTab.id, true);
  };

  const filledOpnameItems = useMemo(() => {
    return Object.entries(opFisikMap)
      .filter(([, val]) => val.trim() !== '' && Number.isFinite(Number(val)) && Number(val) >= 0)
      .map(([sparepart_id, val]) => ({
        sparepart_id,
        qty_fisik: Number(val),
        catatan: opCatatanMap[sparepart_id] || '',
      }));
  }, [opFisikMap, opCatatanMap]);

  const handleFinalizeOpname = async () => {
    setFeedback(null);
    if (!opAuditName.trim() || filledOpnameItems.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Nama audit dan minimal 1 item hasil hitung fisik wajib diisi.',
      });
      return;
    }
    try {
      const res = await submitOpname.mutateAsync({
        nama_audit: opAuditName.trim(),
        tanggal_audit: opAuditDate,
        keterangan: opAuditNotes.trim(),
        items: filledOpnameItems,
      });
      setIsOpnameFormOpen(false);
      setTabDirty(parentTab.id, false);
      setFeedback({
        type: 'ok',
        text: `Stock Opname ${res.doc_no} selesai (${res.total_diperiksa} item: ${res.jumlah_sesuai} sesuai, ${res.jumlah_kurang} kurang, ${res.jumlah_lebih} lebih).`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal finalisasi Stock Opname.' });
    }
  };

  // 5. Usage & Taker Profile
  const outTransactions = useMemo(() => {
    return transactions.filter((t) => {
      if (Number(t.keluar || 0) <= 0) return false;
      if (usageFrom && t.tanggal_transaksi < usageFrom) return false;
      if (usageTo && t.tanggal_transaksi > usageTo) return false;
      return true;
    });
  }, [transactions, usageFrom, usageTo]);

  const takerProfiles = useMemo(() => {
    const q = usageSearch.trim().toLowerCase();
    const map = new Map<
      string,
      { nama: string; txCount: number; totalQty: number; estValue: number; skus: Set<string>; lastDate: string }
    >();
    outTransactions.forEach((t) => {
      const name = t.oleh_penerima.trim() || 'Tidak Tercatat';
      const qty = Number(t.keluar || 0);
      const price = Number(t.master_spareparts?.harga_valid || t.master_spareparts?.unit_price || 0);
      const prev = map.get(name);
      if (prev) {
        prev.txCount += 1;
        prev.totalQty += qty;
        prev.estValue += qty * price;
        prev.skus.add(t.sparepart_id);
        if (t.tanggal_transaksi > prev.lastDate) prev.lastDate = t.tanggal_transaksi;
      } else {
        map.set(name, {
          nama: name,
          txCount: 1,
          totalQty: qty,
          estValue: qty * price,
          skus: new Set([t.sparepart_id]),
          lastDate: t.tanggal_transaksi,
        });
      }
    });
    return Array.from(map.values())
      .map((x) => ({ ...x, skuCount: x.skus.size }))
      .filter((x) => (!q ? true : x.nama.toLowerCase().includes(q)))
      .sort((a, b) => b.estValue - a.estValue || b.totalQty - a.totalQty);
  }, [outTransactions, usageSearch]);

  const areaUsage = useMemo(() => {
    const q = usageSearch.trim().toLowerCase();
    const map = new Map<
      string,
      { area: string; txCount: number; totalQty: number; estValue: number; skus: Set<string> }
    >();
    outTransactions.forEach((t) => {
      const area = t.area_mesin.trim() || 'Umum / Tanpa Area';
      const qty = Number(t.keluar || 0);
      const price = Number(t.master_spareparts?.harga_valid || t.master_spareparts?.unit_price || 0);
      const prev = map.get(area);
      if (prev) {
        prev.txCount += 1;
        prev.totalQty += qty;
        prev.estValue += qty * price;
        prev.skus.add(t.sparepart_id);
      } else {
        map.set(area, { area, txCount: 1, totalQty: qty, estValue: qty * price, skus: new Set([t.sparepart_id]) });
      }
    });
    return Array.from(map.values())
      .map((x) => ({ ...x, skuCount: x.skus.size }))
      .filter((x) => (!q ? true : x.area.toLowerCase().includes(q)))
      .sort((a, b) => b.estValue - a.estValue || b.totalQty - a.totalQty);
  }, [outTransactions, usageSearch]);

  const selectedTakerTx = useMemo(() => {
    if (!selectedTaker) return [];
    return outTransactions.filter((t) => (t.oleh_penerima.trim() || 'Tidak Tercatat') === selectedTaker);
  }, [outTransactions, selectedTaker]);

  const activeRsvCount = reservations.filter((r) => r.status === 'Aktif').length;

  const secItems: SecBarItem[] = invPerm.filterSecItems([
    {
      id: 'stock',
      label: 'Stok & Rekapitulasi',
      description: 'Fisik, reservasi & tersedia',
      icon: 'package',
      metaText: `${filteredStock.length} SKU`,
      badgeTooltip: `Total ${filteredStock.length} SKU aktif pada filter stok saat ini`,
    },
    {
      id: 'mutations',
      label: 'Mutasi & Reservasi',
      description: 'MOV- & RSV- atomik',
      icon: 'refresh',
      metaText: activeRsvCount > 0 ? `${activeRsvCount} RSV` : undefined,
      badgeTooltip: `${activeRsvCount} reservasi stok aktif`,
    },
    {
      id: 'opname',
      label: 'Stock Opname',
      description: 'Audit fisik internal MTC',
      icon: 'clipboard-list-check',
      metaText: `${opnames.length} audit`,
      badgeTooltip: `${opnames.length} sesi Stock Opname tercatat`,
    },
    {
      id: 'accurate',
      label: 'Cocokkan Accurate',
      description: 'Upload .xlsx / .pdf',
      icon: 'file-excel',
      badge: reconcileRows.length > 0 ? reconcileStats.kurang + reconcileStats.lebih : undefined,
      badgeTone: reconcileStats.kurang > 0 ? 'kritis' : 'waspada',
      badgeTooltip:
        reconcileRows.length > 0
          ? `${reconcileStats.kurang} item kurang dan ${reconcileStats.lebih} item lebih terhadap Accurate`
          : undefined,
    },
    {
      id: 'uom',
      label: 'Kategori & Satuan (UOM)',
      description: 'Kategori item, aset & satuan',
      icon: 'layers',
    },
    {
      id: 'usage',
      label: 'Penggunaan & Pengambil',
      description: 'Histori konsumsi per mesin & orang',
      icon: 'users',
    },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === section)) {
      setSection(secItems[0].id as InventorySection);
    }
  }, [secItems, section]);

  // Column definitions
  const stockColumns: VirtualColumn<Sparepart>[] = [
    {
      key: 'part_code',
      header: 'Kode Item',
      width: '132px',
      sortValue: (p) => p.part_code,
      filterValue: (p) => `${p.part_code} ${p.id_item || ''}`,
      render: (p) => (
        <div>
          <p className="font-mono text-[#F3DC99] font-medium">{p.part_code}</p>
          {p.id_item && <p className="text-[10px] text-[#71717A] font-mono">{p.id_item}</p>}
        </div>
      ),
    },
    ...(showSkuCol
      ? [
          {
            key: 'kode_sku',
            header: 'Kode SKU',
            width: '128px',
            sortValue: (p: Sparepart) => p.kode_sku_accurate || '',
            filterValue: (p: Sparepart) => p.kode_sku_accurate || '',
            render: (p: Sparepart) => (
              <span className="font-mono text-xs text-[#E4E4E7] tabular-nums">
                {p.kode_sku_accurate || '-'}
              </span>
            ),
          } as VirtualColumn<Sparepart>,
        ]
      : []),
    {
      key: 'name',
      header: 'Nama Sparepart',
      sortValue: (p) => p.part_name,
      filterValue: (p) => `${p.part_name} ${p.category || ''} ${p.jenis || ''} ${p.rack_location || ''}`,
      render: (p) => (
        <div>
          <p className="text-[#F8FAFC] font-medium">{p.part_name}</p>
          <p className="text-[11px] text-[#71717A]">
            {p.category} • {p.jenis || 'Sparepart'} • Rak {p.rack_location || '-'}
          </p>
        </div>
      ),
    },
    {
      key: 'fisik',
      header: 'Fisik',
      width: '135px',
      align: 'right',
      sortValue: (p) => Number(p.current_stock || 0),
      render: (p) => {
        const disp = formatStockWithConversions(p);
        return (
          <div className="flex flex-col items-end tabular-nums" title={disp.tooltip}>
            <span className="font-medium text-[#F8FAFC]">{disp.primary}</span>
            {disp.secondaryText && (
              <span className="text-[10px] text-[#E8C670]">({disp.secondaryText})</span>
            )}
          </div>
        );
      },
    },
    {
      key: 'rsv',
      header: 'Reservasi',
      width: '90px',
      align: 'right',
      sortValue: (p) => Number(p.stok_reservasi || 0),
      render: (p) => (
        <span className={`tabular-nums ${Number(p.stok_reservasi || 0) > 0 ? 'text-[#FCD34D] font-medium' : 'text-[#71717A]'}`}>
          {formatQty(p.stok_reservasi || 0)}
        </span>
      ),
    },
    {
      key: 'avail',
      header: 'Tersedia',
      width: '145px',
      align: 'right',
      sortValue: (p) => stockLevel(p).avail,
      render: (p) => {
        const lvl = stockLevel(p);
        const disp = formatStockWithConversions(p, lvl.avail);
        return (
          <div className="flex flex-col items-end tabular-nums" title={disp.tooltip}>
            <span className="font-semibold text-[#F8FAFC]">{disp.primary}</span>
            {disp.secondaryText && (
              <span className="text-[10px] text-[#A1A1AA]">({disp.secondaryText})</span>
            )}
          </div>
        );
      },
    },
    {
      key: 'nilai',
      header: 'Nilai Persediaan',
      width: '135px',
      align: 'right',
      sortValue: (p) =>
        Math.max(0, Number(p.current_stock || 0)) *
        Number(p.harga_valid || p.unit_price || p.harga_po_terakhir || 0),
      render: (p) => {
        const price = Number(p.harga_valid || p.unit_price || p.harga_po_terakhir || 0);
        return <span className="text-[#E4E4E7]">{formatRupiah(Math.max(0, Number(p.current_stock || 0)) * price)}</span>;
      },
    },
    {
      key: 'st',
      header: 'Status',
      width: '120px',
      align: 'center',
      sortValue: (p) => stockLevel(p).label,
      filterValue: (p) => stockLevel(p).label,
      render: (p) => {
        const lvl = stockLevel(p);
        return <StatusBadge tone={lvl.tone} label={lvl.label} />;
      },
    },
  ];

  const txColumns: VirtualColumn<SparepartTransaction>[] = [
    {
      key: 'id',
      header: 'ID Mutasi / Tgl',
      width: '145px',
      render: (t) => (
        <div>
          <p className="font-mono text-[#F3DC99] font-medium">{t.id_mutasi || '-'}</p>
          <p className="text-[10px] text-[#71717A]">{formatDateId(t.tanggal_transaksi)}</p>
        </div>
      ),
    },
    {
      key: 'part',
      header: 'Barang & Dokumen',
      render: (t) => (
        <div>
          <p className="text-[#F8FAFC] font-medium">{t.master_spareparts?.part_name || '-'}</p>
          <p className="text-[11px] text-[#71717A]">
            Dok: {t.doc_no || '-'} • {t.area_mesin || '-'}
          </p>
        </div>
      ),
    },
    {
      key: 'part_code',
      header: 'Kode Item',
      width: '125px',
      sortValue: (t) => t.master_spareparts?.part_code || '',
      filterValue: (t) => `${t.master_spareparts?.part_code || ''} ${t.master_spareparts?.id_item || ''}`,
      render: (t) => (
        <div>
          <p className="font-mono text-xs text-[#F3DC99]">{t.master_spareparts?.part_code || '-'}</p>
          {t.master_spareparts?.id_item && (
            <p className="text-[10px] font-mono text-[#71717A]">{t.master_spareparts.id_item}</p>
          )}
        </div>
      ),
    },
    ...(showSkuCol
      ? [
          {
            key: 'kode_sku',
            header: 'Kode SKU',
            width: '125px',
            sortValue: (t: SparepartTransaction) => t.master_spareparts?.kode_sku_accurate || '',
            filterValue: (t: SparepartTransaction) => t.master_spareparts?.kode_sku_accurate || '',
            render: (t: SparepartTransaction) => (
              <span className="font-mono text-xs text-[#E4E4E7] tabular-nums">
                {t.master_spareparts?.kode_sku_accurate || '-'}
              </span>
            ),
          } as VirtualColumn<SparepartTransaction>,
        ]
      : []),
    {
      key: 'type',
      header: 'Tipe',
      width: '105px',
      align: 'center',
      render: (t) => (
        <StatusBadge
          tone={Number(t.masuk || 0) > 0 ? 'normal' : Number(t.keluar || 0) > 0 ? 'waspada' : 'info'}
          label={t.tx_type}
        />
      ),
    },
    {
      key: 'in',
      header: 'Masuk',
      width: '105px',
      align: 'right',
      render: (t) => (
        <div className="flex flex-col items-end tabular-nums">
          <span className={Number(t.masuk || 0) > 0 ? 'text-[#6EE7B7] font-semibold' : 'text-[#71717A]'}>
            {Number(t.masuk || 0) > 0 ? `+${formatQty(t.masuk)} ${t.master_spareparts?.unit || ''}` : '-'}
          </span>
          {Number(t.masuk || 0) > 0 && Number(t.conversion_factor || 1) !== 1 && t.input_unit && (
            <span className="text-[10px] text-[#A1A1AA]">
              ({formatQty(t.input_qty || 0)} {t.input_unit})
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'out',
      header: 'Keluar',
      width: '105px',
      align: 'right',
      render: (t) => (
        <div className="flex flex-col items-end tabular-nums">
          <span className={Number(t.keluar || 0) > 0 ? 'text-[#FCA5A5] font-semibold' : 'text-[#71717A]'}>
            {Number(t.keluar || 0) > 0 ? `-${formatQty(t.keluar)} ${t.master_spareparts?.unit || ''}` : '-'}
          </span>
          {Number(t.keluar || 0) > 0 && Number(t.conversion_factor || 1) !== 1 && t.input_unit && (
            <span className="text-[10px] text-[#A1A1AA]">
              ({formatQty(t.input_qty || 0)} {t.input_unit})
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'by',
      header: 'Oleh / DIT-RIT',
      width: '150px',
      render: (t) => (
        <div>
          <p className="text-[#E4E4E7] truncate">{t.oleh_penerima || '-'}</p>
          {(t.nomor_dit || t.nomor_rit) && (
            <p className="text-[10px] font-mono text-[#A1A1AA]">
              {t.nomor_dit ? `DIT:${t.nomor_dit}` : ''} {t.nomor_rit ? `RIT:${t.nomor_rit}` : ''}
            </p>
          )}
        </div>
      ),
    },
  ];

  const handleExportStock = () => {
    exportRowsToExcel(
      filteredStock.map((p) => {
        const lvl = stockLevel(p);
        const disp = formatStockWithConversions(p);
        const price = Number(p.harga_valid || p.unit_price || p.harga_po_terakhir || 0);
        return {
          'ID Item': p.id_item || '',
          'Kode Item': p.part_code,
          'Kode SKU': p.kode_sku_accurate || '',
          'Nama Sparepart': p.part_name,
          Kategori: p.category,
          Jenis: p.jenis || 'Sparepart',
          Rak: p.rack_location || '',
          'Satuan Dasar': p.unit,
          'Stok Fisik': p.current_stock,
          'Konversi Satuan': disp.secondaryText || '-',
          Reservasi: p.stok_reservasi || 0,
          'Stok Tersedia': lvl.avail,
          'Min Stok': p.min_stock,
          'Harga Valid (Rp)': price,
          'Nilai Persediaan (Rp)': Math.max(0, Number(p.current_stock || 0)) * price,
          Status: lvl.label,
        };
      }),
      'Rekap_Stok_Gudang',
      `Rekapitulasi_Stok_Gudangku_${todayIso()}.xlsx`
    );
  };

  const handleExportAccurate = () => {
    exportRowsToExcel(
      filteredReconcile.map((r) => ({
        'Kode Item': r.partCode,
        'Kode SKU': r.skuAccurate,
        'Nama Barang': r.partName,
        Rak: r.rackLocation,
        Satuan: r.unit,
        'Qty Sistem MTC': r.qtySistem,
        'Qty Accurate': r.qtyAccurate,
        'Selisih (MTC - Accurate)': r.selisih,
        'Est. Nilai Selisih (Rp)': r.nilaiSelisih,
        Status: r.status,
      })),
      'Rekonsiliasi_Accurate',
      `Cocokkan_Accurate_${todayIso()}.xlsx`
    );
  };

  const handleExportTx = () => {
    exportRowsToExcel(
      filteredTx.map((t) => ({
        'ID Mutasi': t.id_mutasi || '',
        Tanggal: formatDateId(t.tanggal_transaksi),
        'Kode Item': t.master_spareparts?.part_code || '',
        'Kode SKU': t.master_spareparts?.kode_sku_accurate || '',
        'Nama Barang': t.master_spareparts?.part_name || '',
        Tipe: t.tx_type,
        Masuk: t.masuk,
        Keluar: t.keluar,
        Satuan: t.master_spareparts?.unit || '',
        'No. Dokumen': t.doc_no,
        'Ref ID': t.ref_id,
        'Area / Mesin': t.area_mesin,
        'Oleh / Penerima': t.oleh_penerima,
        'Nomor DIT': t.nomor_dit,
        'Nomor RIT': t.nomor_rit,
        Keterangan: t.notes,
      })),
      'Pergerakan_Stok',
      `Pergerakan_Stok_Gudangku_${todayIso()}.xlsx`
    );
  };

  return (
    <div className="w-full p-4 lg:p-5 flex flex-col lg:flex-row gap-4 items-start">
      <SecondarySidebar
        title="Inventory & Stok"
        subtitle="Stok, Accurate, Mutasi & SO"
        items={secItems}
        activeItemId={section}
        onSelect={(id) => setSection(id as InventorySection)}
        collapsed={secCollapsed}
        onToggleCollapse={() => setSecCollapsed((c) => !c)}
      />

      <div className="flex-1 min-w-0 w-full space-y-4 @container">
        <header className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="text-base font-semibold text-[#F8FAFC]">
              {section === 'stock'
                ? 'Stok Gudang & Rekapitulasi Persediaan'
                : section === 'accurate'
                ? 'Cocokkan Stok Accurate (.xlsx / .pdf)'
                : section === 'mutations'
                ? 'Pergerakan Stok & Manajemen Reservasi'
                : section === 'opname'
                ? 'Stock Opname Internal MTC'
                : section === 'uom'
                ? 'Master Kategori & Satuan (UOM)'
                : 'Laporan Penggunaan Barang & Profil Pengambil'}
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              {section === 'stock'
                ? 'Pemantauan stok fisik, reservasi aktif, stok tersedia, dan valuasi persediaan real-time.'
                : section === 'accurate'
                ? 'Rekonsiliasi otomatis kuantitas stok sistem MTC melawan laporan ekspor Excel atau PDF dari Accurate.'
                : section === 'mutations'
                ? 'Jejak mutasi MOV- masuk/keluar/opname dan penguncian stok reservasi RSV- atomik.'
                : section === 'opname'
                ? 'Audit fisik internal (SOH- / OPN-) yang otomatis menghitung selisih dan mencatat penyesuaian stok.'
                : section === 'uom'
                ? 'Kelola daftar kategori sparepart, kategori pekerjaan/aset, serta satuan dasar & konversi UOM.'
                : 'Analisis pemakaian sparepart berdasarkan teknisi pengambil dan mesin/area fasilitas.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {section === 'stock' && (
              <TactileButton variant="secondary" icon="file-excel" onClick={handleExportStock} className="px-3 py-2 text-xs">
                Ekspor Rekap
              </TactileButton>
            )}
            {section === 'accurate' && reconcileRows.length > 0 && (
              <TactileButton variant="secondary" icon="file-excel" onClick={handleExportAccurate} className="px-3 py-2 text-xs">
                Ekspor Selisih
              </TactileButton>
            )}
            {section === 'mutations' && mutSubView === 'tx' && (
              <TactileButton variant="secondary" icon="file-excel" onClick={handleExportTx} className="px-3 py-2 text-xs">
                Ekspor Mutasi
              </TactileButton>
            )}
            {section === 'mutations' && mutSubView === 'rsv' && canOperate && (
              <TactileButton
                variant="gold"
                icon="plus"
                onClick={() => setIsRsvFormOpen(true)}
                className="px-3.5 py-2 text-xs"
              >
                Buat Reservasi
              </TactileButton>
            )}
            {section === 'opname' && canApprove && (
              <TactileButton
                variant="gold"
                icon="plus"
                onClick={openOpnameForm}
                className="px-3.5 py-2 text-xs"
              >
                Mulai Stock Opname
              </TactileButton>
            )}
          </div>
        </header>

        {feedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-2 border ${
              feedback.type === 'ok' ? 'mieruka-pill-normal' : 'mieruka-pill-kritis'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer opacity-80 hover:opacity-100">
              <FlaticonIcon name="cross-small" size="sm" />
            </button>
          </div>
        )}

        {/* SECTION 1: STOK GUDANG */}
        {section === 'stock' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'all', label: 'Semua' },
                  { id: 'habis', label: 'Habis' },
                  { id: 'low', label: 'Di Bawah Min' },
                  { id: 'reserved', label: 'Ada Reservasi' },
                  { id: 'normal', label: 'Normal' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStockLevelFilter(opt.id as typeof stockLevelFilter)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                      stockLevelFilter === opt.id
                        ? 'bg-[#141821] text-[#F3DC99] border-[#D4AF37]/35'
                        : 'bg-[#0E1117] text-[#A1A1AA] border-white/[0.08] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                <select
                  value={stockCatFilter}
                  onChange={(e) => setStockCatFilter(e.target.value)}
                  className="luxury-input rounded-xl px-3 py-1.5 text-xs"
                >
                  <option value="all">Semua Kategori</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.kategori}>
                      {c.kategori}
                    </option>
                  ))}
                </select>
              </div>
              <div className="relative">
                <FlaticonIcon
                  name="search"
                  size="sm"
                  className="text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  placeholder="Cari kode / SKU / nama / rak"
                  className="luxury-input rounded-xl pl-9 pr-3 py-2 text-xs w-60"
                />
              </div>
            </div>

            <VirtualTable
              data={filteredStock}
              columns={stockColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingParts}
              maxHeightClass="max-h-[540px]"
              emptyTitle="Tidak ada item stok cocok dengan filter"
              emptyDescription="Ubah kata kunci pencarian atau filter status stok."
              emptyIcon="package"
            />
          </div>
        )}

        {/* SECTION 2: COCOKKAN ACCURATE (.xlsx / .pdf) */}
        {section === 'accurate' && (
          <div className="space-y-4">
            <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/30 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#F3DC99]">
                  Unggah Laporan Stok Accurate (.xlsx, .xls, .csv, atau .pdf)
                </p>
                <p className="text-[11px] text-[#A1A1AA]">
                  Sistem mencocokkan otomatis berdasarkan Kode SKU Accurate, Kode Barang, atau ID Item di Master Sparepart.
                </p>
                {accurateFileName && (
                  <p className="text-[11px] font-mono text-[#6EE7B7]">File aktif: {accurateFileName}</p>
                )}
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv,.pdf"
                  onChange={handleAccurateFileChange}
                  className="hidden"
                />
                <TactileButton
                  variant="gold"
                  icon="file-excel"
                  disabled={accurateLoading}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs"
                >
                  {accurateLoading ? 'Memindai File' : 'Pilih File Accurate'}
                </TactileButton>
              </div>
            </div>

            {accurateWarnings.length > 0 && (
              <div className="rounded-xl p-3 text-xs mieruka-pill-waspada space-y-1">
                {accurateWarnings.map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
              </div>
            )}

            {reconcileRows.length > 0 && (
              <>
                <div className="grid grid-cols-2 @2xl:grid-cols-5 gap-2.5 text-xs tabular-nums">
                  <div className="bg-[#0E1117] rounded-xl border border-emerald-500/25 p-3">
                    <span className="text-[#A1A1AA] block">Cocok</span>
                    <span className="text-lg font-semibold text-[#6EE7B7]">{reconcileStats.cocok}</span>
                  </div>
                  <div className="bg-[#0E1117] rounded-xl border border-red-500/25 p-3">
                    <span className="text-[#A1A1AA] block">Kurang di MTC</span>
                    <span className="text-lg font-semibold text-[#FCA5A5]">{reconcileStats.kurang}</span>
                  </div>
                  <div className="bg-[#0E1117] rounded-xl border border-amber-500/25 p-3">
                    <span className="text-[#A1A1AA] block">Lebih di MTC</span>
                    <span className="text-lg font-semibold text-[#FCD34D]">{reconcileStats.lebih}</span>
                  </div>
                  <div className="bg-[#0E1117] rounded-xl border border-red-500/25 p-3">
                    <span className="text-[#A1A1AA] block">Tidak di Master</span>
                    <span className="text-lg font-semibold text-[#FCA5A5]">{reconcileStats.noMaster}</span>
                  </div>
                  <div className="bg-[#0E1117] rounded-xl border border-amber-500/25 p-3">
                    <span className="text-[#A1A1AA] block">Tidak di Accurate</span>
                    <span className="text-lg font-semibold text-[#FCD34D]">{reconcileStats.noAcc}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'diff', label: 'Hanya Selisih' },
                        { id: 'all', label: 'Semua' },
                        { id: 'Kurang di MTC', label: 'Kurang di MTC' },
                        { id: 'Lebih di MTC', label: 'Lebih di MTC' },
                        { id: 'Tidak di Master', label: 'Tidak di Master' },
                        { id: 'Tidak di Accurate', label: 'Tidak di Accurate' },
                        { id: 'Cocok', label: 'Cocok' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setReconcileFilter(opt.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                          reconcileFilter === opt.id
                            ? 'bg-[#141821] text-[#F3DC99] border-[#D4AF37]/35'
                            : 'bg-[#0E1117] text-[#A1A1AA] border-white/[0.08] hover:text-[#F8FAFC]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={reconcileSearch}
                    onChange={(e) => setReconcileSearch(e.target.value)}
                    placeholder="Cari SKU / nama barang"
                    className="luxury-input rounded-xl px-3 py-2 text-xs w-56"
                  />
                </div>

                <VirtualTable
                  data={filteredReconcile}
                  getRowKey={(r) => r.key}
                  maxHeightClass="max-h-[480px]"
                  emptyTitle="Tidak ada selisih ditemukan"
                  emptyDescription="Stok sistem MTC cocok dengan file Accurate sesuai filter aktif."
                  emptyIcon="check-circle"
                  columns={[
                    {
                      key: 'partCode',
                      header: 'Kode Item',
                      width: '130px',
                      sortValue: (r) => r.partCode,
                      filterValue: (r) => r.partCode,
                      render: (r) => <span className="font-mono text-[#F3DC99]">{r.partCode || '-'}</span>,
                    },
                    {
                      key: 'skuAccurate',
                      header: 'Kode SKU',
                      width: '130px',
                      sortValue: (r) => r.skuAccurate,
                      filterValue: (r) => r.skuAccurate,
                      render: (r) => (
                        <span className="font-mono text-xs text-[#E4E4E7] tabular-nums">
                          {r.skuAccurate || '-'}
                        </span>
                      ),
                    },
                    {
                      key: 'name',
                      header: 'Nama Barang',
                      render: (r) => (
                        <div>
                          <p className="text-[#F8FAFC] font-medium">{r.partName}</p>
                          <p className="text-[11px] text-[#71717A]">Rak {r.rackLocation}</p>
                        </div>
                      ),
                    },
                    {
                      key: 'sys',
                      header: 'Sistem MTC',
                      width: '105px',
                      align: 'right',
                      render: (r) => <span>{formatQty(r.qtySistem)} {r.unit}</span>,
                    },
                    {
                      key: 'acc',
                      header: 'Accurate',
                      width: '105px',
                      align: 'right',
                      render: (r) => <span>{formatQty(r.qtyAccurate)} {r.unit}</span>,
                    },
                    {
                      key: 'diff',
                      header: 'Selisih',
                      width: '115px',
                      align: 'right',
                      render: (r) => (
                        <span
                          className={`font-semibold ${
                            r.selisih === 0
                              ? 'text-[#6EE7B7]'
                              : r.selisih < 0
                              ? 'text-[#FCA5A5]'
                              : 'text-[#FCD34D]'
                          }`}
                        >
                          {r.selisih > 0 ? `+${formatQty(r.selisih)}` : formatQty(r.selisih)}
                        </span>
                      ),
                    },
                    {
                      key: 'st',
                      header: 'Status',
                      width: '140px',
                      align: 'center',
                      render: (r) => <StatusBadge tone={reconcileTone(r.status)} label={r.status} />,
                    },
                  ]}
                />
              </>
            )}
          </div>
        )}

        {/* SECTION 3: MUTASI & RESERVASI */}
        {section === 'mutations' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 bg-[#0E1117] p-1 rounded-xl border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setMutSubView('tx')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    mutSubView === 'tx'
                      ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                      : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  Pergerakan Stok ({filteredTx.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMutSubView('rsv')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    mutSubView === 'rsv'
                      ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                      : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  Reservasi Stok ({reservations.length})
                </button>
              </div>

              {mutSubView === 'tx' && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={txTypeFilter}
                    onChange={(e) => setTxTypeFilter(e.target.value)}
                    className="luxury-input rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="all">Semua Tipe</option>
                    {['MASUK_RO', 'KELUAR', 'OUT', 'OPN', 'ADJ', 'IN'].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={txSearch}
                    onChange={(e) => setTxSearch(e.target.value)}
                    placeholder="Cari MOV / Dok / Barang / Penerima"
                    className="luxury-input rounded-xl px-3 py-2 text-xs w-60"
                  />
                </div>
              )}
            </div>

            {mutSubView === 'tx' ? (
              <VirtualTable
                data={filteredTx}
                columns={txColumns}
                getRowKey={(r) => r.id}
                isLoading={loadingTx}
                maxHeightClass="max-h-[520px]"
                emptyTitle="Belum ada pergerakan stok"
                emptyDescription="Mutasi masuk RO, pengeluaran WO/Permintaan, dan Stock Opname tercatat otomatis di sini."
                emptyIcon="refresh"
              />
            ) : (
              <VirtualTable
                data={reservations}
                getRowKey={(r) => r.id}
                isLoading={loadingRsv}
                maxHeightClass="max-h-[520px]"
                emptyTitle="Belum ada reservasi stok"
                emptyDescription="Gunakan tombol Buat Reservasi untuk mengunci stok bagi pekerjaan terjadwal."
                emptyIcon="lock"
                columns={[
                  {
                    key: 'code',
                    header: 'ID Reservasi',
                    width: '130px',
                    render: (r) => (
                      <div>
                        <p className="font-mono text-[#F3DC99] font-medium">{r.reservation_code}</p>
                        <p className="text-[10px] text-[#71717A]">{formatDateId(r.tanggal)}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'part',
                    header: 'Barang & Keperluan',
                    render: (r) => (
                      <div>
                        <p className="text-[#F8FAFC] font-medium">{r.master_spareparts?.part_name || '-'}</p>
                        <p className="text-[11px] text-[#71717A]">
                          {r.master_spareparts?.part_code} • Untuk: {r.untuk || '-'} • Oleh: {r.oleh_nama}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'qty',
                    header: 'Qty',
                    width: '95px',
                    align: 'right',
                    render: (r) => (
                      <span className="font-semibold text-[#FCD34D]">
                        {formatQty(r.qty)} {r.master_spareparts?.unit || ''}
                      </span>
                    ),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    width: '110px',
                    align: 'center',
                    render: (r) => (
                      <StatusBadge
                        tone={r.status === 'Selesai' ? 'normal' : r.status === 'Aktif' ? 'waspada' : 'neutral'}
                        label={r.status}
                      />
                    ),
                  },
                  {
                    key: 'act',
                    header: 'Aksi',
                    width: '170px',
                    align: 'right',
                    render: (r) =>
                      r.status === 'Aktif' && canApprove ? (
                        <div className="flex items-center justify-end gap-1.5">
                          <TactileButton
                            variant="emerald"
                            disabled={reserveMut.isPending}
                            onClick={() => handleReservationAction(r, 'COMPLETE')}
                            className="px-2.5 py-1 text-[11px]"
                          >
                            Realisasi
                          </TactileButton>
                          <TactileButton
                            variant="danger"
                            disabled={reserveMut.isPending}
                            onClick={() => handleReservationAction(r, 'RELEASE')}
                            className="px-2.5 py-1 text-[11px]"
                          >
                            Lepas
                          </TactileButton>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#71717A]">-</span>
                      ),
                  },
                ]}
              />
            )}
          </div>
        )}

        {/* SECTION 4: STOCK OPNAME */}
        {section === 'opname' && (
          <VirtualTable
            data={opnames}
            getRowKey={(r) => r.id}
            isLoading={loadingOpnames}
            onRowClick={(r) => setSelectedOpname(r)}
            maxHeightClass="max-h-[520px]"
            emptyTitle="Belum ada riwayat Stock Opname"
            emptyDescription="Klik Mulai Stock Opname untuk melakukan audit fisik internal gudang MTC."
            emptyIcon="clipboard-list-check"
            columns={[
              {
                key: 'doc',
                header: 'No. Dokumen / ID SO',
                width: '165px',
                render: (r) => (
                  <div>
                    <p className="font-mono text-[#F3DC99] font-medium">{r.doc_no}</p>
                    <p className="text-[10px] font-mono text-[#71717A]">{r.so_code}</p>
                  </div>
                ),
              },
              {
                key: 'audit',
                header: 'Sesi Audit & Auditor',
                render: (r) => (
                  <div>
                    <p className="text-[#F8FAFC] font-medium">{r.nama_audit}</p>
                    <p className="text-[11px] text-[#71717A]">
                      {formatDateId(r.tanggal_audit)} • Auditor: {r.auditor_name}
                    </p>
                  </div>
                ),
              },
              {
                key: 'counts',
                header: 'Hasil Pemeriksaan',
                width: '210px',
                render: (r) => (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-[#6EE7B7]">Sesuai: {r.jumlah_sesuai}</span>
                    <span className="text-[#FCA5A5]">Kurang: {r.jumlah_kurang}</span>
                    <span className="text-[#FCD34D]">Lebih: {r.jumlah_lebih}</span>
                  </div>
                ),
              },
              {
                key: 'val',
                header: 'Nilai Selisih',
                width: '140px',
                align: 'right',
                render: (r) => (
                  <span className={r.total_nilai_selisih < 0 ? 'text-[#FCA5A5] font-semibold' : 'text-[#F8FAFC]'}>
                    {formatRupiah(r.total_nilai_selisih)}
                  </span>
                ),
              },
            ]}
          />
        )}

        {/* SECTION 5: KATEGORI & SATUAN (UOM) */}
        {section === 'uom' && (
          <MasterUomModule parentTab={parentTab} embedded />
        )}

        {/* SECTION 6: LAPORAN PENGGUNAAN & PROFIL PENGAMBIL */}
        {section === 'usage' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 bg-[#0E1117] p-1 rounded-xl border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setUsageView('pengambil')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    usageView === 'pengambil'
                      ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                      : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  Profil Pengambil ({takerProfiles.length})
                </button>
                <button
                  type="button"
                  onClick={() => setUsageView('mesin')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    usageView === 'mesin'
                      ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                      : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  Konsumsi Per Mesin / Area ({areaUsage.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <DateNavigator
                  value={usageFrom}
                  onChange={setUsageFrom}
                  allowEmpty
                  ariaLabel="Tanggal mulai penggunaan"
                />
                <span className="text-xs text-[#71717A]">s/d</span>
                <DateNavigator
                  value={usageTo}
                  onChange={setUsageTo}
                  allowEmpty
                  ariaLabel="Tanggal akhir penggunaan"
                />
                <input
                  type="text"
                  value={usageSearch}
                  onChange={(e) => setUsageSearch(e.target.value)}
                  placeholder="Cari nama / mesin"
                  className="luxury-input rounded-xl px-3 py-1.5 text-xs w-48"
                />
              </div>
            </div>

            {usageView === 'pengambil' ? (
              <VirtualTable
                data={takerProfiles}
                getRowKey={(r) => r.nama}
                isLoading={loadingTx}
                onRowClick={(r) => setSelectedTaker(r.nama)}
                maxHeightClass="max-h-[500px]"
                emptyTitle="Belum ada data pengambil barang"
                emptyDescription="Pengeluaran dari WO, Activity, maupun Permintaan Barang akan dirangkum di sini."
                emptyIcon="users"
                columns={[
                  {
                    key: 'nama',
                    header: 'Nama Pengambil / Teknisi',
                    render: (r) => <span className="font-medium text-[#F8FAFC]">{r.nama}</span>,
                  },
                  {
                    key: 'tx',
                    header: 'Frekuensi Ambil',
                    width: '125px',
                    align: 'right',
                    render: (r) => <span>{r.txCount} transaksi</span>,
                  },
                  {
                    key: 'sku',
                    header: 'Jenis SKU',
                    width: '100px',
                    align: 'right',
                    render: (r) => <span>{r.skuCount} item</span>,
                  },
                  {
                    key: 'qty',
                    header: 'Total Qty',
                    width: '110px',
                    align: 'right',
                    render: (r) => <span className="font-semibold text-[#F3DC99]">{formatQty(r.totalQty)}</span>,
                  },
                  {
                    key: 'val',
                    header: 'Est. Nilai Konsumsi',
                    width: '150px',
                    align: 'right',
                    render: (r) => <span className="font-semibold text-[#F8FAFC]">{formatRupiah(r.estValue)}</span>,
                  },
                  {
                    key: 'last',
                    header: 'Terakhir Ambil',
                    width: '120px',
                    align: 'center',
                    render: (r) => <span className="text-[#A1A1AA]">{formatDateId(r.lastDate)}</span>,
                  },
                ]}
              />
            ) : (
              <VirtualTable
                data={areaUsage}
                getRowKey={(r) => r.area}
                isLoading={loadingTx}
                maxHeightClass="max-h-[500px]"
                emptyTitle="Belum ada data konsumsi area/mesin"
                emptyDescription="Data mutasi keluar akan dikelompokkan per mesin/area secara otomatis."
                emptyIcon="microchip"
                columns={[
                  {
                    key: 'area',
                    header: 'Mesin / Area',
                    render: (r) => <span className="font-medium text-[#F8FAFC]">{r.area}</span>,
                  },
                  {
                    key: 'tx',
                    header: 'Transaksi',
                    width: '110px',
                    align: 'right',
                    render: (r) => <span>{r.txCount}</span>,
                  },
                  {
                    key: 'sku',
                    header: 'SKU Dipakai',
                    width: '110px',
                    align: 'right',
                    render: (r) => <span>{r.skuCount}</span>,
                  },
                  {
                    key: 'qty',
                    header: 'Total Qty',
                    width: '110px',
                    align: 'right',
                    render: (r) => <span className="font-semibold text-[#F3DC99]">{formatQty(r.totalQty)}</span>,
                  },
                  {
                    key: 'val',
                    header: 'Est. Biaya Sparepart',
                    width: '160px',
                    align: 'right',
                    render: (r) => <span className="font-semibold text-[#F8FAFC]">{formatRupiah(r.estValue)}</span>,
                  },
                ]}
              />
            )}
          </div>
        )}
      </div>

      {/* MODAL 1: FORM BUAT RESERVASI STOK */}
      <DraggableModal
        open={isRsvFormOpen}
        onClose={() => setIsRsvFormOpen(false)}
        title="Buat Reservasi Stok"
        icon="lock"
        size="md"
        footer={
          <>
            <TactileButton variant="secondary" onClick={() => setIsRsvFormOpen(false)} className="px-4 py-2 text-xs">
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              icon="check"
              disabled={reserveMut.isPending}
              onClick={handleCreateReservation}
              className="px-4 py-2 text-xs"
            >
              Simpan Reservasi
            </TactileButton>
          </>
        }
      >
        <form onSubmit={handleCreateReservation} className="space-y-3">
          <div>
            <label className="text-[11px] text-[#A1A1AA] block mb-1">Sparepart *</label>
            <select
              value={rsvPartId}
              onChange={(e) => setRsvPartId(e.target.value)}
              required
              className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
            >
              <option value="">-- Pilih Sparepart --</option>
              {spareparts
                .filter((p) => (p.status || 'Aktif') === 'Aktif' && Number(p.current_stock || 0) - Number(p.stok_reservasi || 0) > 0)
                .slice(0, 800)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.part_code}] {p.part_name} (Tersedia: {formatQty(Number(p.current_stock) - Number(p.stok_reservasi || 0))} {p.unit})
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-[#A1A1AA] block mb-1">Qty Reservasi *</label>
            <input
              type="number"
              min="0.01"
              step="any"
              value={rsvQty}
              onChange={(e) => setRsvQty(Number(e.target.value))}
              className="luxury-input w-full rounded-xl px-3 py-2 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="text-[11px] text-[#A1A1AA] block mb-1">Untuk (No. WO / Mesin / PM)</label>
            <input
              type="text"
              value={rsvUntuk}
              onChange={(e) => setRsvUntuk(e.target.value)}
              placeholder="Mis. Overhaul Chiller 1 / PM Bulanan"
              className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] text-[#A1A1AA] block mb-1">Keterangan</label>
            <input
              type="text"
              value={rsvNotes}
              onChange={(e) => setRsvNotes(e.target.value)}
              className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>
        </form>
      </DraggableModal>

      {/* MODAL 2: SESI STOCK OPNAME BARU */}
      <DraggableModal
        open={isOpnameFormOpen}
        onClose={() => {
          setIsOpnameFormOpen(false);
          setTabDirty(parentTab.id, false);
        }}
        title="Sesi Stock Opname Internal MTC"
        icon="clipboard-list-check"
        size="xl"
        isDirty={isOpnameFormOpen}
        footerLeft={
          <span className="text-xs text-[#A1A1AA] tabular-nums">
            Terisi: <strong className="text-[#F3DC99]">{filledOpnameItems.length}</strong> item
          </span>
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => {
                setIsOpnameFormOpen(false);
                setTabDirty(parentTab.id, false);
              }}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              icon="check"
              disabled={filledOpnameItems.length === 0 || submitOpname.isPending}
              onClick={handleFinalizeOpname}
              className="px-4 py-2 text-xs"
            >
              {submitOpname.isPending ? 'Memfinalisasi' : 'Finalisasi Opname & Sesuaikan Stok'}
            </TactileButton>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] text-[#A1A1AA] block mb-1">Nama Sesi Audit *</label>
              <input
                type="text"
                value={opAuditName}
                onChange={(e) => setOpAuditName(e.target.value)}
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal Audit</label>
              <input
                type="date"
                value={opAuditDate}
                onChange={(e) => setOpAuditDate(e.target.value)}
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#A1A1AA] block mb-1">Keterangan</label>
              <input
                type="text"
                value={opAuditNotes}
                onChange={(e) => setOpAuditNotes(e.target.value)}
                placeholder="Catatan audit"
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={opCatFilter}
              onChange={(e) => setOpCatFilter(e.target.value)}
              className="luxury-input rounded-xl px-3 py-2 text-xs"
            >
              <option value="all">Semua Kategori</option>
              {categories.map((c) => (
                <option key={c.id} value={c.kategori}>
                  {c.kategori}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={opSearch}
              onChange={(e) => setOpSearch(e.target.value)}
              placeholder="Filter kode / nama / rak"
              className="luxury-input rounded-xl px-3 py-2 text-xs flex-1 min-w-48"
            />
          </div>

          <div className="space-y-2 max-h-[440px] overflow-y-auto pr-1 lenis-scroller">
            {opnameCandidates.slice(0, 150).map((p) => {
              const raw = opFisikMap[p.id] ?? '';
              const hasVal = raw.trim() !== '' && Number.isFinite(Number(raw));
              const diff = hasVal ? Math.round((Number(raw) - Number(p.current_stock || 0)) * 100) / 100 : null;
              return (
                <div
                  key={p.id}
                  className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs"
                >
                  <div className="sm:col-span-5 min-w-0">
                    <p className="font-medium text-[#F8FAFC] truncate">{p.part_name}</p>
                    <p className="text-[10px] font-mono text-[#71717A]">
                      {p.part_code} • Rak {p.rack_location || '-'} • Sistem: {formatQty(p.current_stock)} {p.unit}
                    </p>
                  </div>
                  <div className="sm:col-span-2">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={raw}
                      onChange={(e) => setOpFisikMap((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      placeholder="Qty Fisik"
                      className="luxury-input w-full rounded-lg px-2.5 py-1.5 text-xs text-right tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2 text-right font-mono tabular-nums">
                    {diff === null ? (
                      <span className="text-[#71717A]">-</span>
                    ) : (
                      <span
                        className={
                          diff === 0 ? 'text-[#6EE7B7]' : diff < 0 ? 'text-[#FCA5A5] font-semibold' : 'text-[#FCD34D] font-semibold'
                        }
                      >
                        {diff > 0 ? `+${formatQty(diff)}` : formatQty(diff)}
                      </span>
                    )}
                  </div>
                  <div className="sm:col-span-3">
                    <input
                      type="text"
                      value={opCatatanMap[p.id] ?? ''}
                      onChange={(e) => setOpCatatanMap((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      placeholder="Catatan selisih"
                      className="luxury-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              );
            })}
            {opnameCandidates.length > 150 && (
              <p className="text-[11px] text-[#A1A1AA] text-center py-2">
                Menampilkan 150 dari {opnameCandidates.length} item. Gunakan filter kategori/rak untuk fokus audit per area.
              </p>
            )}
          </div>
        </div>
      </DraggableModal>

      {/* MODAL 3: DETAIL HISTORY STOCK OPNAME */}
      <DraggableModal
        open={Boolean(selectedOpname)}
        onClose={() => setSelectedOpname(null)}
        title={selectedOpname ? `${selectedOpname.doc_no} (${selectedOpname.so_code})` : 'Detail Opname'}
        icon="clipboard-list-check"
        size="lg"
        footer={
          <TactileButton variant="secondary" onClick={() => setSelectedOpname(null)} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        }
      >
        {selectedOpname && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div className="bg-[#0E1117] rounded-xl border border-emerald-500/25 p-3">
                <span className="text-[#A1A1AA] block">Sesuai</span>
                <span className="text-base font-semibold text-[#6EE7B7]">{selectedOpname.jumlah_sesuai}</span>
              </div>
              <div className="bg-[#0E1117] rounded-xl border border-red-500/25 p-3">
                <span className="text-[#A1A1AA] block">Kurang</span>
                <span className="text-base font-semibold text-[#FCA5A5]">{selectedOpname.jumlah_kurang}</span>
              </div>
              <div className="bg-[#0E1117] rounded-xl border border-amber-500/25 p-3">
                <span className="text-[#A1A1AA] block">Lebih</span>
                <span className="text-base font-semibold text-[#FCD34D]">{selectedOpname.jumlah_lebih}</span>
              </div>
            </div>

            <div className="space-y-2">
              {(selectedOpname.items || []).map((it) => (
                <div
                  key={it.id}
                  className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-medium text-[#F8FAFC]">{it.part_name}</p>
                    <p className="text-[11px] font-mono text-[#71717A]">
                      {it.part_code} • Sistem {formatQty(it.qty_sistem)} → Fisik {formatQty(it.qty_fisik)} {it.unit}
                    </p>
                  </div>
                  <StatusBadge
                    tone={it.status_selisih === 'Sesuai' ? 'normal' : it.status_selisih === 'Kurang' ? 'kritis' : 'waspada'}
                    label={`${it.selisih > 0 ? '+' : ''}${formatQty(it.selisih)} (${it.status_selisih})`}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </DraggableModal>

      {/* MODAL 4: RIWAYAT PENGAMBILAN PER TEKNISI */}
      <DraggableModal
        open={Boolean(selectedTaker)}
        onClose={() => setSelectedTaker(null)}
        title={selectedTaker ? `Profil Pengambil: ${selectedTaker}` : 'Profil Pengambil'}
        icon="users"
        size="lg"
        footer={
          <TactileButton variant="secondary" onClick={() => setSelectedTaker(null)} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        }
      >
        <div className="space-y-2">
          {selectedTakerTx.map((t) => (
            <div
              key={t.id}
              className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3 flex items-center justify-between gap-2 text-xs"
            >
              <div>
                <p className="font-medium text-[#F8FAFC]">{t.master_spareparts?.part_name || '-'}</p>
                <p className="text-[11px] text-[#71717A]">
                  {formatDateId(t.tanggal_transaksi)} • Dok: {t.doc_no || '-'} • {t.area_mesin || '-'}
                </p>
              </div>
              <span className="font-mono font-semibold text-[#FCA5A5] tabular-nums">
                -{formatQty(t.keluar)} {t.master_spareparts?.unit || ''}
              </span>
            </div>
          ))}
        </div>
      </DraggableModal>
    </div>
  );
};
