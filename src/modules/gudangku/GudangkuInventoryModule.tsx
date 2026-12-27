import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { buildSparepartOption } from '../../lib/selectOptionBuilders';
import { canApproveGudang, isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { useSpareparts, type Sparepart } from '../../hooks/useCmmsQueries';
import { useGudangkuSettings, useSparepartCategories } from '../../hooks/useMasterDatabaseQueries';
import {
  useReserveStockMutation,
  useSparepartReservations,
  useSparepartTransactions,
  useStockOpnames,
  useStockRekap,
  useSubmitStockOpname,
  type SparepartReservation,
  type SparepartTransaction,
  type StockConditionStatus,
  type StockOpname,
  type StockRekapRow,
} from '../../hooks/useGudangkuQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { DateNavigator } from '../../components/ui/DateNavigator';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { StatusBadge, type MierukaStatusTone } from '../../components/ui/StatusBadge';
import { PrintHeader } from '../../components/ui/PrintHeader';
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
import { evaluateSparepartStockGuard, formatNumberId, formatStockWithConversions } from '../../lib/uomUtils';
import { MasterUomModule } from '../database/MasterUomModule';
import {
  FULL_MONTHS_ID,
  formatCompactDateSlash,
  formatFullDateId,
  getMondaySundayRange,
  getMonthRange,
} from '../../lib/globalPrintExport';
import {
  STOCK_CONDITION_OPTIONS,
  filterStockRekapRows,
  formatRekapNumber,
  type RekapConditionFilter,
  type RekapPeriodMode,
  type StockRekapExportOptions,
} from '../../utils/stockRekapExport';
import { StockRekapExportModal } from './StockRekapExportModal';
import { StockRekapPrintModal } from './StockRekapPrintModal';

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

function stockConditionTone(status: StockConditionStatus): MierukaStatusTone {
  if (status === 'Aman') return 'normal';
  if (status === 'Menipis') return 'waspada';
  if (status === 'Habis') return 'kritis';
  return 'neutral';
}

function reconcileTone(st: ReconcileStatus): MierukaStatusTone {
  if (st === 'Cocok') return 'normal';
  if (st === 'Kurang di MTC' || st === 'Tidak di Master') return 'kritis';
  return 'waspada';
}

export const GudangkuInventoryModule: React.FC<Props> = ({ parentTab, initialSection = 'stock' }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const [section, setSection] = usePersistedTabSection<InventorySection>(
    parentTab.id,
    initialSection,
    ['stock', 'accurate', 'mutations', 'opname', 'uom', 'usage'] as const
  );
  const invPerm = useModulePermission('gdk_stock', section);
  const canOperate = isOperationalRole(currentUser?.role) && (invPerm.create || invPerm.edit);
  const canApprove = canApproveGudang(currentUser?.role) && (invPerm.create || invPerm.edit);
  const [secCollapsed, setSecCollapsed] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Queries
  const { data: spareparts = [] } = useSpareparts();
  const { data: categories = [] } = useSparepartCategories();
  const { data: gdkSettings = [] } = useGudangkuSettings();
  const { data: transactions = [], isLoading: loadingTx } = useSparepartTransactions(500);
  const { data: reservations = [], isLoading: loadingRsv } = useSparepartReservations(300);
  const { data: opnames = [], isLoading: loadingOpnames } = useStockOpnames(100);

  // Mutations
  const reserveMut = useReserveStockMutation();
  const submitOpname = useSubmitStockOpname();

  // --- Section 1: Stok & Rekapitulasi Filters ---
  const [initialToday] = useState(() => todayIso());
  const [initialYearMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });
  const [stockPeriodMode, setStockPeriodMode] = useState<RekapPeriodMode>('monthly');
  const [stockWeeklyAnchor, setStockWeeklyAnchor] = useState<string>(initialToday);
  const [stockMonthNum, setStockMonthNum] = useState<number>(initialYearMonth.month);
  const [stockMonthYear, setStockMonthYear] = useState<number>(initialYearMonth.year);
  const [stockCustomStart, setStockCustomStart] = useState<string>(
    () => getMonthRange(initialYearMonth.year, initialYearMonth.month).startDate
  );
  const [stockCustomEnd, setStockCustomEnd] = useState<string>(initialToday);
  const [stockSearch, setStockSearch] = useState('');
  const [stockSelectedCats, setStockSelectedCats] = useState<string[]>([]);
  const [stockCatMenuOpen, setStockCatMenuOpen] = useState(false);
  const catDropdownRef = useRef<HTMLDivElement | null>(null);
  const [stockConditionFilter, setStockConditionFilter] = useState<RekapConditionFilter>('all');
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [printPreviewOptions, setPrintPreviewOptions] = useState<StockRekapExportOptions | null>(null);

  const stockPeriodRange = useMemo(() => {
    if (stockPeriodMode === 'weekly') {
      return getMondaySundayRange(stockWeeklyAnchor);
    }
    if (stockPeriodMode === 'monthly') {
      return getMonthRange(stockMonthYear, stockMonthNum);
    }
    const s = stockCustomStart || stockCustomEnd;
    const e = stockCustomEnd || stockCustomStart;
    if (s && e && e < s) return { startDate: e, endDate: s };
    return { startDate: s, endDate: e };
  }, [
    stockPeriodMode,
    stockWeeklyAnchor,
    stockMonthYear,
    stockMonthNum,
    stockCustomStart,
    stockCustomEnd,
  ]);

  const { data: rekapRows = [], isLoading: loadingRekap } = useStockRekap(
    stockPeriodRange.startDate,
    stockPeriodRange.endDate,
    section === 'stock'
  );

  useEffect(() => {
    if (!stockCatMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (catDropdownRef.current && !catDropdownRef.current.contains(e.target as Node)) {
        setStockCatMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [stockCatMenuOpen]);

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

  // --- Local Drafts (Per-Device + Per-Account) for Reservasi & Stock Opname ---
  const rsvDraftData = useMemo(
    () => ({ rsvPartId, rsvQty, rsvUntuk, rsvNotes }),
    [rsvPartId, rsvQty, rsvUntuk, rsvNotes]
  );
  const rsvDraft = useLocalDraftSync({
    formKey: 'gudang_rsv_create',
    contextId: 'new',
    data: rsvDraftData,
    enabled: isRsvFormOpen && canOperate,
    isDirty: (d) => Boolean(d.rsvPartId || d.rsvUntuk.trim() || d.rsvNotes.trim()),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.rsvPartId === 'string') setRsvPartId(d.rsvPartId);
      if (typeof d.rsvQty === 'number' && d.rsvQty > 0) setRsvQty(d.rsvQty);
      if (typeof d.rsvUntuk === 'string') setRsvUntuk(d.rsvUntuk);
      if (typeof d.rsvNotes === 'string') setRsvNotes(d.rsvNotes);
    },
  });

  const opnameDraftData = useMemo(
    () => ({ opAuditName, opAuditDate, opAuditNotes, opFisikMap, opCatatanMap }),
    [opAuditName, opAuditDate, opAuditNotes, opFisikMap, opCatatanMap]
  );
  const opnameDraft = useLocalDraftSync({
    formKey: 'gudang_stock_opname',
    contextId: 'new',
    data: opnameDraftData,
    enabled: isOpnameFormOpen && canApprove,
    useIndexedDb: true,
    isDirty: (d) =>
      Boolean(
        d.opAuditName.trim() ||
          d.opAuditNotes.trim() ||
          Object.values(d.opFisikMap || {}).some((v) => v.trim() !== '')
      ),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.opAuditName === 'string') setOpAuditName(d.opAuditName);
      if (typeof d.opAuditDate === 'string' && d.opAuditDate) setOpAuditDate(d.opAuditDate);
      if (typeof d.opAuditNotes === 'string') setOpAuditNotes(d.opAuditNotes);
      if (d.opFisikMap && typeof d.opFisikMap === 'object') setOpFisikMap(d.opFisikMap);
      if (d.opCatatanMap && typeof d.opCatatanMap === 'object') setOpCatatanMap(d.opCatatanMap);
      setTabDirty(parentTab.id, true);
    },
  });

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

  const sparepartById = useMemo(() => {
    const map = new Map<string, Sparepart>();
    spareparts.forEach((p) => map.set(p.id, p));
    return map;
  }, [spareparts]);

  const availableCategoryNames = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((c) => {
      if (c.is_active !== false && c.kategori?.trim()) {
        map.set(c.kategori.trim().toLowerCase(), c.kategori.trim());
      }
    });
    rekapRows.forEach((r) => {
      const cat = (r.category || '').trim();
      if (cat && !map.has(cat.toLowerCase())) {
        map.set(cat.toLowerCase(), cat);
      }
    });
    return Array.from(map.values());
  }, [categories, rekapRows]);

  const stockYearOptions = useMemo(() => {
    const cur = initialYearMonth.year;
    return [cur - 2, cur - 1, cur, cur + 1];
  }, [initialYearMonth.year]);

  // Summary counts mengikuti kategori + periode aktif (sebelum filter kondisi stok)
  const stockSummary = useMemo(() => {
    const catRows = filterStockRekapRows(rekapRows, {
      selectedCategories: stockSelectedCats,
      conditionFilter: 'all',
    });
    let aman = 0;
    let menipis = 0;
    let habis = 0;
    let belum = 0;
    catRows.forEach((r) => {
      if (r.status_stok === 'Aman') aman += 1;
      else if (r.status_stok === 'Menipis') menipis += 1;
      else if (r.status_stok === 'Habis') habis += 1;
      else belum += 1;
    });
    return {
      total: catRows.length,
      aman,
      menipis,
      habis,
      belum,
    };
  }, [rekapRows, stockSelectedCats]);

  // 1. Filtered Stock Rekap
  const filteredStockRekap = useMemo(
    () =>
      filterStockRekapRows(rekapRows, {
        selectedCategories: stockSelectedCats,
        conditionFilter: stockConditionFilter,
        search: stockSearch,
      }),
    [rekapRows, stockSelectedCats, stockConditionFilter, stockSearch]
  );

  const toggleStockCat = (cat: string) => {
    setStockSelectedCats((prev) => {
      if (prev.includes(cat)) return prev.filter((c) => c !== cat);
      const next = [...prev, cat];
      if (availableCategoryNames.length > 0 && next.length >= availableCategoryNames.length) {
        return [];
      }
      return next;
    });
  };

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
      rsvDraft.clearDraft();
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
      opnameDraft.clearDraft();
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
      metaText: `${filteredStockRekap.length} SKU`,
      badgeTooltip: `Total ${filteredStockRekap.length} SKU aktif pada filter rekap stok saat ini`,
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

  // Column definitions — Stok & Rekapitulasi (memoized agar VirtualTable & MemoTableRow tidak re-render sia-sia)
  const stockColumns: VirtualColumn<StockRekapRow>[] = useMemo(
    () => [
    {
      key: 'part_code',
      header: 'Kode Item',
      width: '126px',
      sortValue: (r) => r.part_code,
      filterValue: (r) => `${r.part_code} ${r.id_item || ''}`,
      render: (r) => (
        <div>
          <p className="font-mono text-amber-800 dark:text-amber-300 font-medium">{r.part_code}</p>
          {r.id_item && <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">{r.id_item}</p>}
        </div>
      ),
    },
    ...(showSkuCol
      ? [
          {
            key: 'kode_sku',
            header: 'Kode SKU',
            width: '120px',
            sortValue: (r: StockRekapRow) => r.kode_sku_accurate || '',
            filterValue: (r: StockRekapRow) => r.kode_sku_accurate || '',
            render: (r: StockRekapRow) => (
              <span className="font-mono text-xs text-slate-700 dark:text-slate-200 tabular-nums">
                {r.kode_sku_accurate || '-'}
              </span>
            ),
          } as VirtualColumn<StockRekapRow>,
        ]
      : []),
    {
      key: 'part_name',
      header: 'Nama Sparepart',
      sortValue: (r) => r.part_name,
      filterValue: (r) => `${r.part_name} ${r.category} ${r.jenis} ${r.rack_location}`,
      render: (r) => (
        <div>
          <p className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{r.part_name}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {r.category} • {r.jenis || 'Sparepart'} • Rak {r.rack_location || '-'}
          </p>
        </div>
      ),
    },
    {
      key: 'unit',
      header: 'Satuan',
      width: '74px',
      align: 'center',
      sortValue: (r) => r.unit,
      render: (r) => <span className="text-xs text-slate-700 dark:text-slate-200">{r.unit || 'pcs'}</span>,
    },
    {
      key: 'stok_awal',
      header: 'Awal',
      width: '82px',
      align: 'right',
      sortValue: (r) => Number(r.stok_awal || 0),
      render: (r) => (
        <span className="tabular-nums text-slate-700 dark:text-slate-200">{formatRekapNumber(r.stok_awal)}</span>
      ),
    },
    {
      key: 'stok_masuk',
      header: 'Masuk',
      width: '82px',
      align: 'right',
      sortValue: (r) => Number(r.stok_masuk || 0),
      render: (r) => (
        <span
          className={`tabular-nums ${
            Number(r.stok_masuk || 0) > 0 ? 'text-emerald-700 dark:text-emerald-300 font-semibold' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {formatRekapNumber(r.stok_masuk)}
        </span>
      ),
    },
    {
      key: 'stok_keluar',
      header: 'Keluar',
      width: '82px',
      align: 'right',
      sortValue: (r) => Number(r.stok_keluar || 0),
      render: (r) => (
        <span
          className={`tabular-nums ${
            Number(r.stok_keluar || 0) > 0 ? 'text-red-700 dark:text-red-300 font-semibold' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {formatRekapNumber(r.stok_keluar)}
        </span>
      ),
    },
    {
      key: 'stok_akhir',
      header: 'Akhir',
      width: '122px',
      align: 'right',
      sortValue: (r) => Number(r.stok_akhir || 0),
      render: (r) => {
        const sp = sparepartById.get(r.sparepart_id);
        const disp = sp ? formatStockWithConversions(sp, r.stok_akhir) : null;
        return (
          <div className="flex flex-col items-end tabular-nums" title={disp?.tooltip}>
            <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              {formatRekapNumber(r.stok_akhir)}
            </span>
            {disp?.secondaryText && (
              <span className="text-[10px] text-amber-700 dark:text-amber-300">({disp.secondaryText})</span>
            )}
          </div>
        );
      },
    },
    {
      key: 'min_stock',
      header: 'Minimal',
      width: '82px',
      align: 'right',
      sortValue: (r) => Number(r.min_stock || 0),
      render: (r) => (
        <span className="tabular-nums text-[#475569] dark:text-slate-400">
          {Number(r.min_stock || 0) > 0 ? formatRekapNumber(r.min_stock) : '-'}
        </span>
      ),
    },
    {
      key: 'rsv',
      header: 'Reservasi',
      width: '84px',
      align: 'right',
      sortValue: (r) => Number(r.stok_reservasi || 0),
      render: (r) => (
        <span
          className={`tabular-nums ${
            Number(r.stok_reservasi || 0) > 0 ? 'text-amber-800 dark:text-amber-300 font-medium' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {formatQty(r.stok_reservasi || 0)}
        </span>
      ),
    },
    {
      key: 'tgl_update',
      header: 'Tgl Update',
      width: '98px',
      align: 'center',
      sortValue: (r) => r.tgl_update || '',
      render: (r) => (
        <span className="text-xs tabular-nums text-[#475569] dark:text-slate-400">
          {formatCompactDateSlash(r.tgl_update) || '-'}
        </span>
      ),
    },
    {
      key: 'verifikasi',
      header: 'Verifikasi',
      width: '104px',
      align: 'center',
      sortValue: (r) => r.verifikasi || 'Belum',
      render: (r) => (
        <span
          className={`text-xs font-medium ${
            r.verifikasi === 'Terverifikasi' ? 'text-emerald-700 dark:text-emerald-300' : 'text-[#475569] dark:text-slate-400'
          }`}
        >
          {r.verifikasi || 'Belum'}
        </span>
      ),
    },
    {
      key: 'status_stok',
      header: 'Status',
      width: '126px',
      align: 'center',
      sortValue: (r) => r.status_stok,
      filterValue: (r) => r.status_stok,
      render: (r) => (
        <StatusBadge tone={stockConditionTone(r.status_stok)} label={r.status_stok} />
      ),
    },
  ],
    [showSkuCol, sparepartById]
  );

  const txColumns: VirtualColumn<SparepartTransaction>[] = useMemo(
    () => [
    {
      key: 'id',
      header: 'ID Mutasi / Tgl',
      width: '145px',
      sortValue: (t) => `${t.tanggal_transaksi || ''} ${t.id_mutasi || ''}`,
      filterValue: (t) => `${t.id_mutasi || ''} ${formatDateId(t.tanggal_transaksi)} ${t.tanggal_transaksi}`,
      render: (t) => (
        <div>
          <p className="font-mono text-amber-800 dark:text-amber-300 font-medium">{t.id_mutasi || '-'}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{formatDateId(t.tanggal_transaksi)}</p>
        </div>
      ),
    },
    {
      key: 'part',
      header: 'Barang & Dokumen',
      sortValue: (t) => t.master_spareparts?.part_name || '',
      filterValue: (t) =>
        `${t.master_spareparts?.part_name || ''} ${t.doc_no || ''} ${t.area_mesin || ''}`,
      render: (t) => (
        <div>
          <p className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{t.master_spareparts?.part_name || '-'}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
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
          <p className="font-mono text-xs text-amber-800 dark:text-amber-300">{t.master_spareparts?.part_code || '-'}</p>
          {t.master_spareparts?.id_item && (
            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">{t.master_spareparts.id_item}</p>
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
              <span className="font-mono text-xs text-slate-700 dark:text-slate-200 tabular-nums">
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
      sortValue: (t) => t.tx_type || '',
      filterValue: (t) => t.tx_type || '',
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
      sortValue: (t) => Number(t.masuk || 0),
      filterValue: (t) => (Number(t.masuk || 0) > 0 ? `${t.masuk} ${t.master_spareparts?.unit || ''}` : '-'),
      render: (t) => (
        <div className="flex flex-col items-end tabular-nums">
          <span className={Number(t.masuk || 0) > 0 ? 'text-emerald-700 dark:text-emerald-300 font-semibold' : 'text-slate-500 dark:text-slate-400'}>
            {Number(t.masuk || 0) > 0 ? `+${formatQty(t.masuk)} ${t.master_spareparts?.unit || ''}` : '-'}
          </span>
          {Number(t.masuk || 0) > 0 && Number(t.conversion_factor || 1) !== 1 && t.input_unit && (
            <span className="text-[10px] text-[#475569] dark:text-slate-400">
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
      sortValue: (t) => Number(t.keluar || 0),
      filterValue: (t) => (Number(t.keluar || 0) > 0 ? `${t.keluar} ${t.master_spareparts?.unit || ''}` : '-'),
      render: (t) => (
        <div className="flex flex-col items-end tabular-nums">
          <span className={Number(t.keluar || 0) > 0 ? 'text-red-700 dark:text-red-300 font-semibold' : 'text-slate-500 dark:text-slate-400'}>
            {Number(t.keluar || 0) > 0 ? `-${formatQty(t.keluar)} ${t.master_spareparts?.unit || ''}` : '-'}
          </span>
          {Number(t.keluar || 0) > 0 && Number(t.conversion_factor || 1) !== 1 && t.input_unit && (
            <span className="text-[10px] text-[#475569] dark:text-slate-400">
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
      sortValue: (t) => t.oleh_penerima || '',
      filterValue: (t) => `${t.oleh_penerima || ''} ${t.nomor_dit || ''} ${t.nomor_rit || ''}`,
      render: (t) => (
        <div>
          <p className="text-slate-700 dark:text-slate-200 truncate">{t.oleh_penerima || '-'}</p>
          {(t.nomor_dit || t.nomor_rit) && (
            <p className="text-[10px] font-mono text-[#475569] dark:text-slate-400">
              {t.nomor_dit ? `DIT:${t.nomor_dit}` : ''} {t.nomor_rit ? `RIT:${t.nomor_rit}` : ''}
            </p>
          )}
        </div>
      ),
    },
  ],
    [showSkuCol]
  );

  const handleSelectSection = useCallback(
    (id: string) => {
      startTransition(() => {
        setSection(id as InventorySection);
      });
    },
    [setSection]
  );

  const handleOpenStockExportModal = () => {
    setStockCatMenuOpen(false);
    setIsExportModalOpen(true);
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
    <div className="w-full px-4 sm:px-5 py-4 pb-10 flex flex-col lg:flex-row gap-4 items-start">
      <SecondarySidebar
        title="Inventory & Stok"
        items={secItems}
        activeItemId={section}
        onSelect={handleSelectSection}
        collapsed={secCollapsed}
        onToggleCollapse={() => setSecCollapsed((c) => !c)}
      />

      <div className="flex-1 min-w-0 w-full space-y-4 @container">
        <header className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            {section === 'stock'
              ? 'Stok Gudang'
              : section === 'accurate'
                ? 'Cocokkan Stok Accurate'
                : section === 'mutations'
                  ? 'Mutasi & Reservasi'
                  : section === 'opname'
                    ? 'Stock Opname'
                    : section === 'uom'
                      ? 'Kategori & Satuan (UOM)'
                      : 'Penggunaan & Pengambil'}
          </h1>
          <div className="flex items-center gap-2">
            {section === 'stock' && (
              <TactileButton
                variant="gold"
                icon="print"
                onClick={handleOpenStockExportModal}
                className="px-3.5 py-2 text-xs"
              >
                Ekspor / Cetak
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

        {/* SECTION 1: STOK & REKAPITULASI */}
        {section === 'stock' && (
          <div className="space-y-3">
            <PrintHeader
              title="Rekapitulasi Persediaan & Stok Sparepart Maintenance"
              formNo="FR.GDK.STK"
              filterInfo={`Periode: ${formatFullDateId(stockPeriodRange.startDate)} – ${formatFullDateId(stockPeriodRange.endDate)} · Kondisi: ${stockConditionFilter === 'all' ? 'Semua' : stockConditionFilter}`}
            />
            {/* Summary Cards Interaktif (Klik untuk filter kondisi stok) */}
            <div className="print:hidden grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {[
                {
                  id: 'all' as RekapConditionFilter,
                  label: 'Total Item Gudang',
                  value: stockSummary.total,
                  icon: 'boxes' as const,
                  accent: 'border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300',
                  activeRing: 'border-amber-500 dark:border-[#f59e0b]/60 bg-amber-50 dark:bg-[#151922]',
                },
                {
                  id: 'Aman' as RekapConditionFilter,
                  label: 'Stok Aman',
                  value: stockSummary.aman,
                  icon: 'check-circle' as const,
                  accent: 'border-emerald-500/25 text-emerald-700 dark:text-emerald-300',
                  activeRing: 'border-emerald-500 dark:border-emerald-400/70 bg-emerald-50 dark:bg-emerald-950/35',
                },
                {
                  id: 'Menipis' as RekapConditionFilter,
                  label: 'Menipis (<= Minimal)',
                  value: stockSummary.menipis,
                  icon: 'triangle-warning' as const,
                  accent: 'border-amber-500/25 text-amber-800 dark:text-amber-300',
                  activeRing: 'border-amber-500 dark:border-amber-400/70 bg-amber-50 dark:bg-amber-950/35',
                },
                {
                  id: 'Habis' as RekapConditionFilter,
                  label: 'Stok Habis (0)',
                  value: stockSummary.habis,
                  icon: 'shield-exclamation' as const,
                  accent: 'border-red-500/25 text-red-700 dark:text-red-300',
                  activeRing: 'border-red-500 dark:border-red-400/70 bg-red-50 dark:bg-red-950/35',
                },
                {
                  id: 'Belum dihitung' as RekapConditionFilter,
                  label: 'Belum Dihitung',
                  value: stockSummary.belum,
                  icon: 'clipboard-list-check' as const,
                  accent: 'border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400',
                  activeRing: 'border-slate-400 dark:border-white/40 bg-slate-100 dark:bg-white/[0.08]',
                },
              ].map((card) => {
                const isActive = stockConditionFilter === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setStockConditionFilter(card.id)}
                    className={`rounded-2xl border p-3.5 text-left transition-colors cursor-pointer shadow-[var(--shadow-luxury-card)] ${
                      isActive ? card.activeRing : `bg-white dark:bg-[#152033] ${card.accent.split(' ')[0]} hover:bg-slate-100 dark:hover:bg-[#1e293b]`
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400 truncate">
                        {card.label}
                      </span>
                      <FlaticonIcon
                        name={card.icon}
                        variant="sr"
                        size="sm"
                        className={card.accent.split(' ')[1]}
                      />
                    </div>
                    <p className={`text-xl font-bold tabular-nums mt-1 ${card.accent.split(' ')[1]}`}>
                      {loadingRekap ? '…' : formatRekapNumber(card.value)}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Bar Periode Live Preview (Sinkron dengan Modal Ekspor) */}
            <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">Periode Rekap:</span>
                <div className="inline-flex rounded-xl bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-0.5">
                  {[
                    { id: 'weekly', label: 'Mingguan' },
                    { id: 'monthly', label: 'Bulanan' },
                    { id: 'custom', label: 'Rentang Hari' },
                  ].map((pm) => (
                    <button
                      key={pm.id}
                      type="button"
                      onClick={() => setStockPeriodMode(pm.id as RekapPeriodMode)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                        stockPeriodMode === pm.id
                          ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                          : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                      }`}
                    >
                      {pm.label}
                    </button>
                  ))}
                </div>

                {stockPeriodMode === 'weekly' && (
                  <input
                    type="date"
                    value={stockWeeklyAnchor}
                    onChange={(e) => setStockWeeklyAnchor(e.target.value)}
                    className="luxury-input rounded-xl px-2.5 py-1.5 text-xs"
                    title="Pilih tanggal untuk menentukan minggu Senin–Minggu"
                  />
                )}

                {stockPeriodMode === 'monthly' && (
                  <div className="flex items-center gap-1.5">
                    <SearchableSelect
                      value={stockMonthNum}
                      onChange={(val) => setStockMonthNum(Number(val))}
                      className="luxury-input rounded-xl px-2.5 py-1.5 text-xs"
                    >
                      {FULL_MONTHS_ID.map((mName, idx) => (
                        <option key={mName} value={idx + 1}>
                          {String(idx + 1).padStart(2, '0')} - {mName}
                        </option>
                      ))}
                    </SearchableSelect>
                    <SearchableSelect
                      value={stockMonthYear}
                      onChange={(val) => setStockMonthYear(Number(val))}
                      className="luxury-input rounded-xl px-2.5 py-1.5 text-xs"
                    >
                      {stockYearOptions.map((yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>
                )}

                {stockPeriodMode === 'custom' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={stockCustomStart}
                      onChange={(e) => setStockCustomStart(e.target.value)}
                      className="luxury-input rounded-xl px-2.5 py-1.5 text-xs"
                    />
                    <span className="text-xs text-slate-500 dark:text-slate-400">s/d</span>
                    <input
                      type="date"
                      value={stockCustomEnd}
                      onChange={(e) => setStockCustomEnd(e.target.value)}
                      className="luxury-input rounded-xl px-2.5 py-1.5 text-xs"
                    />
                  </div>
                )}
              </div>

              <span className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                {formatFullDateId(stockPeriodRange.startDate)} –{' '}
                {formatFullDateId(stockPeriodRange.endDate)}
              </span>
            </div>

            {/* Filter Kondisi Stok, Multi-Select Kategori & Pencarian */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {STOCK_CONDITION_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setStockConditionFilter(opt.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                      stockConditionFilter === opt.value
                        ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40'
                        : 'bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}

                {/* Multi-Select Kategori Dropdown */}
                <div className="relative" ref={catDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setStockCatMenuOpen((v) => !v)}
                    className={`luxury-input rounded-xl px-3 py-1.5 text-xs flex items-center gap-2 cursor-pointer ${
                      stockSelectedCats.length > 0 ? 'border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300' : ''
                    }`}
                  >
                    <FlaticonIcon name="layers" size="xs" className="text-amber-700 dark:text-amber-300" />
                    <span>
                      {stockSelectedCats.length === 0
                        ? 'Semua Kategori'
                        : stockSelectedCats.length === 1
                        ? stockSelectedCats[0]
                        : `${stockSelectedCats.length} Kategori`}
                    </span>
                    <FlaticonIcon name="angle-small-down" size="xs" />
                  </button>

                  {stockCatMenuOpen && (
                    <div className="absolute left-0 top-full mt-1.5 z-40 w-64 rounded-2xl bg-white dark:bg-[#182234] border border-amber-400/60 dark:border-[#f59e0b]/40 shadow-2xl p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200 dark:border-slate-700/60">
                        <span className="text-[11px] font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                          Filter Multi-Kategori
                        </span>
                        <button
                          type="button"
                          onClick={() => setStockSelectedCats([])}
                          className="text-[11px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                        >
                          Semua Kategori
                        </button>
                      </div>
                      <div className="max-h-52 overflow-y-auto space-y-1 pr-1 lenis-scroller">
                        {availableCategoryNames.map((cat) => {
                          const isChecked =
                            stockSelectedCats.length === 0 || stockSelectedCats.includes(cat);
                          return (
                            <label
                              key={cat}
                              className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.08] text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none"
                            >
                              <input
                                type="checkbox"
                                checked={
                                  stockSelectedCats.length > 0 && stockSelectedCats.includes(cat)
                                }
                                onChange={() => toggleStockCat(cat)}
                                className="accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
                              />
                              <span
                                className={`truncate ${
                                  isChecked ? 'text-[#0f172a] dark:text-[#f8fafc]' : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {cat}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="relative">
                <FlaticonIcon
                  name="search"
                  size="sm"
                  className="text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
              data={filteredStockRekap}
              columns={stockColumns}
              getRowKey={(r) => r.sparepart_id}
              isLoading={loadingRekap}
              maxHeightClass="max-h-[540px]"
              emptyTitle="Tidak ada item stok cocok dengan filter"
              emptyDescription="Ubah periode, kategori, kondisi stok, atau kata kunci pencarian."
              emptyIcon="package"
            />
          </div>
        )}

        {/* SECTION 2: COCOKKAN ACCURATE (.xlsx / .pdf) */}
        {section === 'accurate' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                  Unggah Laporan Stok Accurate (.xlsx, .xls, .csv, atau .pdf)
                </p>
                <p className="text-[11px] text-[#475569] dark:text-slate-400">
                  Sistem mencocokkan otomatis berdasarkan Kode SKU Accurate, Kode Barang, atau ID Item di Master Sparepart.
                </p>
                {accurateFileName && (
                  <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">File aktif: {accurateFileName}</p>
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
                  <div className="bg-white dark:bg-[#152033] rounded-xl border border-emerald-500/25 p-3">
                    <span className="text-[#475569] dark:text-slate-400 block">Cocok</span>
                    <span className="text-lg font-semibold text-emerald-700 dark:text-emerald-300">{reconcileStats.cocok}</span>
                  </div>
                  <div className="bg-white dark:bg-[#152033] rounded-xl border border-red-500/25 p-3">
                    <span className="text-[#475569] dark:text-slate-400 block">Kurang di MTC</span>
                    <span className="text-lg font-semibold text-red-700 dark:text-red-300">{reconcileStats.kurang}</span>
                  </div>
                  <div className="bg-white dark:bg-[#152033] rounded-xl border border-amber-500/25 p-3">
                    <span className="text-[#475569] dark:text-slate-400 block">Lebih di MTC</span>
                    <span className="text-lg font-semibold text-amber-800 dark:text-amber-300">{reconcileStats.lebih}</span>
                  </div>
                  <div className="bg-white dark:bg-[#152033] rounded-xl border border-red-500/25 p-3">
                    <span className="text-[#475569] dark:text-slate-400 block">Tidak di Master</span>
                    <span className="text-lg font-semibold text-red-700 dark:text-red-300">{reconcileStats.noMaster}</span>
                  </div>
                  <div className="bg-white dark:bg-[#152033] rounded-xl border border-amber-500/25 p-3">
                    <span className="text-[#475569] dark:text-slate-400 block">Tidak di Accurate</span>
                    <span className="text-lg font-semibold text-amber-800 dark:text-amber-300">{reconcileStats.noAcc}</span>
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
                            ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40'
                            : 'bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                      render: (r) => <span className="font-mono text-amber-800 dark:text-amber-300">{r.partCode || '-'}</span>,
                    },
                    {
                      key: 'skuAccurate',
                      header: 'Kode SKU',
                      width: '130px',
                      sortValue: (r) => r.skuAccurate,
                      filterValue: (r) => r.skuAccurate,
                      render: (r) => (
                        <span className="font-mono text-xs text-slate-700 dark:text-slate-200 tabular-nums">
                          {r.skuAccurate || '-'}
                        </span>
                      ),
                    },
                    {
                      key: 'name',
                      header: 'Nama Barang',
                      sortValue: (r) => r.partName || '',
                      filterValue: (r) => `${r.partName} ${r.rackLocation}`,
                      render: (r) => (
                        <div>
                          <p className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{r.partName}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">Rak {r.rackLocation}</p>
                        </div>
                      ),
                    },
                    {
                      key: 'sys',
                      header: 'Sistem MTC',
                      width: '105px',
                      align: 'right',
                      sortValue: (r) => Number(r.qtySistem ?? 0),
                      filterValue: (r) => `${r.qtySistem} ${r.unit}`,
                      render: (r) => <span>{formatQty(r.qtySistem)} {r.unit}</span>,
                    },
                    {
                      key: 'acc',
                      header: 'Accurate',
                      width: '105px',
                      align: 'right',
                      sortValue: (r) => Number(r.qtyAccurate ?? 0),
                      filterValue: (r) => `${r.qtyAccurate} ${r.unit}`,
                      render: (r) => <span>{formatQty(r.qtyAccurate)} {r.unit}</span>,
                    },
                    {
                      key: 'diff',
                      header: 'Selisih',
                      width: '115px',
                      align: 'right',
                      sortable: true,
                      filterable: true,
                      sortValue: (r) => Number(r.selisih ?? 0),
                      filterValue: (r) => String(r.selisih ?? ''),
                      render: (r) => (
                        <span
                          className={`font-semibold ${
                            r.selisih === 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : r.selisih < 0
                              ? 'text-red-700 dark:text-red-300'
                              : 'text-amber-800 dark:text-amber-300'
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
                      sortValue: (r) => r.status || '',
                      filterValue: (r) => r.status || '',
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
              <div className="flex items-center gap-1.5 bg-white dark:bg-[#152033] p-1 rounded-xl border border-slate-200 dark:border-slate-700/60">
                <button
                  type="button"
                  onClick={() => setMutSubView('tx')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    mutSubView === 'tx'
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Pergerakan Stok ({filteredTx.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMutSubView('rsv')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    mutSubView === 'rsv'
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Reservasi Stok ({reservations.length})
                </button>
              </div>

              {mutSubView === 'tx' && (
                <div className="flex flex-wrap items-center gap-2">
                  <SearchableSelect
                    value={txTypeFilter}
                    onChange={(val) => setTxTypeFilter(val)}
                    className="luxury-input rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="all">Semua Tipe</option>
                    {['MASUK_RO', 'KELUAR', 'OUT', 'OPN', 'ADJ', 'IN'].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </SearchableSelect>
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
                    sortValue: (r) => `${r.tanggal || ''} ${r.reservation_code}`,
                    filterValue: (r) => `${r.reservation_code} ${formatDateId(r.tanggal)}`,
                    render: (r) => (
                      <div>
                        <p className="font-mono text-amber-800 dark:text-amber-300 font-medium">{r.reservation_code}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">{formatDateId(r.tanggal)}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'part',
                    header: 'Barang & Keperluan',
                    sortValue: (r) => r.master_spareparts?.part_name || '',
                    filterValue: (r) =>
                      `${r.master_spareparts?.part_name || ''} ${r.master_spareparts?.part_code || ''} ${r.untuk || ''} ${r.oleh_nama || ''}`,
                    render: (r) => (
                      <div>
                        <p className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{r.master_spareparts?.part_name || '-'}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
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
                    sortValue: (r) => Number(r.qty ?? 0),
                    filterValue: (r) => `${r.qty} ${r.master_spareparts?.unit || ''}`,
                    render: (r) => (
                      <span className="font-semibold text-amber-800 dark:text-amber-300">
                        {formatQty(r.qty)} {r.master_spareparts?.unit || ''}
                      </span>
                    ),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    width: '110px',
                    align: 'center',
                    sortValue: (r) => r.status || '',
                    filterValue: (r) => r.status || '',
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
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">-</span>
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
                sortValue: (r) => `${r.tanggal_audit || ''} ${r.doc_no || r.so_code}`,
                filterValue: (r) => `${r.doc_no} ${r.so_code}`,
                render: (r) => (
                  <div>
                    <p className="font-mono text-amber-800 dark:text-amber-300 font-medium">{r.doc_no}</p>
                    <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">{r.so_code}</p>
                  </div>
                ),
              },
              {
                key: 'audit',
                header: 'Sesi Audit & Auditor',
                sortValue: (r) => r.nama_audit || '',
                filterValue: (r) => `${r.nama_audit} ${r.auditor_name} ${formatDateId(r.tanggal_audit)}`,
                render: (r) => (
                  <div>
                    <p className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{r.nama_audit}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDateId(r.tanggal_audit)} • Auditor: {r.auditor_name}
                    </p>
                  </div>
                ),
              },
              {
                key: 'counts',
                header: 'Hasil Pemeriksaan',
                width: '210px',
                sortValue: (r) => Number(r.jumlah_kurang ?? 0) + Number(r.jumlah_lebih ?? 0),
                filterValue: (r) => `Sesuai ${r.jumlah_sesuai} Kurang ${r.jumlah_kurang} Lebih ${r.jumlah_lebih}`,
                render: (r) => (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-emerald-700 dark:text-emerald-300">Sesuai: {r.jumlah_sesuai}</span>
                    <span className="text-red-700 dark:text-red-300">Kurang: {r.jumlah_kurang}</span>
                    <span className="text-amber-800 dark:text-amber-300">Lebih: {r.jumlah_lebih}</span>
                  </div>
                ),
              },
              {
                key: 'val',
                header: 'Nilai Selisih',
                width: '140px',
                align: 'right',
                sortValue: (r) => Number(r.total_nilai_selisih ?? 0),
                filterValue: (r) => `${r.total_nilai_selisih} ${formatRupiah(r.total_nilai_selisih)}`,
                render: (r) => (
                  <span className={r.total_nilai_selisih < 0 ? 'text-red-700 dark:text-red-300 font-semibold' : 'text-[#0f172a] dark:text-[#f8fafc]'}>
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
              <div className="flex items-center gap-1.5 bg-white dark:bg-[#152033] p-1 rounded-xl border border-slate-200 dark:border-slate-700/60">
                <button
                  type="button"
                  onClick={() => setUsageView('pengambil')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    usageView === 'pengambil'
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Profil Pengambil ({takerProfiles.length})
                </button>
                <button
                  type="button"
                  onClick={() => setUsageView('mesin')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    usageView === 'mesin'
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                <span className="text-xs text-slate-500 dark:text-slate-400">s/d</span>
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
                    sortValue: (r) => r.nama || '',
                    filterValue: (r) => r.nama || '',
                    render: (r) => <span className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{r.nama}</span>,
                  },
                  {
                    key: 'tx',
                    header: 'Frekuensi Ambil',
                    width: '125px',
                    align: 'right',
                    sortValue: (r) => Number(r.txCount ?? 0),
                    filterValue: (r) => `${r.txCount} transaksi`,
                    render: (r) => <span>{r.txCount} transaksi</span>,
                  },
                  {
                    key: 'sku',
                    header: 'Jenis SKU',
                    width: '100px',
                    align: 'right',
                    sortValue: (r) => Number(r.skuCount ?? 0),
                    filterValue: (r) => `${r.skuCount} item`,
                    render: (r) => <span>{r.skuCount} item</span>,
                  },
                  {
                    key: 'qty',
                    header: 'Total Qty',
                    width: '110px',
                    align: 'right',
                    sortValue: (r) => Number(r.totalQty ?? 0),
                    filterValue: (r) => String(r.totalQty ?? ''),
                    render: (r) => <span className="font-semibold text-amber-800 dark:text-amber-300">{formatQty(r.totalQty)}</span>,
                  },
                  {
                    key: 'val',
                    header: 'Est. Nilai Konsumsi',
                    width: '150px',
                    align: 'right',
                    sortValue: (r) => Number(r.estValue ?? 0),
                    filterValue: (r) => `${r.estValue} ${formatRupiah(r.estValue)}`,
                    render: (r) => <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{formatRupiah(r.estValue)}</span>,
                  },
                  {
                    key: 'last',
                    header: 'Terakhir Ambil',
                    width: '120px',
                    align: 'center',
                    sortValue: (r) => r.lastDate || '',
                    filterValue: (r) => `${r.lastDate || ''} ${formatDateId(r.lastDate)}`,
                    render: (r) => <span className="text-[#475569] dark:text-slate-400">{formatDateId(r.lastDate)}</span>,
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
                    sortValue: (r) => r.area || '',
                    filterValue: (r) => r.area || '',
                    render: (r) => <span className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{r.area}</span>,
                  },
                  {
                    key: 'tx',
                    header: 'Transaksi',
                    width: '110px',
                    align: 'right',
                    sortValue: (r) => Number(r.txCount ?? 0),
                    filterValue: (r) => String(r.txCount ?? ''),
                    render: (r) => <span>{r.txCount}</span>,
                  },
                  {
                    key: 'sku',
                    header: 'SKU Dipakai',
                    width: '110px',
                    align: 'right',
                    sortValue: (r) => Number(r.skuCount ?? 0),
                    filterValue: (r) => String(r.skuCount ?? ''),
                    render: (r) => <span>{r.skuCount}</span>,
                  },
                  {
                    key: 'qty',
                    header: 'Total Qty',
                    width: '110px',
                    align: 'right',
                    sortValue: (r) => Number(r.totalQty ?? 0),
                    filterValue: (r) => String(r.totalQty ?? ''),
                    render: (r) => <span className="font-semibold text-amber-800 dark:text-amber-300">{formatQty(r.totalQty)}</span>,
                  },
                  {
                    key: 'val',
                    header: 'Est. Biaya Sparepart',
                    width: '160px',
                    align: 'right',
                    sortValue: (r) => Number(r.estValue ?? 0),
                    filterValue: (r) => `${r.estValue} ${formatRupiah(r.estValue)}`,
                    render: (r) => <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{formatRupiah(r.estValue)}</span>,
                  },
                ]}
              />
            )}
          </div>
        )}
      </div>

      {/* MODAL 1: FORM BUAT RESERVASI STOK */}
      {(() => {
        const rsvPickedSp = spareparts.find((p) => p.id === rsvPartId) || null;
        const rsvGuard = evaluateSparepartStockGuard({
          part: rsvPickedSp,
          qtyInput: rsvQty,
        });
        return (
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
                  disabled={reserveMut.isPending || !rsvGuard.canAdd}
                  onClick={handleCreateReservation}
                  className="px-4 py-2 text-xs"
                >
                  Simpan Reservasi
                </TactileButton>
              </>
            }
          >
            <form onSubmit={handleCreateReservation} className="space-y-3">
              <LocalDraftBadge
                hasDraft={rsvDraft.hasDraft}
                lastSavedAt={rsvDraft.lastSavedAt}
                onResetDraft={() => {
                  rsvDraft.clearDraft();
                  setRsvPartId('');
                  setRsvQty(1);
                  setRsvUntuk('');
                  setRsvNotes('');
                }}
                compact
              />
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Sparepart *</label>
                <SearchableSelect
                  value={rsvPartId}
                  recentKey="sparepart"
                  placeholder="-- Pilih Sparepart --"
                  searchPlaceholder="Cari kode, nama, rak, atau SKU..."
                  onChange={(val) => setRsvPartId(val)}
                  required
                  options={[
                    { value: '', label: '-- Pilih Sparepart --' },
                    ...spareparts
                      .filter((p) => (p.status || 'Aktif') === 'Aktif' && Number(p.current_stock || 0) - Number(p.stok_reservasi || 0) > 0)
                      .map((p) => buildSparepartOption(p, { useAvailableStock: true })),
                  ]}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Qty Reservasi *</label>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={rsvQty}
                    onChange={(e) => setRsvQty(Number(e.target.value))}
                    className={`luxury-input w-full rounded-xl px-3 py-2 text-xs tabular-nums ${
                      rsvGuard.warningMessage ? 'border-red-500/70 dark:border-red-500/60' : ''
                    }`}
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Satuan</label>
                  <div className="luxury-input w-full rounded-xl px-3 py-2 text-xs text-center font-medium text-[#0f172a] dark:text-[#f8fafc] bg-slate-50 dark:bg-[#0b1220]">
                    {rsvPickedSp?.unit || '-'}
                  </div>
                </div>
              </div>
              {rsvGuard.warningMessage && (
                <p className="text-[11px] font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 border border-red-300 dark:border-red-500/40 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5 tabular-nums">
                  <FlaticonIcon name="triangle-warning" variant="sr" size="xs" className="shrink-0" />
                  <span>{rsvGuard.warningMessage}</span>
                </p>
              )}
              {rsvPickedSp && !rsvGuard.warningMessage && (
                <p className="text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
                  Stok tersedia: <strong className="text-emerald-700 dark:text-emerald-300">{formatNumberId(rsvGuard.remainingBase, 2)} {rsvGuard.baseUnit}</strong>
                </p>
              )}
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Untuk (No. WO / Mesin / PM)</label>
                <input
                  type="text"
                  value={rsvUntuk}
                  onChange={(e) => setRsvUntuk(e.target.value)}
                  placeholder="Mis. Overhaul Chiller 1 / PM Bulanan"
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Keterangan</label>
                <input
                  type="text"
                  value={rsvNotes}
                  onChange={(e) => setRsvNotes(e.target.value)}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </form>
          </DraggableModal>
        );
      })()}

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
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#475569] dark:text-slate-400 tabular-nums">
              Terisi: <strong className="text-amber-800 dark:text-amber-300">{filledOpnameItems.length}</strong> item
            </span>
            <LocalDraftBadge
              hasDraft={opnameDraft.hasDraft}
              lastSavedAt={opnameDraft.lastSavedAt}
              onResetDraft={() => {
                opnameDraft.clearDraft();
                setOpAuditName('');
                setOpAuditNotes('');
                setOpFisikMap({});
                setOpCatatanMap({});
                setTabDirty(parentTab.id, false);
              }}
              compact
            />
          </div>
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
              <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Nama Sesi Audit *</label>
              <input
                type="text"
                value={opAuditName}
                onChange={(e) => setOpAuditName(e.target.value)}
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Tanggal Audit</label>
              <input
                type="date"
                value={opAuditDate}
                onChange={(e) => setOpAuditDate(e.target.value)}
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Keterangan</label>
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
            <SearchableSelect
              value={opCatFilter}
              onChange={(val) => setOpCatFilter(val)}
              className="luxury-input rounded-xl px-3 py-2 text-xs"
            >
              <option value="all">Semua Kategori</option>
              {categories.map((c) => (
                <option key={c.id} value={c.kategori}>
                  {c.kategori}
                </option>
              ))}
            </SearchableSelect>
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
                  className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs"
                >
                  <div className="sm:col-span-5 min-w-0">
                    <p className="font-medium text-[#0f172a] dark:text-[#f8fafc] truncate">{p.part_name}</p>
                    <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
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
                      <span className="text-slate-500 dark:text-slate-400">-</span>
                    ) : (
                      <span
                        className={
                          diff === 0 ? 'text-emerald-700 dark:text-emerald-300' : diff < 0 ? 'text-red-700 dark:text-red-300 font-semibold' : 'text-amber-800 dark:text-amber-300 font-semibold'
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
              <p className="text-[11px] text-[#475569] dark:text-slate-400 text-center py-2">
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
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-emerald-500/25 p-3">
                <span className="text-[#475569] dark:text-slate-400 block">Sesuai</span>
                <span className="text-base font-semibold text-emerald-700 dark:text-emerald-300">{selectedOpname.jumlah_sesuai}</span>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-red-500/25 p-3">
                <span className="text-[#475569] dark:text-slate-400 block">Kurang</span>
                <span className="text-base font-semibold text-red-700 dark:text-red-300">{selectedOpname.jumlah_kurang}</span>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-amber-500/25 p-3">
                <span className="text-[#475569] dark:text-slate-400 block">Lebih</span>
                <span className="text-base font-semibold text-amber-800 dark:text-amber-300">{selectedOpname.jumlah_lebih}</span>
              </div>
            </div>

            <div className="space-y-2">
              {(selectedOpname.items || []).map((it) => (
                <div
                  key={it.id}
                  className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{it.part_name}</p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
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
              className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex items-center justify-between gap-2 text-xs"
            >
              <div>
                <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{t.master_spareparts?.part_name || '-'}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {formatDateId(t.tanggal_transaksi)} • Dok: {t.doc_no || '-'} • {t.area_mesin || '-'}
                </p>
              </div>
              <span className="font-mono font-semibold text-red-700 dark:text-red-300 tabular-nums">
                -{formatQty(t.keluar)} {t.master_spareparts?.unit || ''}
              </span>
            </div>
          ))}
        </div>
      </DraggableModal>
      {/* MODAL 5: PENGATURAN EKSPOR & CETAK REKAPITULASI STOK */}
      <StockRekapExportModal
        open={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        initialFilters={{
          periodMode: stockPeriodMode,
          weeklyAnchorDate: stockWeeklyAnchor,
          monthNum: stockMonthNum,
          monthYear: stockMonthYear,
          customStartDate: stockCustomStart,
          customEndDate: stockCustomEnd,
          selectedCategories: stockSelectedCats,
          conditionFilter: stockConditionFilter,
        }}
        availableCategories={availableCategoryNames}
        onOpenPrintPreview={(opts) => setPrintPreviewOptions(opts)}
        onExportDone={(msg) => setFeedback({ type: 'ok', text: msg })}
      />

      {/* MODAL 6: PRATINJAU CETAK A4 LANDSCAPE REKAPITULASI STOK */}
      <StockRekapPrintModal
        open={Boolean(printPreviewOptions)}
        onClose={() => setPrintPreviewOptions(null)}
        options={printPreviewOptions}
      />
    </div>
  );
};
