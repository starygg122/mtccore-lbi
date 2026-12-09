import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { canApproveGudang, isOperationalRole } from '../../lib/rbac';
import { useSpareparts, type Sparepart } from '../../hooks/useCmmsQueries';
import { useGudangkuSettings, useUomUnits, useVendors } from '../../hooks/useMasterDatabaseQueries';
import {
  useApprovePR,
  useCancelPR,
  useClosePO,
  useCorrectRO,
  useCreatePO,
  useCreatePR,
  useDeletePR,
  usePurchaseOrders,
  usePurchaseRequests,
  useReceiveRO,
  useReceivingOrders,
  type GudangJenis,
  type PurchaseOrder,
  type PurchaseRequest,
  type PurchaseRequestItem,
  type ReceivingOrderItem,
} from '../../hooks/useGudangkuQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge, type MierukaStatusTone } from '../../components/ui/StatusBadge';
import { DocNumberSegmentedInput } from '../../components/ui/DocNumberSegmentedInput';
import {
  createDefaultDocParts,
  formatSegmentedDocNumber,
  type DocNumberParts,
} from '../../lib/docNumberUtils';
import {
  exportRowsToExcel,
  formatDateId,
  formatQty,
  formatRupiah,
} from '../../lib/accurateParser';
import {
  convertQtyToBase,
  formatNumberId,
  getSparepartUomOptions,
  resolveSparepartUomOption,
} from '../../lib/uomUtils';

interface Props {
  parentTab: WorkspaceTab;
}

type PurchasingSection = 'pr' | 'po_ro' | 'history';

const JENIS_OPTIONS: GudangJenis[] = ['Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project'];
const TYPE_OPTIONS = ['Rutin', 'Urgent', 'Project', 'Perbaikan', 'Consumable'] as const;

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function prStatusTone(status: PurchaseRequest['status']): MierukaStatusTone {
  if (status === 'Selesai PO') return 'normal';
  if (status === 'Sebagian PO') return 'waspada';
  if (status === 'Menunggu acc') return 'waspada';
  if (status === 'Dibatalkan') return 'kritis';
  return 'info';
}

function prStatusLabel(status: PurchaseRequest['status']): string {
  if (status === 'Menunggu acc') return 'Menunggu No. PR';
  if (status === 'Menunggu PO') return 'Open';
  if (status === 'Sebagian PO') return 'Partial PO';
  if (status === 'Selesai PO') return 'Full PO';
  return status;
}

function poStatusTone(status: PurchaseOrder['status']): MierukaStatusTone {
  if (status === 'Diterima') return 'normal';
  if (status === 'Sebagian') return 'waspada';
  if (status === 'Ditutup') return 'neutral';
  return 'info';
}

/**
 * Menampilkan kode dokumen PR sesuai aturan:
 * Jika sudah memiliki Nomor PR resmi (`PR-YYYY/MM/0000`), kode `REQ-` disembunyikan.
 */
function displayPrCode(pr: Pick<PurchaseRequest, 'nomor_pr' | 'req_code'>): string {
  return pr.nomor_pr?.trim() ? pr.nomor_pr.trim() : pr.req_code;
}

interface PrDraftLine {
  key: string;
  query: string;
  sparepart_id: string;
  part_code: string;
  kategori: string;
  nama_barang: string;
  jenis: GudangJenis;
  tipe_item: string;
  qty: string;
  satuan: string;
  uom_id: string;
  stok_tersedia: number | null;
  keterangan: string;
}

interface PoDraftLine {
  key: string;
  pr_item_id: string | null;
  nomor_pr: string;
  sparepart_id: string;
  part_code: string;
  nama_barang: string;
  jenis: GudangJenis;
  satuan: string;
  uom_id: string;
  qty: number;
  max_qty?: number;
  max_base_qty?: number;
  pr_unit?: string;
  harga_satuan: number;
  diskon: number;
}

function createEmptyPrLines(count = 3): PrDraftLine[] {
  const base = Date.now();
  return Array.from({ length: count }, (_, idx) => ({
    key: `prl-${base}-${idx}`,
    query: '',
    sparepart_id: '',
    part_code: '',
    kategori: '',
    nama_barang: '',
    jenis: 'Sparepart',
    tipe_item: 'Rutin',
    qty: '',
    satuan: 'pcs',
    uom_id: '',
    stok_tersedia: null,
    keterangan: '',
  }));
}

export const GudangkuPurchasingModule: React.FC<Props> = ({ parentTab }) => {
  const { currentUser, setTabDirty } = useTabStore();
  const canOperate = isOperationalRole(currentUser?.role);
  const canApprove = canApproveGudang(currentUser?.role);

  const [section, setSection] = useState<PurchasingSection>('pr');
  const [secCollapsed, setSecCollapsed] = useState(false);

  // Filters
  const [prSearch, setPrSearch] = useState('');
  const [prStatusFilter, setPrStatusFilter] = useState<string>('all');
  const [poSearch, setPoSearch] = useState('');
  const [poStatusFilter, setPoStatusFilter] = useState<string>('all');
  const [histSearch, setHistSearch] = useState('');
  const [histJenisFilter, setHistJenisFilter] = useState<string>('all');

  // Floating top toast notification (auto-dismiss)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!feedback) return;
    const durationMs = feedback.type === 'ok' ? 4000 : 6000;
    const timer = window.setTimeout(() => {
      setFeedback(null);
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  // Queries
  const { data: spareparts = [] } = useSpareparts();
  const { data: vendors = [] } = useVendors();
  const { data: uoms = [] } = useUomUnits();
  const { data: gdkSettings = [] } = useGudangkuSettings();
  const { data: prs = [], isLoading: loadingPr } = usePurchaseRequests(300);
  const { data: pos = [], isLoading: loadingPo } = usePurchaseOrders(300);
  const { data: ros = [] } = useReceivingOrders(300);

  // Mutations
  const createPr = useCreatePR();
  const approvePr = useApprovePR();
  const cancelPr = useCancelPR();
  const deletePr = useDeletePR();
  const createPo = useCreatePO();
  const closePo = useClosePO();
  const receiveRo = useReceiveRO();
  const correctRo = useCorrectRO();

  const defaultPpnPct = useMemo(() => {
    const row = gdkSettings.find((s) => s.key === 'GDK_PPN_DEFAULT');
    const n = Number(row?.value ?? 11);
    return Number.isFinite(n) && n >= 0 ? n : 11;
  }, [gdkSettings]);

  // --- INLINE COMPACT FORM PR (Tanpa Drawer Samping, Tanpa Harga Estimasi) ---
  const [prDate, setPrDate] = useState(() => todayIso());
  const [prDiajukanOleh, setPrDiajukanOleh] = useState(() => currentUser?.full_name || '');
  const [prProyek, setPrProyek] = useState('');
  const [prLines, setPrLines] = useState<PrDraftLine[]>(() => createEmptyPrLines(3));
  const [activeSuggest, setActiveSuggest] = useState<{
    key: string;
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const openSuggestFor = (key: string) => {
    const el = inputRefs.current[key];
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setActiveSuggest({
      key,
      top: rect.bottom + 4,
      left: rect.left,
      width: Math.max(rect.width, 320),
    });
  };

  // Inline ACC PR state per pending REQ
  const [inlinePrPartsMap, setInlinePrPartsMap] = useState<Record<string, DocNumberParts>>({});
  const [inlinePrDateMap, setInlinePrDateMap] = useState<Record<string, string>>({});

  // --- Drawer States: Detail / ACC / Batal / Hapus PR ---
  const [selectedPrId, setSelectedPrId] = useState<string | null>(null);
  const selectedPr = useMemo(() => prs.find((p) => p.id === selectedPrId) || null, [prs, selectedPrId]);
  const [accDocParts, setAccDocParts] = useState<DocNumberParts>(() => createDefaultDocParts());
  const [accTglPr, setAccTglPr] = useState(() => todayIso());
  const [cancelReason, setCancelReason] = useState('');

  // --- Drawer States: Create PO (Harga baru masuk di sini!) ---
  const [isPoFormOpen, setIsPoFormOpen] = useState(false);
  const [poSourcePrId, setPoSourcePrId] = useState<string | null>(null);
  const [histViewMode, setHistViewMode] = useState<'pr_tracker' | 'po_lines'>('pr_tracker');
  const [poDocParts, setPoDocParts] = useState<DocNumberParts>(() => createDefaultDocParts());
  const [poDate, setPoDate] = useState(() => todayIso());
  const [poEstTiba, setPoEstTiba] = useState('');
  const [poVendorId, setPoVendorId] = useState('');
  const [poPpnEnabled, setPoPpnEnabled] = useState(true);
  const [poPpnPct, setPoPpnPct] = useState<number>(11);
  const [poNomorPa, setPoNomorPa] = useState('');
  const [poTglPa, setPoTglPa] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<PoDraftLine[]>([]);

  // --- Drawer States: Detail PO + Receive RO + Correct RO ---
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);
  const selectedPo = useMemo(() => pos.find((p) => p.id === selectedPoId) || null, [pos, selectedPoId]);
  const [roFormOpen, setRoFormOpen] = useState(false);
  const [roDocParts, setRoDocParts] = useState<DocNumberParts>(() => createDefaultDocParts());
  const [roDate, setRoDate] = useState(() => todayIso());
  const [roNotes, setRoNotes] = useState('');
  const [roQtyMap, setRoQtyMap] = useState<Record<string, number>>({});
  const [roUomMap, setRoUomMap] = useState<Record<string, { satuan: string; uom_id: string | null }>>({});
  const [closePoReason, setClosePoReason] = useState('');
  const [correctingRoItem, setCorrectingRoItem] = useState<ReceivingOrderItem | null>(null);
  const [correctNewQty, setCorrectNewQty] = useState<number>(0);
  const [correctReason, setCorrectReason] = useState('');

  const activeSpareparts = useMemo(
    () => spareparts.filter((s) => (s.status || 'Aktif') === 'Aktif'),
    [spareparts]
  );

  // Sparepart suggestion matcher untuk baris autocomplete
  const getSuggestions = (q: string): Sparepart[] => {
    const clean = q.trim().toLowerCase();
    if (!clean) return activeSpareparts.slice(0, 8);
    return activeSpareparts
      .filter(
        (s) =>
          s.part_code.toLowerCase().includes(clean) ||
          s.part_name.toLowerCase().includes(clean) ||
          (s.kode_sku_accurate || '').toLowerCase().includes(clean) ||
          (s.id_item || '').toLowerCase().includes(clean)
      )
      .slice(0, 8);
  };

  const updatePrLine = (key: string, patch: Partial<PrDraftLine>) => {
    setPrLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setTabDirty(parentTab.id, true);
  };

  const selectSparepartForPrLine = (key: string, sp: Sparepart) => {
    const avail = Number(sp.current_stock || 0) - Number(sp.stok_reservasi || 0);
    updatePrLine(key, {
      query: sp.part_name,
      sparepart_id: sp.id,
      part_code: sp.part_code,
      kategori: sp.category || '',
      nama_barang: sp.part_name,
      jenis: (sp.jenis as GudangJenis) || 'Sparepart',
      satuan: sp.unit || 'pcs',
      uom_id: sp.base_uom_id || '',
      stok_tersedia: avail,
    });
    setActiveSuggest(null);
  };

  const handleSubmitInlinePr = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const validLines = prLines.filter((l) => (l.nama_barang.trim() || l.query.trim()) && Number(l.qty) > 0);
    if (validLines.length === 0) {
      setFeedback({ type: 'err', text: 'Isi minimal 1 baris barang (nama barang & qty > 0).' });
      return;
    }
    try {
      const res = await createPr.mutateAsync({
        tgl_pengajuan: prDate,
        diajukan_oleh: prDiajukanOleh.trim() || currentUser?.full_name || '',
        proyek: prProyek.trim(),
        keterangan: '',
        items: validLines.map((l) => ({
          sparepart_id: l.sparepart_id || null,
          part_code: l.part_code,
          nama_barang: (l.nama_barang || l.query).trim(),
          jenis: l.jenis,
          tipe_item: l.tipe_item || 'Rutin',
          qty: Number(l.qty),
          satuan: l.satuan || 'pcs',
          uom_id: l.uom_id || null,
          harga_estimasi: 0,
          keterangan: l.keterangan.trim(),
        })),
      });
      setPrLines(createEmptyPrLines(3));
      setPrProyek('');
      setTabDirty(parentTab.id, false);
      setFeedback({
        type: 'ok',
        text: `Pengajuan ${res.req_code} tersimpan (${res.item_count} baris). Menunggu pengisian Nomor PR.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal menyimpan pengajuan PR.' });
    }
  };

  const getInlinePrParts = (prId: string, fallbackDate: string): DocNumberParts =>
    inlinePrPartsMap[prId] || createDefaultDocParts(fallbackDate);

  const handleInlineApprovePr = async (pr: PurchaseRequest) => {
    setFeedback(null);
    const parts = getInlinePrParts(pr.id, todayIso());
    const formattedNo = formatSegmentedDocNumber('PR', parts);
    if (!formattedNo) {
      setFeedback({ type: 'err', text: 'Isi nomor urut PR terlebih dahulu (mis. 0001).' });
      return;
    }
    try {
      await approvePr.mutateAsync({
        pr_id: pr.id,
        nomor_pr: formattedNo,
        tgl_pr_acc: inlinePrDateMap[pr.id] || todayIso(),
      });
      setInlinePrPartsMap((prev) => {
        const next = { ...prev };
        delete next[pr.id];
        return next;
      });
      setFeedback({
        type: 'ok',
        text: `Nomor ${formattedNo} berhasil disimpan. Pengajuan siap diproses ke PO (masukkan harga saat buat PO).`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal menyimpan Nomor PR.' });
    }
  };

  const handleApprovePrFromDrawer = async () => {
    if (!selectedPr) return;
    setFeedback(null);
    const formattedNo = formatSegmentedDocNumber('PR', accDocParts);
    if (!formattedNo) {
      setFeedback({ type: 'err', text: 'Nomor urut PR wajib diisi.' });
      return;
    }
    try {
      await approvePr.mutateAsync({
        pr_id: selectedPr.id,
        nomor_pr: formattedNo,
        tgl_pr_acc: accTglPr,
      });
      setAccDocParts(createDefaultDocParts());
      setFeedback({ type: 'ok', text: `Nomor ${formattedNo} berhasil disimpan (Menunggu PO).` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal ACC PR.' });
    }
  };

  const handleDeletePr = async (pr: PurchaseRequest) => {
    const label = displayPrCode(pr);
    const ok = window.confirm(
      `Hapus permanen ${label}? Nomor urut REQ akan otomatis mengikuti sisa data yang aktif.`
    );
    if (!ok) return;
    setFeedback(null);
    try {
      await deletePr.mutateAsync(pr.id);
      if (selectedPrId === pr.id) setSelectedPrId(null);
      setFeedback({
        type: 'ok',
        text: `${label} berhasil dihapus. Nomor urut REQ otomatis menyesuaikan.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal menghapus PR.' });
    }
  };

  const handleCancelPr = async () => {
    if (!selectedPr) return;
    setFeedback(null);
    try {
      await cancelPr.mutateAsync({ pr_id: selectedPr.id, alasan_batal: cancelReason.trim() });
      setCancelReason('');
      setFeedback({ type: 'ok', text: `${displayPrCode(selectedPr)} berhasil dibatalkan.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal membatalkan PR.' });
    }
  };

  // --- PO helpers ---
  const openCreatePoFromPr = (pr?: PurchaseRequest) => {
    const today = todayIso();
    setPoDate(today);
    setPoDocParts(createDefaultDocParts(today));
    setPoEstTiba('');
    setPoVendorId('');
    setPoPpnEnabled(true);
    setPoPpnPct(defaultPpnPct);
    setPoNomorPa('');
    setPoTglPa('');
    setPoNotes(pr ? `Konversi dari ${displayPrCode(pr)}` : '');

    if (pr) {
      const openItems = pr.items.filter((i) => !i.batal && Number(i.qty) - Number(i.qty_po) > 0);
      if (openItems.length === 0) {
        setFeedback({ type: 'err', text: `Seluruh item pada ${displayPrCode(pr)} sudah berstatus Full PO.` });
        return;
      }
      setPoSourcePrId(pr.id);
      setPoLines(
        openItems.map((i: PurchaseRequestItem) => {
          const remain = Math.max(0, Number(i.qty) - Number(i.qty_po));
          const sp = spareparts.find((s) => s.id === i.sparepart_id);
          const prOpt = sp ? resolveSparepartUomOption(sp, i.uom_id, i.satuan) : null;
          const prFactor = Number(i.conversion_factor || prOpt?.conversion_factor || 1);
          const basePrice = sp ? Number(sp.harga_po_terakhir || sp.unit_price || 0) : 0;
          return {
            key: `pol-${i.id}`,
            pr_item_id: i.id,
            nomor_pr: displayPrCode(pr),
            sparepart_id: i.sparepart_id || '',
            part_code: i.part_code || '',
            nama_barang: i.nama_barang,
            jenis: i.jenis || 'Sparepart',
            satuan: prOpt?.kode_satuan || i.satuan || 'pcs',
            uom_id: prOpt?.uom_id || i.uom_id || '',
            qty: remain,
            max_qty: remain,
            max_base_qty: convertQtyToBase(remain, prFactor),
            pr_unit: i.satuan || 'pcs',
            // Harga diisi saat membuat PO (default dari harga dasar × faktor satuan)
            harga_satuan: Math.round(basePrice * prFactor * 100) / 100,
            diskon: 0,
          };
        })
      );
      setSelectedPrId(null);
      setSection('po_ro');
    } else {
      setPoSourcePrId(null);
      setPoLines([
        {
          key: `pol-${Date.now()}`,
          pr_item_id: null,
          nomor_pr: '',
          sparepart_id: '',
          part_code: '',
          nama_barang: '',
          jenis: 'Sparepart',
          satuan: 'pcs',
          uom_id: '',
          qty: 1,
          harga_satuan: 0,
          diskon: 0,
        },
      ]);
    }
    setIsPoFormOpen(true);
    setTabDirty(parentTab.id, true);
  };

  const openReceiveRoPanel = (po: PurchaseOrder) => {
    const today = todayIso();
    const initialQty: Record<string, number> = {};
    const initialUom: Record<string, { satuan: string; uom_id: string | null }> = {};
    po.items.forEach((it) => {
      if (!it.ditutup && Number(it.sisa_qty) > 0) {
        initialQty[it.id] = Number(it.sisa_qty);
        initialUom[it.id] = { satuan: it.satuan || 'pcs', uom_id: it.uom_id || null };
      }
    });
    setRoQtyMap(initialQty);
    setRoUomMap(initialUom);
    setRoDate(today);
    setRoDocParts(createDefaultDocParts(today));
    setRoNotes('');
    setRoFormOpen(true);
  };

  const poTotals = useMemo(() => {
    let sub = 0;
    let ppn = 0;
    for (const l of poLines) {
      const lineSub = Math.max(0, Number(l.qty || 0) * Number(l.harga_satuan || 0) - Number(l.diskon || 0));
      const linePpn = poPpnEnabled ? Math.round(lineSub * (Number(poPpnPct || 0) / 100) * 100) / 100 : 0;
      sub += lineSub;
      ppn += linePpn;
    }
    return { sub, ppn, total: sub + ppn };
  }, [poLines, poPpnEnabled, poPpnPct]);

  const handleSubmitPo = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const formattedPoNo = formatSegmentedDocNumber('PO', poDocParts);
    const vendor = vendors.find((v) => v.id === poVendorId);
    const validLines = poLines.filter((l) => l.nama_barang.trim() && l.qty > 0);
    if (!formattedPoNo || !vendor || validLines.length === 0) {
      setFeedback({ type: 'err', text: 'Nomor PO, Vendor, dan minimal 1 baris barang wajib diisi.' });
      return;
    }
    const overQtyLine = validLines.find((l) => {
      if (l.max_base_qty !== undefined && l.sparepart_id) {
        const sp = spareparts.find((s) => s.id === l.sparepart_id);
        const opt = resolveSparepartUomOption(sp, l.uom_id, l.satuan);
        const qtyBase = convertQtyToBase(Number(l.qty), opt?.conversion_factor || 1);
        return qtyBase > l.max_base_qty + 0.0001;
      }
      return l.max_qty !== undefined && Number(l.qty) > l.max_qty + 0.0001;
    });
    if (overQtyLine) {
      setFeedback({
        type: 'err',
        text: `Qty "${overQtyLine.nama_barang}" (${formatQty(overQtyLine.qty)} ${overQtyLine.satuan}) melebihi sisa qty PR.`,
      });
      return;
    }
    try {
      const res = await createPo.mutateAsync({
        nomor_po: formattedPoNo,
        tgl_po: poDate,
        est_tiba: poEstTiba || null,
        vendor_id: vendor.id,
        penyedia: vendor.nama_vendor,
        ppn_enabled: poPpnEnabled,
        ppn_pct: Number(poPpnPct || 0),
        nomor_pa: poNomorPa.trim(),
        tgl_pa: poTglPa || null,
        keterangan: poNotes.trim(),
        items: validLines.map((l) => ({
          pr_item_id: l.pr_item_id,
          nomor_pr: l.nomor_pr,
          sparepart_id: l.sparepart_id || null,
          part_code: l.part_code,
          nama_barang: l.nama_barang.trim(),
          jenis: l.jenis,
          satuan: l.satuan || 'pcs',
          uom_id: l.uom_id || null,
          qty: Number(l.qty),
          harga_satuan: Number(l.harga_satuan || 0),
          diskon: Number(l.diskon || 0),
          lacak_terima: true,
        })),
      });
      setIsPoFormOpen(false);
      setTabDirty(parentTab.id, false);
      setFeedback({ type: 'ok', text: `PO ${res.nomor_po} berhasil dibuat (${formatRupiah(res.total)}).` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal membuat PO.' });
    }
  };

  const handleSubmitRo = async () => {
    if (!selectedPo) return;
    setFeedback(null);
    const formattedRoNo = formatSegmentedDocNumber('RO', roDocParts);
    const items = Object.entries(roQtyMap)
      .filter(([, q]) => Number(q) > 0)
      .map(([po_item_id, qty_diterima]) => ({
        po_item_id,
        qty_diterima: Number(qty_diterima),
        satuan: roUomMap[po_item_id]?.satuan,
        uom_id: roUomMap[po_item_id]?.uom_id || null,
      }));
    if (items.length === 0) {
      setFeedback({ type: 'err', text: 'Isi minimal 1 item dengan Qty Diterima > 0.' });
      return;
    }
    try {
      const res = await receiveRo.mutateAsync({
        po_id: selectedPo.id,
        nomor_ro: formattedRoNo, // Jika kosong, RPC auto-generate RO-YYYY/MM/NNNN
        tgl_ro: roDate,
        keterangan: roNotes.trim(),
        items,
      });
      setRoFormOpen(false);
      setFeedback({
        type: 'ok',
        text: `RO ${res.nomor_ro} tersimpan (${res.received_lines} baris diterima • ${res.stock_updated_lines ?? res.received_lines} stok Master Sparepart & mutasi penyesuaian otomatis bertambah).`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memproses RO.' });
    }
  };

  const handleClosePo = async () => {
    if (!selectedPo) return;
    setFeedback(null);
    try {
      await closePo.mutateAsync({ po_id: selectedPo.id, alasan_tutup: closePoReason.trim() });
      setClosePoReason('');
      setFeedback({ type: 'ok', text: `PO ${selectedPo.nomor_po} berhasil ditutup.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal menutup PO.' });
    }
  };

  const handleCorrectRo = async () => {
    if (!correctingRoItem) return;
    setFeedback(null);
    try {
      await correctRo.mutateAsync({
        ro_item_id: correctingRoItem.id,
        new_qty: Number(correctNewQty),
        alasan: correctReason.trim(),
      });
      setCorrectingRoItem(null);
      setCorrectReason('');
      setFeedback({
        type: 'ok',
        text: `Koreksi RO ${correctingRoItem.ro_line_code} tersimpan dan stok disesuaikan otomatis.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal mengoreksi RO.' });
    }
  };

  // --- Filtered datasets ---
  const pendingNumberPrs = useMemo(
    () => prs.filter((p) => p.status === 'Menunggu acc' && !p.batal),
    [prs]
  );

  const approvedPrs = useMemo(() => {
    const q = prSearch.trim().toLowerCase();
    return prs
      .filter((p) => p.status !== 'Menunggu acc')
      .filter((p) => {
        if (prStatusFilter !== 'all' && p.status !== prStatusFilter) return false;
        if (!q) return true;
        return (
          displayPrCode(p).toLowerCase().includes(q) ||
          p.diajukan_oleh.toLowerCase().includes(q) ||
          p.proyek.toLowerCase().includes(q) ||
          p.items.some((i) => i.nama_barang.toLowerCase().includes(q) || i.part_code.toLowerCase().includes(q))
        );
      });
  }, [prs, prStatusFilter, prSearch]);

  const filteredPos = useMemo(() => {
    const q = poSearch.trim().toLowerCase();
    return pos.filter((p) => {
      if (poStatusFilter !== 'all' && p.status !== poStatusFilter) return false;
      if (!q) return true;
      return (
        p.nomor_po.toLowerCase().includes(q) ||
        p.penyedia.toLowerCase().includes(q) ||
        p.items.some(
          (i) =>
            i.nama_barang.toLowerCase().includes(q) ||
            i.nomor_pr.toLowerCase().includes(q) ||
            i.part_code.toLowerCase().includes(q)
        )
      );
    });
  }, [pos, poStatusFilter, poSearch]);

  // Peta Nomor RO per po_item_id agar History menampilkan PR-YYYY/MM/0000 -> PO-YYYY/MM/0000 -> RO-YYYY/MM/0000
  const roNumbersByPoItem = useMemo(() => {
    const map = new Map<string, string[]>();
    ros.forEach((ro) => {
      ro.items.forEach((it) => {
        const list = map.get(it.po_item_id) || [];
        if (!list.includes(ro.nomor_ro)) list.push(ro.nomor_ro);
        map.set(it.po_item_id, list);
      });
    });
    return map;
  }, [ros]);

  // Peta Split PO / Multi-PO (1 PR -> Banyak PO & RO) untuk Detail PR, Daftar PR, dan Lacak PR
  const linkedPoRoByPrId = useMemo(() => {
    const prIdByPrItemId = new Map<string, string>();
    prs.forEach((pr) => {
      pr.items.forEach((it) => prIdByPrItemId.set(it.id, pr.id));
    });

    const rosByPoId = new Map<string, typeof ros>();
    ros.forEach((ro) => {
      const arr = rosByPoId.get(ro.po_id) || [];
      arr.push(ro);
      rosByPoId.set(ro.po_id, arr);
    });

    const map = new Map<
      string,
      Array<{
        po: PurchaseOrder;
        linkedItems: PurchaseOrder['items'];
        ros: typeof ros;
      }>
    >();

    pos.forEach((po) => {
      const touchedPrIds = new Set<string>();
      if (po.pr_id) touchedPrIds.add(po.pr_id);
      po.items.forEach((poi) => {
        if (poi.pr_item_id) {
          const pid = prIdByPrItemId.get(poi.pr_item_id);
          if (pid) touchedPrIds.add(pid);
        }
      });

      touchedPrIds.forEach((pid) => {
        const list = map.get(pid) || [];
        const linkedItems = po.items.filter(
          (poi) => (poi.pr_item_id && prIdByPrItemId.get(poi.pr_item_id) === pid) || po.pr_id === pid
        );
        list.push({
          po,
          linkedItems,
          ros: rosByPoId.get(po.id) || [],
        });
        map.set(pid, list);
      });
    });

    return map;
  }, [prs, pos, ros]);

  // Item sisa dari PR asal yang sempat dikeluarkan dari draft PO (bisa dikembalikan ke draft sebelum simpan)
  const excludedPrItemsForDraftPo = useMemo(() => {
    if (!poSourcePrId) return [];
    const pr = prs.find((p) => p.id === poSourcePrId);
    if (!pr) return [];
    const activePrItemIds = new Set(poLines.map((l) => l.pr_item_id).filter(Boolean));
    return pr.items.filter(
      (it) => !it.batal && Number(it.qty) - Number(it.qty_po) > 0 && !activePrItemIds.has(it.id)
    );
  }, [poSourcePrId, prs, poLines]);

  const prTrackerRows = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return prs
      .filter((pr) => pr.status !== 'Menunggu acc')
      .map((pr) => {
        const linked = linkedPoRoByPrId.get(pr.id) || [];
        const poNums = linked.map((x) => x.po.nomor_po);
        const roNums = Array.from(new Set(linked.flatMap((x) => x.ros.map((r) => r.nomor_ro))));
        const totPrQty = pr.items.reduce((s, i) => s + Number(i.qty || 0), 0);
        const totPoQty = pr.items.reduce((s, i) => s + Number(i.qty_po || 0), 0);
        const totRoQty = linked.reduce(
          (s, x) => s + x.linkedItems.reduce((a, b) => a + Number(b.qty_diterima || 0), 0),
          0
        );
        const totalPoValue = linked.reduce((s, x) => s + Number(x.po.total || 0), 0);
        return {
          pr,
          prCode: displayPrCode(pr),
          poCount: poNums.length,
          poNumsText: poNums.length > 0 ? poNums.join(', ') : 'Belum ada PO',
          roNumsText: roNums.length > 0 ? roNums.join(', ') : '-',
          totPrQty,
          totPoQty,
          sisaBelumPo: Math.max(0, totPrQty - totPoQty),
          totRoQty,
          totalPoValue,
        };
      })
      .filter((row) => {
        if (histJenisFilter !== 'all' && !row.pr.items.some((i) => i.jenis === histJenisFilter)) {
          return false;
        }
        if (!q) return true;
        return (
          row.prCode.toLowerCase().includes(q) ||
          row.poNumsText.toLowerCase().includes(q) ||
          row.roNumsText.toLowerCase().includes(q) ||
          row.pr.diajukan_oleh.toLowerCase().includes(q) ||
          row.pr.items.some((i) => i.nama_barang.toLowerCase().includes(q))
        );
      });
  }, [prs, linkedPoRoByPrId, histJenisFilter, histSearch]);

  const historyRows = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    const flat = pos.flatMap((po) =>
      po.items.map((item) => {
        const roList = roNumbersByPoItem.get(item.id) || [];
        return {
          id: item.id,
          poId: po.id,
          poLineCode: item.po_line_code,
          nomorPr: item.nomor_pr || '-',
          nomorPo: po.nomor_po,
          nomorRoText: roList.length > 0 ? roList.join(', ') : '-',
          tglPo: po.tgl_po,
          estTiba: po.est_tiba,
          penyedia: po.penyedia,
          partCode: item.part_code || '-',
          namaBarang: item.nama_barang,
          jenis: item.jenis,
          satuan: item.satuan,
          qty: Number(item.qty),
          qtyDiterima: Number(item.qty_diterima),
          sisaQty: Number(item.sisa_qty),
          hargaSatuan: Number(item.harga_satuan),
          total: Number(item.total),
          durasiPrPo: item.durasi_pr_ke_po,
          durasiPoRo: item.durasi_po_ke_ro,
          statusTerima: item.status_terima,
        };
      })
    );
    return flat.filter((r) => {
      if (histJenisFilter !== 'all' && r.jenis !== histJenisFilter) return false;
      if (!q) return true;
      return (
        r.nomorPo.toLowerCase().includes(q) ||
        r.nomorPr.toLowerCase().includes(q) ||
        r.nomorRoText.toLowerCase().includes(q) ||
        r.penyedia.toLowerCase().includes(q) ||
        r.namaBarang.toLowerCase().includes(q) ||
        r.partCode.toLowerCase().includes(q)
      );
    });
  }, [pos, roNumbersByPoItem, histJenisFilter, histSearch]);

  const relatedRosForSelectedPo = useMemo(() => {
    if (!selectedPo) return [];
    return ros.filter((r) => r.po_id === selectedPo.id);
  }, [ros, selectedPo]);

  const openPoCount = pos.filter((p) => p.status === 'Belum diterima' || p.status === 'Sebagian').length;

  const secItems: SecBarItem[] = [
    {
      id: 'pr',
      label: 'PR',
      description: 'Input PR & Nomor PR',
      icon: 'memo-pad',
      badge: pendingNumberPrs.length,
      badgeTone: pendingNumberPrs.length > 0 ? 'waspada' : 'neutral',
    },
    {
      id: 'po_ro',
      label: 'PO & RO',
      description: 'Harga PO & terima stok',
      icon: 'shopping-cart',
      badge: openPoCount,
      badgeTone: openPoCount > 0 ? 'gold' : 'normal',
    },
    {
      id: 'history',
      label: 'History',
      description: 'Lacak PR -> PO -> RO',
      icon: 'time-past',
      badge: historyRows.length,
      badgeTone: 'neutral',
    },
  ];

  // Kolom Daftar PR Aktif (tanpa kolom Harga Estimasi; kode REQ disembunyikan bila Nomor PR sudah terisi)
  const approvedPrColumns: VirtualColumn<PurchaseRequest>[] = [
    {
      key: 'code',
      header: 'Nomor PR',
      width: '155px',
      render: (r) => (
        <div>
          <p className="font-mono text-[#F3DC99] font-semibold">{displayPrCode(r)}</p>
          <p className="text-[10px] text-[#71717A]">
            {r.tgl_pr_acc ? `ACC ${formatDateId(r.tgl_pr_acc)}` : formatDateId(r.tgl_pengajuan)}
          </p>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Barang & Pemohon',
      render: (r) => (
        <div>
          <p className="text-[#F8FAFC] font-medium truncate max-w-md">
            {r.items[0]?.nama_barang || '-'}
            {r.items.length > 1 ? ` (+${r.items.length - 1} item)` : ''}
          </p>
          <p className="text-[11px] text-[#71717A]">
            {r.diajukan_oleh}
            {r.proyek ? ` • Proyek: ${r.proyek}` : ''} • {r.items.length} baris
          </p>
        </div>
      ),
    },
    {
      key: 'qty',
      header: 'Progress & PO Terhubung',
      width: '185px',
      render: (r) => {
        const tot = r.items.reduce((s, i) => s + Number(i.qty || 0), 0);
        const done = r.items.reduce((s, i) => s + Number(i.qty_po || 0), 0);
        const linked = linkedPoRoByPrId.get(r.id) || [];
        return (
          <div className="space-y-0.5">
            <p className="font-mono text-[#E4E4E7] tabular-nums">
              PO {formatQty(done)} / {formatQty(tot)}
              {tot - done > 0 ? (
                <span className="text-[#FCD34D] ml-1">(Sisa {formatQty(tot - done)})</span>
              ) : null}
            </p>
            <p className="text-[10px] font-mono text-[#A1A1AA] truncate max-w-[175px]">
              {linked.length > 0
                ? `${linked.length} PO: ${linked.map((x) => x.po.nomor_po).join(', ')}`
                : 'Belum ada PO'}
            </p>
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      width: '120px',
      align: 'center',
      render: (r) => <StatusBadge tone={prStatusTone(r.status)} label={prStatusLabel(r.status)} />,
    },
    {
      key: 'act',
      header: 'Aksi',
      width: '155px',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          {canApprove && (r.status === 'Menunggu PO' || r.status === 'Sebagian PO') && (
            <TactileButton
              variant="gold"
              onClick={() => openCreatePoFromPr(r)}
              className="px-2.5 py-1 text-[11px]"
            >
              {r.status === 'Sebagian PO' ? 'Split PO' : 'Buat PO'}
            </TactileButton>
          )}
          {canApprove && r.status === 'Menunggu PO' && (
            <button
              type="button"
              onClick={() => handleDeletePr(r)}
              title="Hapus PR (reclaim urutan REQ)"
              className="p-1.5 rounded-lg text-[#FCA5A5] hover:bg-red-500/15 cursor-pointer"
            >
              <FlaticonIcon name="trash" size="xs" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const poColumns: VirtualColumn<PurchaseOrder>[] = [
    {
      key: 'no',
      header: 'Nomor PO',
      width: '160px',
      render: (r) => (
        <div>
          <p className="font-mono text-[#F3DC99] font-semibold">{r.nomor_po}</p>
          <p className="text-[11px] text-[#71717A]">{formatDateId(r.tgl_po)}</p>
        </div>
      ),
    },
    {
      key: 'vendor',
      header: 'Vendor / Penyedia',
      render: (r) => (
        <div>
          <p className="text-[#F8FAFC] font-medium">{r.penyedia}</p>
          <p className="text-[11px] text-[#71717A]">
            {r.items.length} baris • Est. Tiba: {formatDateId(r.est_tiba)}
          </p>
        </div>
      ),
    },
    {
      key: 'progress',
      header: 'Progress Terima RO',
      width: '150px',
      render: (r) => {
        const totQty = r.items.reduce((s, i) => s + Number(i.qty || 0), 0);
        const recQty = r.items.reduce((s, i) => s + Number(i.qty_diterima || 0), 0);
        const pct = totQty > 0 ? Math.min(100, Math.round((recQty / totQty) * 100)) : 0;
        return (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#E4E4E7]">
                {formatQty(recQty)} / {formatQty(totQty)}
              </span>
              <span className="text-[#A1A1AA]">{pct}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-500' : pct > 0 ? 'bg-amber-500' : 'bg-[#71717A]'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      },
    },
    {
      key: 'total',
      header: 'Total PO',
      width: '140px',
      align: 'right',
      render: (r) => <span className="font-semibold text-[#F8FAFC]">{formatRupiah(r.total)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      width: '130px',
      align: 'center',
      render: (r) => <StatusBadge tone={poStatusTone(r.status)} label={r.status} />,
    },
  ];

  const handleExportHistory = () => {
    exportRowsToExcel(
      historyRows.map((r) => ({
        'Nomor PR': r.nomorPr,
        'Nomor PO': r.nomorPo,
        'Nomor RO': r.nomorRoText,
        'Tgl PO': formatDateId(r.tglPo),
        'Est. Tiba': formatDateId(r.estTiba),
        Vendor: r.penyedia,
        'Kode Barang': r.partCode,
        'Nama Barang': r.namaBarang,
        Jenis: r.jenis,
        'Qty PO': r.qty,
        'Qty Diterima': r.qtyDiterima,
        'Sisa Qty': r.sisaQty,
        Satuan: r.satuan,
        'Harga Satuan (Rp)': r.hargaSatuan,
        'Total PO (Rp)': r.total,
        'Durasi PR ke PO (Hari)': r.durasiPrPo ?? '',
        'Durasi PO ke RO (Hari)': r.durasiPoRo ?? '',
        'Status Terima': r.statusTerima,
      })),
      'History_Pembelian',
      `History_Pembelian_PR_PO_RO_${todayIso()}.xlsx`
    );
  };

  return (
    <div className="w-full p-3 lg:p-4 flex flex-col lg:flex-row gap-3.5 items-start">
      <SecondarySidebar
        title="Pembelian"
        subtitle="PR -> PO -> RO"
        items={secItems}
        activeItemId={section}
        onSelect={(id) => setSection(id as PurchasingSection)}
        collapsed={secCollapsed}
        onToggleCollapse={() => setSecCollapsed((c) => !c)}
      />

      <div className="flex-1 min-w-0 w-full space-y-3 @container">
        {/* Compact Top Bar */}
        <header className="bg-[#0E1117] rounded-2xl border border-white/[0.08] px-4 py-3 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-sm font-semibold text-[#F8FAFC]">
              {section === 'pr'
                ? 'Input & Daftar Purchase Request (PR)'
                : section === 'po_ro'
                ? 'Purchase Order (PO) & Receiving Order (RO)'
                : 'History Pembelian (PR → PO → RO)'}
            </h1>
            <p className="text-[11px] text-[#A1A1AA]">
              {section === 'pr'
                ? 'Catat barang yang diajukan, isi Nomor PR (PR-YYYY/MM/0000) saat disetujui. Harga baru diisi saat pembuatan PO.'
                : section === 'po_ro'
                ? 'Isi harga satuan & nomor PO (PO-YYYY/MM/0000); penerimaan RO (RO-YYYY/MM/0000) otomatis menambah stok Master Sparepart.'
                : 'Pelacakan lengkap PR-YYYY/MM/0000, PO-YYYY/MM/0000, dan RO-YYYY/MM/0000 beserta nilai & lead time.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {section === 'po_ro' && canApprove && (
              <TactileButton
                variant="gold"
                icon="plus"
                onClick={() => openCreatePoFromPr()}
                className="px-3 py-1.5 text-xs"
              >
                Buat PO Baru
              </TactileButton>
            )}
            {section === 'history' && (
              <TactileButton
                variant="secondary"
                icon="file-excel"
                onClick={handleExportHistory}
                disabled={historyRows.length === 0}
                className="px-3 py-1.5 text-xs"
              >
                Ekspor Excel
              </TactileButton>
            )}
          </div>
        </header>

        {typeof document !== 'undefined' &&
          createPortal(
            <div className="pointer-events-none fixed top-3 inset-x-0 z-[120] flex justify-center px-3">
              <AnimatePresence>
                {feedback && (
                  <motion.div
                    role="status"
                    aria-live="polite"
                    initial={{ opacity: 0, y: -16, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -12, scale: 0.98 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className={`pointer-events-auto max-w-xl w-full sm:w-auto rounded-2xl px-4 py-2.5 text-xs flex items-center justify-between gap-3 border shadow-[var(--shadow-luxury-popover)] backdrop-blur-md ${
                      feedback.type === 'ok'
                        ? 'bg-[#0E1512]/95 border-emerald-500/45 text-emerald-200'
                        : 'bg-[#1A0E11]/95 border-red-500/45 text-red-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FlaticonIcon
                        name={feedback.type === 'ok' ? 'check-circle' : 'triangle-warning'}
                        variant="sr"
                        size="sm"
                        className={feedback.type === 'ok' ? 'text-emerald-400' : 'text-red-400'}
                      />
                      <span className="font-medium leading-snug">{feedback.text}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFeedback(null)}
                      aria-label="Tutup notifikasi"
                      className="text-current opacity-75 hover:opacity-100 cursor-pointer shrink-0 p-0.5 rounded-md hover:bg-white/[0.08]"
                    >
                      <FlaticonIcon name="cross-small" size="sm" />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>,
            document.body
          )}

        {/* ================================================================
            SECTION 1: PR — INLINE COMPACT FORM + MENUNGGU NOMOR PR + DAFTAR PR
           ================================================================ */}
        {section === 'pr' && (
          <div className="space-y-3.5">
            {/* KARTU 1: PR BARU (INLINE RINGKAS, TANPA HARGA ESTIMASI) */}
            {canOperate && (
              <form
                onSubmit={handleSubmitInlinePr}
                className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#F8FAFC]">PR baru</h2>
                    <p className="text-[11px] text-[#71717A]">
                      Pilih barang dari Master Sparepart (ketik kode, SKU, atau nama) atau ketik manual. Harga diisi nanti saat membuat PO.
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-[#A1A1AA] tabular-nums">
                    Total data PR aktif: {prs.length}
                  </span>
                </div>

                {/* 3 Kolom Header Ringkas */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal pengajuan</label>
                    <input
                      type="date"
                      value={prDate}
                      onChange={(e) => setPrDate(e.target.value)}
                      required
                      className="luxury-input w-full rounded-xl px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Diajukan oleh</label>
                    <input
                      type="text"
                      value={prDiajukanOleh}
                      onChange={(e) => setPrDiajukanOleh(e.target.value)}
                      placeholder="nama / bagian"
                      className="luxury-input w-full rounded-xl px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Proyek (opsional)</label>
                    <input
                      type="text"
                      value={prProyek}
                      onChange={(e) => setPrProyek(e.target.value)}
                      placeholder="mis. Overhaul / Sumur"
                      className="luxury-input w-full rounded-xl px-3 py-1.5 text-xs"
                    />
                  </div>
                </div>

                {/* Tabel Baris Item Ringkas & Efisien Tempat (Tanpa Harga Estimasi) */}
                <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0B0D12]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#141821] border-b border-white/[0.08] text-[11px] text-[#A1A1AA]">
                        <th className="py-2 px-2.5 w-8 text-center font-medium">#</th>
                        <th className="py-2 px-2.5 min-w-[230px] font-medium">Barang (dari master)</th>
                        <th className="py-2 px-2.5 w-24 font-medium">Kode</th>
                        <th className="py-2 px-2.5 w-28 font-medium">Jenis</th>
                        <th className="py-2 px-2.5 w-28 font-medium">Type</th>
                        <th className="py-2 px-2.5 w-20 text-right font-medium">Qty</th>
                        <th className="py-2 px-2.5 w-24 font-medium">Satuan</th>
                        <th className="py-2 px-2.5 w-20 text-right font-medium">Stok</th>
                        <th className="py-2 px-2.5 min-w-[140px] font-medium">Keterangan</th>
                        <th className="py-2 px-2 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {prLines.map((line, idx) => {
                        const selectedSp = line.sparepart_id
                          ? spareparts.find((s) => s.id === line.sparepart_id) || null
                          : null;
                        const skuUomOptions = selectedSp ? getSparepartUomOptions(selectedSp) : [];
                        const activeOpt = selectedSp
                          ? resolveSparepartUomOption(selectedSp, line.uom_id, line.satuan)
                          : null;
                        const qtyNum = Number(line.qty);
                        const qtyBase =
                          selectedSp && activeOpt && Number.isFinite(qtyNum) && qtyNum > 0
                            ? convertQtyToBase(qtyNum, activeOpt.conversion_factor)
                            : null;

                        return (
                          <tr key={line.key} className="align-middle hover:bg-white/[0.02]">
                            <td className="py-1.5 px-2 text-center font-mono text-[11px] text-[#71717A] tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                ref={(node) => {
                                  inputRefs.current[line.key] = node;
                                }}
                                type="text"
                                value={line.query}
                                onFocus={() => openSuggestFor(line.key)}
                                onBlur={() => {
                                  window.setTimeout(() => {
                                    setActiveSuggest((curr) => (curr?.key === line.key ? null : curr));
                                  }, 160);
                                }}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  updatePrLine(line.key, {
                                    query: v,
                                    nama_barang: v,
                                    sparepart_id: '',
                                    part_code: '',
                                    kategori: '',
                                    uom_id: '',
                                    stok_tersedia: null,
                                  });
                                  openSuggestFor(line.key);
                                }}
                                placeholder="ketik kode barang, SKU, atau nama"
                                className="luxury-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                              />
                            </td>
                            <td className="py-1.5 px-2 font-mono text-[11px] text-[#F3DC99] whitespace-nowrap">
                              {line.part_code || '—'}
                            </td>
                            <td className="py-1.5 px-2">
                              <select
                                value={line.jenis}
                                onChange={(e) =>
                                  updatePrLine(line.key, { jenis: e.target.value as GudangJenis })
                                }
                                className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs"
                              >
                                {JENIS_OPTIONS.map((j) => (
                                  <option key={j} value={j}>
                                    {j}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-2">
                              <select
                                value={line.tipe_item}
                                onChange={(e) => updatePrLine(line.key, { tipe_item: e.target.value })}
                                className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs"
                              >
                                {TYPE_OPTIONS.map((t) => (
                                  <option key={t} value={t}>
                                    {t}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                value={line.qty}
                                onChange={(e) => updatePrLine(line.key, { qty: e.target.value })}
                                placeholder="0"
                                className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs text-right tabular-nums"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <select
                                value={activeOpt?.kode_satuan || line.satuan}
                                onChange={(e) => {
                                  if (selectedSp && skuUomOptions.length > 0) {
                                    const chosen = skuUomOptions.find((o) => o.kode_satuan === e.target.value);
                                    updatePrLine(line.key, {
                                      satuan: chosen?.kode_satuan || e.target.value,
                                      uom_id: chosen?.uom_id || '',
                                    });
                                  } else {
                                    const matchedUom = uoms.find((u) => u.kode_satuan === e.target.value);
                                    updatePrLine(line.key, {
                                      satuan: e.target.value,
                                      uom_id: matchedUom?.id || '',
                                    });
                                  }
                                }}
                                title={
                                  selectedSp
                                    ? `Hanya menampilkan satuan terdaftar SKU ${selectedSp.part_code}`
                                    : undefined
                                }
                                className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs"
                              >
                                {selectedSp && skuUomOptions.length > 0 ? (
                                  skuUomOptions.map((opt) => (
                                    <option key={`${opt.level}-${opt.kode_satuan}`} value={opt.kode_satuan}>
                                      {opt.label}
                                    </option>
                                  ))
                                ) : uoms.length > 0 ? (
                                  uoms.map((u) => (
                                    <option key={u.id} value={u.kode_satuan}>
                                      {u.kode_satuan}
                                    </option>
                                  ))
                                ) : (
                                  <option value="pcs">pcs</option>
                                )}
                              </select>
                              {selectedSp && activeOpt && activeOpt.conversion_factor !== 1 && qtyBase !== null && (
                                <p className="text-[10px] text-[#E8C670] mt-0.5 tabular-nums whitespace-nowrap">
                                  = {formatNumberId(qtyBase, 2)} {selectedSp.unit}
                                </p>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-[11px] tabular-nums text-[#A1A1AA]">
                              {line.stok_tersedia !== null
                                ? `${formatQty(line.stok_tersedia)} ${selectedSp?.unit || ''}`
                                : '—'}
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="text"
                                value={line.keterangan}
                                onChange={(e) => updatePrLine(line.key, { keterangan: e.target.value })}
                                placeholder="catatan / mesin"
                                className="luxury-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                              />
                            </td>
                            <td className="py-1.5 px-1.5 text-center">
                              <button
                                type="button"
                                disabled={prLines.length <= 1}
                                onClick={() =>
                                  setPrLines((prev) => prev.filter((x) => x.key !== line.key))
                                }
                                aria-label="Hapus baris"
                                className="w-6 h-6 rounded-md border border-white/[0.08] bg-[#141821] hover:border-red-500/40 hover:text-[#FCA5A5] text-[#71717A] inline-flex items-center justify-center cursor-pointer disabled:opacity-30"
                              >
                                <FlaticonIcon name="cross-small" size="xs" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Baris Aksi Form PR */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <TactileButton
                    variant="secondary"
                    icon="plus"
                    onClick={() =>
                      setPrLines((prev) => [
                        ...prev,
                        {
                          key: `prl-${Date.now()}-${prev.length}`,
                          query: '',
                          sparepart_id: '',
                          part_code: '',
                          kategori: '',
                          nama_barang: '',
                          jenis: 'Sparepart',
                          tipe_item: 'Rutin',
                          qty: '',
                          satuan: 'pcs',
                          uom_id: '',
                          stok_tersedia: null,
                          keterangan: '',
                        },
                      ])
                    }
                    className="px-3 py-1.5 text-xs"
                  >
                    Tambah baris
                  </TactileButton>

                  <TactileButton
                    type="submit"
                    variant="gold"
                    icon="check"
                    disabled={createPr.isPending}
                    className="px-4 py-2 text-xs"
                  >
                    {createPr.isPending ? 'Menyimpan' : 'Simpan pengajuan'}
                  </TactileButton>
                </div>
              </form>
            )}

            {/* KARTU 2: MENUNGGU NOMOR PR (INLINE ACC & HAPUS RECLAIM REQ) */}
            <section className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#F8FAFC]">
                    Menunggu nomor PR ({pendingNumberPrs.length})
                  </h2>
                  <p className="text-[11px] text-[#71717A]">
                    Saat Nomor PR diisi, kode REQ disembunyikan (tetap terhitung sebagai count). Jika pengajuan dihapus, nomor urut REQ otomatis menyesuaikan.
                  </p>
                </div>
              </div>

              {pendingNumberPrs.length === 0 ? (
                <p className="text-xs text-[#71717A] py-2">Tidak ada pengajuan yang menunggu nomor PR.</p>
              ) : (
                <div className="space-y-2.5">
                  {pendingNumberPrs.map((pr) => {
                    const docParts = getInlinePrParts(pr.id, todayIso());
                    const canDeleteThis =
                      canApprove ||
                      (canOperate && pr.diajukan_user_id === currentUser?.id && pr.status === 'Menunggu acc');

                    return (
                      <div
                        key={pr.id}
                        className="bg-[#141821] rounded-xl border border-white/[0.08] p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-semibold text-[#FCD34D]">
                                {pr.req_code}
                              </span>
                              <span className="text-[11px] text-[#A1A1AA]">
                                {formatDateId(pr.tgl_pengajuan)} • {pr.diajukan_oleh}
                                {pr.proyek ? ` • Proyek: ${pr.proyek}` : ''}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {pr.items.map((it) => (
                                <span
                                  key={it.id}
                                  className="px-2 py-0.5 rounded-md bg-[#0B0D12] border border-white/[0.07] text-[11px] text-[#E4E4E7]"
                                >
                                  {it.nama_barang}{' '}
                                  <strong className="text-[#F3DC99] font-mono tabular-nums">
                                    ×{formatQty(it.qty)} {it.satuan}
                                  </strong>
                                </span>
                              ))}
                            </div>
                          </div>

                          {canDeleteThis && (
                            <button
                              type="button"
                              onClick={() => handleDeletePr(pr)}
                              disabled={deletePr.isPending}
                              className="px-2.5 py-1 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-[11px] text-[#FCA5A5] inline-flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <FlaticonIcon name="trash" size="xs" />
                              Hapus
                            </button>
                          )}
                        </div>

                        {canApprove && (
                          <div className="pt-2 border-t border-white/[0.07] flex flex-wrap items-end gap-2">
                            <div className="flex-1 min-w-[260px] max-w-md">
                              <DocNumberSegmentedInput
                                prefix="PR"
                                compact
                                label="Isi Nomor PR (Tahun / Bulan / Nomor)"
                                value={docParts}
                                onChange={(next) =>
                                  setInlinePrPartsMap((prev) => ({ ...prev, [pr.id]: next }))
                                }
                              />
                            </div>
                            <div className="w-36">
                              <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal ACC</label>
                              <input
                                type="date"
                                value={inlinePrDateMap[pr.id] || todayIso()}
                                onChange={(e) =>
                                  setInlinePrDateMap((prev) => ({ ...prev, [pr.id]: e.target.value }))
                                }
                                className="luxury-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <TactileButton
                              variant="gold"
                              icon="check"
                              disabled={!docParts.seq.trim() || approvePr.isPending}
                              onClick={() => handleInlineApprovePr(pr)}
                              className="px-3.5 py-1.5 text-xs"
                            >
                              Simpan No. PR
                            </TactileButton>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* KARTU 3: DAFTAR PR RESMI (KODE REQ HILANG, HANYA PR-YYYY/MM/0000) */}
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: 'Semua PR Resmi' },
                    { id: 'Menunggu PO', label: 'Open' },
                    { id: 'Sebagian PO', label: 'Partial PO' },
                    { id: 'Selesai PO', label: 'Full PO' },
                    { id: 'Dibatalkan', label: 'Dibatalkan' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPrStatusFilter(st.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                        prStatusFilter === st.id
                          ? 'bg-[#141821] text-[#F3DC99] border-[#D4AF37]/35'
                          : 'bg-[#0E1117] text-[#A1A1AA] border-white/[0.08] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <FlaticonIcon
                    name="search"
                    size="sm"
                    className="text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={prSearch}
                    onChange={(e) => setPrSearch(e.target.value)}
                    placeholder="Cari PR-YYYY/MM/0000 / barang"
                    className="luxury-input rounded-xl pl-9 pr-3 py-1.5 text-xs w-60"
                  />
                </div>
              </div>

              <VirtualTable
                data={approvedPrs}
                columns={approvedPrColumns}
                getRowKey={(r) => r.id}
                isLoading={loadingPr}
                onRowClick={(r) => {
                  setSelectedPrId(r.id);
                  setAccDocParts(createDefaultDocParts());
                  setAccTglPr(todayIso());
                  setCancelReason('');
                }}
                maxHeightClass="max-h-[400px]"
                emptyTitle="Belum ada PR ber-nomor resmi"
                emptyDescription="Setelah pengajuan di atas diisi Nomor PR, data akan berpindah ke daftar ini dan siap dibuatkan PO."
                emptyIcon="memo-pad"
              />
            </section>
          </div>
        )}

        {/* ================================================================
            SECTION 2: PO & RO
           ================================================================ */}
        {section === 'po_ro' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {['all', 'Belum diterima', 'Sebagian', 'Diterima', 'Ditutup'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPoStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                      poStatusFilter === st
                        ? 'bg-[#141821] text-[#F3DC99] border-[#D4AF37]/35'
                        : 'bg-[#0E1117] text-[#A1A1AA] border-white/[0.08] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {st === 'all' ? 'Semua' : st}
                  </button>
                ))}
              </div>
              <div className="relative">
                <FlaticonIcon
                  name="search"
                  size="sm"
                  className="text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={poSearch}
                  onChange={(e) => setPoSearch(e.target.value)}
                  placeholder="Cari PO-YYYY/MM/0000 / Vendor"
                  className="luxury-input rounded-xl pl-9 pr-3 py-1.5 text-xs w-60"
                />
              </div>
            </div>

            <VirtualTable
              data={filteredPos}
              columns={poColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingPo}
              onRowClick={(r) => {
                setSelectedPoId(r.id);
                setRoFormOpen(false);
                setCorrectingRoItem(null);
                setClosePoReason('');
              }}
              maxHeightClass="max-h-[520px]"
              emptyTitle="Belum ada Purchase Order"
              emptyDescription="Klik Buat PO pada baris PR atau klik Buat PO Baru untuk memasukkan nomor PO dan harga satuan."
              emptyIcon="shopping-cart"
            />
          </div>
        )}

        {/* ================================================================
            SECTION 3: HISTORY PEMBELIAN (PR-YYYY/MM/0000 -> PO -> RO)
           ================================================================ */}
        {section === 'history' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 bg-[#0E1117] p-1 rounded-xl border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setHistViewMode('pr_tracker')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                      histViewMode === 'pr_tracker'
                        ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                        : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                    }`}
                  >
                    Lacak PR (1 PR → Multi PO/RO) ({prTrackerRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistViewMode('po_lines')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                      histViewMode === 'po_lines'
                        ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                        : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                    }`}
                  >
                    Detail Baris PO/RO ({historyRows.length})
                  </button>
                </div>
                <select
                  value={histJenisFilter}
                  onChange={(e) => setHistJenisFilter(e.target.value)}
                  className="luxury-input rounded-xl px-3 py-1.5 text-xs"
                >
                  <option value="all">Semua Jenis</option>
                  {JENIS_OPTIONS.map((j) => (
                    <option key={j} value={j}>
                      {j}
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
                  value={histSearch}
                  onChange={(e) => setHistSearch(e.target.value)}
                  placeholder="Cari PR / PO / RO / Vendor / Barang"
                  className="luxury-input rounded-xl pl-9 pr-3 py-1.5 text-xs w-64"
                />
              </div>
            </div>

            {histViewMode === 'pr_tracker' ? (
              <VirtualTable
                data={prTrackerRows}
                getRowKey={(r) => r.pr.id}
                isLoading={loadingPr || loadingPo}
                onRowClick={(r) => {
                  setSelectedPrId(r.pr.id);
                  setAccDocParts(createDefaultDocParts());
                  setAccTglPr(todayIso());
                  setCancelReason('');
                }}
                maxHeightClass="max-h-[520px]"
                emptyTitle="Belum ada PR yang dapat dilacak"
                emptyDescription="PR yang sudah memiliki Nomor PR akan tampil bersama daftar seluruh PO & RO terhubung."
                emptyIcon="memo-pad"
                columns={[
                  {
                    key: 'pr',
                    header: 'Nomor PR',
                    width: '155px',
                    render: (r) => (
                      <div>
                        <p className="font-mono text-[#F3DC99] font-semibold">{r.prCode}</p>
                        <p className="text-[10px] text-[#71717A]">
                          {formatDateId(r.pr.tgl_pr_acc || r.pr.tgl_pengajuan)} • {r.pr.diajukan_oleh}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'po_ro',
                    header: 'Daftar PO & RO Terhubung',
                    render: (r) => (
                      <div className="space-y-0.5 font-mono">
                        <p className="text-xs text-[#F8FAFC] truncate max-w-md">
                          <span className="text-[#A1A1AA]">PO ({r.poCount}): </span>
                          {r.poNumsText}
                        </p>
                        <p className="text-[10px] text-[#6EE7B7] truncate max-w-md">
                          RO: {r.roNumsText}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'qty',
                    header: 'Qty PR / PO / RO',
                    width: '155px',
                    align: 'right',
                    render: (r) => (
                      <div className="font-mono tabular-nums">
                        <p className="text-[#E4E4E7]">
                          PO {formatQty(r.totPoQty)} / {formatQty(r.totPrQty)}
                        </p>
                        <p className="text-[10px] text-[#A1A1AA]">
                          RO {formatQty(r.totRoQty)}
                          {r.sisaBelumPo > 0 ? (
                            <span className="text-[#FCD34D] ml-1">• Sisa {formatQty(r.sisaBelumPo)}</span>
                          ) : null}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'val',
                    header: 'Total Nilai PO',
                    width: '135px',
                    align: 'right',
                    render: (r) => (
                      <span className="font-semibold text-[#F8FAFC]">
                        {r.totalPoValue > 0 ? formatRupiah(r.totalPoValue) : '-'}
                      </span>
                    ),
                  },
                  {
                    key: 'st',
                    header: 'Status PR',
                    width: '115px',
                    align: 'center',
                    render: (r) => (
                      <StatusBadge tone={prStatusTone(r.pr.status)} label={prStatusLabel(r.pr.status)} />
                    ),
                  },
                ]}
              />
            ) : (
            <VirtualTable
              data={historyRows}
              getRowKey={(r) => r.id}
              isLoading={loadingPo}
              onRowClick={(r) => {
                setSelectedPoId(r.poId);
                setRoFormOpen(false);
              }}
              maxHeightClass="max-h-[520px]"
              emptyTitle="Belum ada riwayat transaksi pembelian"
              emptyDescription="Seluruh baris PR -> PO -> RO akan tampil di sini dengan format nomor baku."
              emptyIcon="time-past"
              columns={[
                {
                  key: 'docs',
                  header: 'PR / PO / RO',
                  width: '185px',
                  render: (r) => (
                    <div className="font-mono space-y-0.5">
                      <p className="text-[#F3DC99] font-semibold">{r.nomorPo}</p>
                      <p className="text-[10px] text-[#A1A1AA]">PR: {r.nomorPr}</p>
                      <p className="text-[10px] text-[#6EE7B7]">RO: {r.nomorRoText}</p>
                    </div>
                  ),
                },
                {
                  key: 'part',
                  header: 'Barang & Vendor',
                  render: (r) => (
                    <div>
                      <p className="text-[#F8FAFC] font-medium">{r.namaBarang}</p>
                      <p className="text-[11px] text-[#71717A]">
                        {r.penyedia} • {r.jenis} • {formatDateId(r.tglPo)}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'qty',
                  header: 'RO / PO',
                  width: '110px',
                  align: 'right',
                  render: (r) => (
                    <span>
                      {formatQty(r.qtyDiterima)} / {formatQty(r.qty)} {r.satuan}
                    </span>
                  ),
                },
                {
                  key: 'lead',
                  header: 'Lead Time',
                  width: '125px',
                  align: 'center',
                  render: (r) => (
                    <span className="text-[11px] text-[#A1A1AA]">
                      PR→PO: {r.durasiPrPo ?? '-'}h | PO→RO: {r.durasiPoRo ?? '-'}h
                    </span>
                  ),
                },
                {
                  key: 'total',
                  header: 'Harga / Total PO',
                  width: '140px',
                  align: 'right',
                  render: (r) => (
                    <div>
                      <p className="font-semibold text-[#F8FAFC]">{formatRupiah(r.total)}</p>
                      <p className="text-[10px] text-[#71717A]">{formatRupiah(r.hargaSatuan)}/{r.satuan}</p>
                    </div>
                  ),
                },
                {
                  key: 'st',
                  header: 'Status',
                  width: '115px',
                  align: 'center',
                  render: (r) => <StatusBadge tone={poStatusTone(r.statusTerima)} label={r.statusTerima} />,
                },
              ]}
            />
            )}
          </div>
        )}
      </div>

      {/* MODAL 1: DETAIL PR (TANPA HARGA ESTIMASI) */}
      <DraggableModal
        open={Boolean(selectedPr)}
        onClose={() => setSelectedPrId(null)}
        title={selectedPr ? displayPrCode(selectedPr) : 'Detail PR'}
        subtitle={
          selectedPr
            ? `Diajukan ${formatDateId(selectedPr.tgl_pengajuan)} oleh ${selectedPr.diajukan_oleh}`
            : undefined
        }
        icon="memo-pad"
        badge={
          selectedPr ? (
            <StatusBadge tone={prStatusTone(selectedPr.status)} label={prStatusLabel(selectedPr.status)} />
          ) : undefined
        }
        size="lg"
        footerLeft={
          selectedPr && canApprove && selectedPr.status === 'Menunggu PO' ? (
            <TactileButton
              variant="danger"
              icon="trash"
              disabled={deletePr.isPending}
              onClick={() => handleDeletePr(selectedPr)}
              className="px-3.5 py-2 text-xs"
            >
              Hapus PR
            </TactileButton>
          ) : undefined
        }
        footer={
          <>
            <TactileButton variant="secondary" onClick={() => setSelectedPrId(null)} className="px-4 py-2 text-xs">
              Tutup
            </TactileButton>
            {selectedPr && canApprove && (selectedPr.status === 'Menunggu PO' || selectedPr.status === 'Sebagian PO') && (
              <TactileButton
                variant="gold"
                icon="shopping-cart"
                onClick={() => openCreatePoFromPr(selectedPr)}
                className="px-4 py-2 text-xs"
              >
                {selectedPr.status === 'Sebagian PO' ? 'Buat PO Lanjutan (Split PO)' : 'Buat PO & Isi Harga'}
              </TactileButton>
            )}
          </>
        }
        tabs={
          selectedPr
            ? [
                {
                  id: 'pr_items',
                  label: `Daftar Barang (${selectedPr.items.length})`,
                  icon: 'memo-pad',
                  content: (
                    <div className="space-y-4">
                      <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3.5 text-xs grid grid-cols-2 gap-2">
                        <div>
                          <span className="text-[#71717A] block">Proyek</span>
                          <span className="text-[#F8FAFC]">{selectedPr.proyek || '-'}</span>
                        </div>
                        <div>
                          <span className="text-[#71717A] block">Tgl ACC / Oleh</span>
                          <span className="text-[#F8FAFC]">
                            {selectedPr.tgl_pr_acc
                              ? `${formatDateId(selectedPr.tgl_pr_acc)} (${selectedPr.approved_by_name})`
                              : 'Belum ACC'}
                          </span>
                        </div>
                        {selectedPr.alasan_batal && (
                          <div className="col-span-2 text-[#FCA5A5]">Alasan Batal: {selectedPr.alasan_batal}</div>
                        )}
                      </div>

                      <div className="space-y-2">
                        {selectedPr.items.map((it) => {
                          const sisa = Math.max(0, Number(it.qty) - Number(it.qty_po));
                          return (
                            <div
                              key={it.id}
                              className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3 flex items-center justify-between gap-2 text-xs"
                            >
                              <div>
                                <p className="font-medium text-[#F8FAFC]">{it.nama_barang}</p>
                                <p className="text-[11px] text-[#71717A] font-mono">
                                  {it.part_code || 'Non-Master'} • {it.jenis} • {it.tipe_item}
                                  {it.keterangan ? ` • ${it.keterangan}` : ''}
                                </p>
                              </div>
                              <div className="text-right tabular-nums space-y-0.5">
                                <p className="font-semibold text-[#F3DC99]">
                                  PO {formatQty(it.qty_po)} / {formatQty(it.qty)} {it.satuan}
                                </p>
                                <p className="text-[10px]">
                                  {sisa > 0 ? (
                                    <span className="text-[#FCD34D]">Sisa belum PO: {formatQty(sisa)} {it.satuan}</span>
                                  ) : (
                                    <span className="text-[#6EE7B7]">Full PO</span>
                                  )}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {canApprove && selectedPr.status === 'Menunggu acc' && (
                        <div className="bg-[#0E1117] rounded-xl border border-[#D4AF37]/30 p-4 space-y-3">
                          <h4 className="text-xs font-semibold text-[#F3DC99]">Isi Nomor PR Resmi</h4>
                          <DocNumberSegmentedInput
                            prefix="PR"
                            label="Nomor PR"
                            required
                            value={accDocParts}
                            onChange={setAccDocParts}
                          />
                          <div>
                            <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal ACC</label>
                            <input
                              type="date"
                              value={accTglPr}
                              onChange={(e) => setAccTglPr(e.target.value)}
                              className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                            />
                          </div>
                          <TactileButton
                            variant="gold"
                            icon="check"
                            disabled={!accDocParts.seq.trim() || approvePr.isPending}
                            onClick={handleApprovePrFromDrawer}
                            className="px-4 py-2 text-xs"
                          >
                            Simpan Nomor PR
                          </TactileButton>
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  id: 'pr_po_ro',
                  label: `Riwayat PO & RO (${(linkedPoRoByPrId.get(selectedPr.id) || []).length})`,
                  icon: 'shopping-cart',
                  content: (
                    <div className="space-y-4">
                      {(() => {
                        const linkedPoList = linkedPoRoByPrId.get(selectedPr.id) || [];
                        return (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <h4 className="text-xs font-semibold text-[#F8FAFC]">
                                Riwayat PO &amp; RO Terhubung ({linkedPoList.length} PO)
                              </h4>
                              <span className="text-[11px] text-[#71717A]">1 PR dapat dipecah ke banyak PO</span>
                            </div>
                            {linkedPoList.length === 0 ? (
                              <p className="text-xs text-[#71717A] bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                                Belum ada PO yang terhubung ke PR ini.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {linkedPoList.map(({ po, linkedItems, ros: poRos }) => (
                                  <div
                                    key={po.id}
                                    className="bg-[#0E1117] rounded-xl border border-white/[0.08] hover:border-[#D4AF37]/30 p-3 space-y-2 text-xs transition-colors"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedPrId(null);
                                          setSelectedPoId(po.id);
                                          setRoFormOpen(false);
                                        }}
                                        className="text-left cursor-pointer group"
                                      >
                                        <p className="font-mono font-semibold text-[#F3DC99] group-hover:underline">
                                          {po.nomor_po}
                                        </p>
                                        <p className="text-[11px] text-[#A1A1AA]">
                                          {po.penyedia} • {formatDateId(po.tgl_po)} • {formatRupiah(po.total)}
                                        </p>
                                      </button>
                                      <StatusBadge tone={poStatusTone(po.status)} label={po.status} />
                                    </div>

                                    <div className="flex flex-wrap gap-1.5">
                                      {linkedItems.map((li) => (
                                        <span
                                          key={li.id}
                                          className="px-2 py-0.5 rounded-md bg-[#141821] border border-white/[0.07] text-[11px] text-[#E4E4E7] tabular-nums"
                                        >
                                          {li.nama_barang} ×{formatQty(li.qty)} (RO {formatQty(li.qty_diterima)})
                                        </span>
                                      ))}
                                    </div>

                                    <div className="pt-1.5 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
                                      <span className="text-[10px] text-[#71717A]">RO Terhubung:</span>
                                      {poRos.length === 0 ? (
                                        <span className="text-[10px] text-[#71717A]">Belum ada RO</span>
                                      ) : (
                                        poRos.map((ro) => (
                                          <span
                                            key={ro.id}
                                            className="px-2 py-0.5 rounded-md mieruka-pill-normal font-mono text-[10px]"
                                          >
                                            {ro.nomor_ro} ({formatDateId(ro.tgl_ro)})
                                          </span>
                                        ))
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {canApprove && !selectedPr.batal && selectedPr.status !== 'Selesai PO' && (
                        <div className="bg-[#0E1117] rounded-xl border border-red-500/25 p-4 space-y-2.5">
                          <h4 className="text-xs font-semibold text-[#FCA5A5]">Batalkan PR (Arsip)</h4>
                          <input
                            type="text"
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            placeholder="Alasan pembatalan wajib diisi"
                            className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                          />
                          <TactileButton
                            variant="danger"
                            icon="cross"
                            disabled={cancelReason.trim().length < 3 || cancelPr.isPending}
                            onClick={handleCancelPr}
                            className="px-3.5 py-2 text-xs"
                          >
                            Batalkan PR
                          </TactileButton>
                        </div>
                      )}
                    </div>
                  ),
                },
              ]
            : undefined
        }
      />

      {/* MODAL 2: FORM BUAT PO BARU (INPUT HARGA SATUAN + NOMOR PO TERSTRUKTUR) */}
      <DraggableModal
        open={isPoFormOpen}
        onClose={() => {
          setIsPoFormOpen(false);
          setTabDirty(parentTab.id, false);
        }}
        title="Buat Purchase Order (PO)"
        subtitle="Pilih Tahun/Bulan/Nomor PO & masukkan harga satuan barang"
        icon="shopping-cart"
        size="xl"
        isDirty={isPoFormOpen}
        footerLeft={
          <div className="text-xs tabular-nums">
            <span className="text-[#A1A1AA]">Grand Total: </span>
            <span className="font-semibold text-[#F3DC99]">{formatRupiah(poTotals.total)}</span>
          </div>
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => {
                setIsPoFormOpen(false);
                setTabDirty(parentTab.id, false);
              }}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              icon="check"
              disabled={createPo.isPending}
              onClick={handleSubmitPo}
              className="px-4 py-2 text-xs"
            >
              {createPo.isPending ? 'Menyimpan' : 'Simpan PO'}
            </TactileButton>
          </>
        }
        tabs={[
          {
            id: 'po_info',
            label: 'Info PO & Vendor',
            icon: 'document',
            content: (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DocNumberSegmentedInput
                    prefix="PO"
                    label="Nomor PO (PO-YYYY/MM/0000)"
                    required
                    value={poDocParts}
                    onChange={setPoDocParts}
                  />
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Vendor / Penyedia *</label>
                    <select
                      value={poVendorId}
                      onChange={(e) => setPoVendorId(e.target.value)}
                      required
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="">-- Pilih Vendor --</option>
                      {vendors
                        .filter((v) => v.status === 'Aktif')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            [{v.vendor_code}] {v.nama_vendor}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal PO *</label>
                    <input
                      type="date"
                      value={poDate}
                      onChange={(e) => setPoDate(e.target.value)}
                      required
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Estimasi Tiba</label>
                    <input
                      type="date"
                      value={poEstTiba}
                      onChange={(e) => setPoEstTiba(e.target.value)}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <label className="flex items-center gap-1.5 text-xs text-[#E4E4E7] pb-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={poPpnEnabled}
                        onChange={(e) => setPoPpnEnabled(e.target.checked)}
                        className="accent-[#D4AF37]"
                      />
                      PPN %
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      disabled={!poPpnEnabled}
                      value={poPpnPct}
                      onChange={(e) => setPoPpnPct(Number(e.target.value))}
                      className="luxury-input w-20 rounded-xl px-2.5 py-2 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Nomor PA (opsional)</label>
                    <input
                      type="text"
                      value={poNomorPa}
                      onChange={(e) => setPoNomorPa(e.target.value)}
                      placeholder="No. PA"
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal PA (opsional)</label>
                    <input
                      type="date"
                      value={poTglPa}
                      onChange={(e) => setPoTglPa(e.target.value)}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#A1A1AA] block mb-1">Keterangan PO</label>
                    <input
                      type="text"
                      value={poNotes}
                      onChange={(e) => setPoNotes(e.target.value)}
                      placeholder="Catatan pengiriman / syarat bayar"
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>
            ),
          },
          {
            id: 'po_items',
            label: `Daftar Item & Harga (${poLines.length})`,
            icon: 'shopping-cart',
            content: (
              <div className="space-y-4">

          <div className="space-y-2.5">
            {poSourcePrId && (
              <div className="rounded-xl bg-[#141821] border border-[#D4AF37]/30 px-3.5 py-2.5 text-[11px] text-[#E4E4E7] flex items-start gap-2">
                <FlaticonIcon name="lock" variant="sr" size="sm" className="text-[#E8C670] mt-0.5 shrink-0" />
                <p className="leading-relaxed">
                  <strong className="text-[#F3DC99]">Aturan Split PO / Multi-PO:</strong> Nama barang dari PR bersifat terkunci (read-only) agar sesuai PR yang disetujui. Anda dapat mengeluarkan baris item yang belum dipesan di PO ini — item tersebut tidak dibatalkan di PR dan tetap tersedia untuk nomor PO berikutnya.
                </p>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-[#F8FAFC]">
                Baris Item PO & Input Harga ({poLines.length})
              </h4>
              {!poSourcePrId && (
                <TactileButton
                  variant="secondary"
                  icon="plus"
                  onClick={() =>
                    setPoLines((prev) => [
                      ...prev,
                      {
                        key: `pol-${Date.now()}-${prev.length}`,
                        pr_item_id: null,
                        nomor_pr: '',
                        sparepart_id: '',
                        part_code: '',
                        nama_barang: '',
                        jenis: 'Sparepart',
                        satuan: 'pcs',
                        uom_id: '',
                        qty: 1,
                        harga_satuan: 0,
                        diskon: 0,
                      },
                    ])
                  }
                  className="px-3 py-1.5 text-xs"
                >
                  Tambah Baris
                </TactileButton>
              )}
            </div>

            {/* Daftar item PR sisa yang sempat dikeluarkan dari draft PO (klik untuk kembalikan) */}
            {excludedPrItemsForDraftPo.length > 0 && (
              <div className="rounded-xl bg-[#0B0D12] border border-white/[0.08] p-2.5 space-y-1.5">
                <p className="text-[11px] text-[#A1A1AA]">
                  Item sisa PR yang dikeluarkan dari draft PO ini (tetap aktif di PR — klik untuk masukkan kembali):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {excludedPrItemsForDraftPo.map((it) => {
                    const remain = Math.max(0, Number(it.qty) - Number(it.qty_po));
                    const srcPr = prs.find((p) => p.id === poSourcePrId);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          const sp = spareparts.find((s) => s.id === it.sparepart_id);
                          const prOpt = sp ? resolveSparepartUomOption(sp, it.uom_id, it.satuan) : null;
                          const prFactor = Number(it.conversion_factor || prOpt?.conversion_factor || 1);
                          const basePrice = sp ? Number(sp.harga_po_terakhir || sp.unit_price || 0) : 0;
                          setPoLines((prev) => [
                            ...prev,
                            {
                              key: `pol-${it.id}`,
                              pr_item_id: it.id,
                              nomor_pr: srcPr ? displayPrCode(srcPr) : '',
                              sparepart_id: it.sparepart_id || '',
                              part_code: it.part_code || '',
                              nama_barang: it.nama_barang,
                              jenis: it.jenis || 'Sparepart',
                              satuan: prOpt?.kode_satuan || it.satuan || 'pcs',
                              uom_id: prOpt?.uom_id || it.uom_id || '',
                              qty: remain,
                              max_qty: remain,
                              max_base_qty: convertQtyToBase(remain, prFactor),
                              pr_unit: it.satuan || 'pcs',
                              harga_satuan: Math.round(basePrice * prFactor * 100) / 100,
                              diskon: 0,
                            },
                          ]);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#141821] hover:border-[#D4AF37]/40 border border-white/[0.10] text-[11px] text-[#F3DC99] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FlaticonIcon name="plus" size="xs" />
                        <span>
                          {it.nama_barang} (Sisa {formatQty(remain)} {it.satuan})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {poLines.map((line, idx) => {
              const isFromPr = Boolean(line.pr_item_id);
              const selectedSp = line.sparepart_id
                ? spareparts.find((s) => s.id === line.sparepart_id) || null
                : null;
              const skuUomOptions = selectedSp ? getSparepartUomOptions(selectedSp) : [];
              const activeOpt = selectedSp
                ? resolveSparepartUomOption(selectedSp, line.uom_id, line.satuan)
                : null;
              const activeFactor = activeOpt?.conversion_factor || 1;
              const effectiveMaxQty =
                line.max_base_qty !== undefined && selectedSp
                  ? Math.round((line.max_base_qty / activeFactor) * 10000) / 10000
                  : line.max_qty;
              const qtyBaseEquiv =
                selectedSp && activeOpt
                  ? convertQtyToBase(Number(line.qty || 0), activeFactor)
                  : null;
              const lineSub = Math.max(
                0,
                Number(line.qty || 0) * Number(line.harga_satuan || 0) - Number(line.diskon || 0)
              );
              const lineTot = lineSub + (poPpnEnabled ? lineSub * (poPpnPct / 100) : 0);
              return (
                <div key={line.key} className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-mono text-[#E8C670]">
                        Baris #{idx + 1} {line.nomor_pr ? `• Ref ${line.nomor_pr}` : ''}
                      </span>
                      {isFromPr && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#141821] border border-[#D4AF37]/30 text-[10px] text-[#F3DC99]">
                          <FlaticonIcon name="lock" variant="sr" size="xs" />
                          Terkunci dari PR
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-semibold text-[#F8FAFC] tabular-nums">
                        {formatRupiah(lineTot)}
                      </span>
                      {poLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setPoLines((prev) => prev.filter((x) => x.key !== line.key))}
                          className="text-xs text-[#FCA5A5] hover:underline cursor-pointer"
                        >
                          {isFromPr ? 'Keluarkan dari PO' : 'Hapus'}
                        </button>
                      )}
                    </div>
                  </div>

                  {isFromPr ? (
                    <div className="rounded-xl bg-[#0B0D12] border border-white/[0.08] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[#F8FAFC]">{line.nama_barang}</p>
                        <p className="text-[10px] font-mono text-[#A1A1AA]">
                          {line.part_code || 'Non-Master'} • {line.jenis} • Satuan PR: {line.pr_unit || line.satuan}
                        </p>
                      </div>
                      {effectiveMaxQty !== undefined && (
                        <span className="text-[10px] font-mono text-[#FCD34D] tabular-nums shrink-0">
                          Maks sisa PR: {formatQty(effectiveMaxQty)} {line.satuan}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        value={line.sparepart_id}
                        onChange={(e) => {
                          const sp = spareparts.find((s) => s.id === e.target.value);
                          setPoLines((prev) =>
                            prev.map((x) =>
                              x.key === line.key
                                ? {
                                    ...x,
                                    sparepart_id: e.target.value,
                                    part_code: sp?.part_code || '',
                                    nama_barang: sp ? sp.part_name : x.nama_barang,
                                    jenis: (sp?.jenis as GudangJenis) || x.jenis,
                                    satuan: sp?.unit || x.satuan,
                                    uom_id: sp?.base_uom_id || '',
                                    harga_satuan: sp
                                      ? Number(sp.harga_po_terakhir || sp.unit_price || x.harga_satuan)
                                      : x.harga_satuan,
                                  }
                                : x
                            )
                          );
                        }}
                        className="luxury-input w-full rounded-xl px-2.5 py-2 text-xs"
                      >
                        <option value="">-- Master Sparepart (opsional) --</option>
                        {activeSpareparts.slice(0, 800).map((sp) => (
                          <option key={sp.id} value={sp.id}>
                            [{sp.part_code}] {sp.part_name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={line.nama_barang}
                        onChange={(e) =>
                          setPoLines((prev) =>
                            prev.map((x) => (x.key === line.key ? { ...x, nama_barang: e.target.value } : x))
                          )
                        }
                        placeholder="Nama barang *"
                        className="luxury-input w-full rounded-xl px-2.5 py-2 text-xs"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <div>
                      <label className="text-[10px] text-[#71717A] block mb-0.5">Jenis</label>
                      <select
                        value={line.jenis}
                        disabled={isFromPr}
                        onChange={(e) =>
                          setPoLines((prev) =>
                            prev.map((x) =>
                              x.key === line.key ? { ...x, jenis: e.target.value as GudangJenis } : x
                            )
                          )
                        }
                        className="luxury-input w-full rounded-xl px-2.5 py-1.5 text-xs disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {JENIS_OPTIONS.map((j) => (
                          <option key={j} value={j}>
                            {j}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] text-[#71717A] block mb-0.5">Qty</label>
                      <input
                        type="number"
                        min="0.01"
                        max={effectiveMaxQty}
                        step="any"
                        value={line.qty}
                        onChange={(e) =>
                          setPoLines((prev) =>
                            prev.map((x) => (x.key === line.key ? { ...x, qty: Number(e.target.value) } : x))
                          )
                        }
                        className="luxury-input w-full rounded-xl px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[#71717A] block mb-0.5">Satuan</label>
                      {selectedSp && skuUomOptions.length > 0 ? (
                        <select
                          value={activeOpt?.kode_satuan || line.satuan}
                          onChange={(e) => {
                            const chosen = skuUomOptions.find((o) => o.kode_satuan === e.target.value);
                            if (!chosen) return;
                            const oldFactor = activeFactor;
                            const newFactor = chosen.conversion_factor;
                            setPoLines((prev) =>
                              prev.map((x) => {
                                if (x.key !== line.key) return x;
                                const nextQty =
                                  oldFactor > 0 && newFactor > 0
                                    ? Math.round(((Number(x.qty || 0) * oldFactor) / newFactor) * 10000) / 10000
                                    : x.qty;
                                const nextPrice =
                                  oldFactor > 0 && newFactor > 0
                                    ? Math.round(((Number(x.harga_satuan || 0) / oldFactor) * newFactor) * 100) / 100
                                    : x.harga_satuan;
                                return {
                                  ...x,
                                  satuan: chosen.kode_satuan,
                                  uom_id: chosen.uom_id || '',
                                  qty: nextQty,
                                  harga_satuan: nextPrice,
                                };
                              })
                            );
                          }}
                          className="luxury-input w-full rounded-xl px-2.5 py-1.5 text-xs"
                        >
                          {skuUomOptions.map((opt) => (
                            <option key={`${opt.level}-${opt.kode_satuan}`} value={opt.kode_satuan}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={line.satuan}
                          readOnly={isFromPr}
                          disabled={isFromPr}
                          onChange={(e) =>
                            setPoLines((prev) =>
                              prev.map((x) => (x.key === line.key ? { ...x, satuan: e.target.value } : x))
                            )
                          }
                          className="luxury-input w-full rounded-xl px-2.5 py-1.5 text-xs disabled:opacity-60 disabled:cursor-not-allowed"
                        />
                      )}
                    </div>
                    <div>
                      <label className="text-[10px] text-[#E8C670] block mb-0.5">Harga Satuan (Rp) *</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={line.harga_satuan}
                        onChange={(e) =>
                          setPoLines((prev) =>
                            prev.map((x) =>
                              x.key === line.key ? { ...x, harga_satuan: Number(e.target.value) } : x
                            )
                          )
                        }
                        className="luxury-input w-full rounded-xl px-2.5 py-1.5 text-xs tabular-nums border-[#D4AF37]/30"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[#71717A] block mb-0.5">Diskon (Rp)</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={line.diskon}
                        onChange={(e) =>
                          setPoLines((prev) =>
                            prev.map((x) => (x.key === line.key ? { ...x, diskon: Number(e.target.value) } : x))
                          )
                        }
                        className="luxury-input w-full rounded-xl px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                  {selectedSp && activeOpt && activeFactor !== 1 && qtyBaseEquiv !== null && (
                    <p className="text-[11px] text-[#E8C670] tabular-nums">
                      = <span className="font-semibold">{formatNumberId(qtyBaseEquiv, 2)} {selectedSp.unit}</span>{' '}
                      ({formatRupiah(Number(line.harga_satuan || 0) / activeFactor)} / {selectedSp.unit})
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3.5 text-xs space-y-1 tabular-nums">
            <div className="flex justify-between text-[#A1A1AA]">
              <span>Subtotal</span>
              <span>{formatRupiah(poTotals.sub)}</span>
            </div>
            <div className="flex justify-between text-[#A1A1AA]">
              <span>PPN ({poPpnEnabled ? poPpnPct : 0}%)</span>
              <span>{formatRupiah(poTotals.ppn)}</span>
            </div>
            <div className="flex justify-between font-semibold text-[#F3DC99] pt-1.5 border-t border-white/[0.08]">
              <span>Total PO</span>
              <span>{formatRupiah(poTotals.total)}</span>
            </div>
          </div>
              </div>
            ),
          },
        ]}
      />

      {/* MODAL 3: DETAIL PO, PROSES RO (NOMOR TERSTRUKTUR + AUTO STOK) & KOREKSI RO */}
      <DraggableModal
        open={Boolean(selectedPo)}
        onClose={() => setSelectedPoId(null)}
        title={selectedPo ? selectedPo.nomor_po : 'Detail PO'}
        subtitle={
          selectedPo
            ? `${selectedPo.penyedia} • Tgl PO ${formatDateId(selectedPo.tgl_po)} • Est. Tiba ${formatDateId(selectedPo.est_tiba)}`
            : undefined
        }
        icon="shopping-cart"
        badge={selectedPo ? <StatusBadge tone={poStatusTone(selectedPo.status)} label={selectedPo.status} /> : undefined}
        size="xl"
        footer={
          <TactileButton variant="secondary" onClick={() => setSelectedPoId(null)} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        }
      >
        {selectedPo && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
              <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                <span className="text-[#71717A] block">Subtotal</span>
                <span className="font-semibold text-[#F8FAFC]">{formatRupiah(selectedPo.subtotal)}</span>
              </div>
              <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                <span className="text-[#71717A] block">PPN ({selectedPo.ppn_enabled ? selectedPo.ppn_pct : 0}%)</span>
                <span className="font-semibold text-[#F8FAFC]">{formatRupiah(selectedPo.nilai_ppn)}</span>
              </div>
              <div className="bg-[#0E1117] rounded-xl border border-[#D4AF37]/30 p-3">
                <span className="text-[#71717A] block">Total PO</span>
                <span className="font-semibold text-[#F3DC99]">{formatRupiah(selectedPo.total)}</span>
              </div>
              <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                <span className="text-[#71717A] block">No. PA</span>
                <span className="font-medium text-[#F8FAFC]">{selectedPo.nomor_pa || '-'}</span>
              </div>
            </div>

            {/* Daftar Baris PO */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-[#F8FAFC]">Baris PO ({selectedPo.items.length})</h4>
                {canApprove && !selectedPo.ditutup && selectedPo.status !== 'Diterima' && (
                  <TactileButton
                    variant="gold"
                    icon="package"
                    onClick={() => openReceiveRoPanel(selectedPo)}
                    className="px-3.5 py-1.5 text-xs"
                  >
                    Proses Terima Barang (RO)
                  </TactileButton>
                )}
              </div>

              {selectedPo.items.map((it) => (
                <div
                  key={it.id}
                  className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-medium text-[#F8FAFC]">{it.nama_barang}</p>
                    <p className="text-[11px] text-[#71717A] font-mono">
                      {it.nomor_pr ? `${it.nomor_pr} • ` : ''}
                      {it.part_code || 'Non-Master'} • {it.jenis} • PR→PO: {it.durasi_pr_ke_po ?? '-'}h • PO→RO: {it.durasi_po_ke_ro ?? '-'}h
                    </p>
                  </div>
                  <div className="text-right tabular-nums space-y-0.5">
                    <p className="font-semibold text-[#F8FAFC]">
                      Terima {formatQty(it.qty_diterima)} / {formatQty(it.qty)} {it.satuan} (Sisa {formatQty(it.sisa_qty)})
                    </p>
                    <p className="text-[11px] text-[#A1A1AA]">
                      {formatRupiah(it.harga_satuan)}/unit • Total {formatRupiah(it.total)}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Form Input Penerimaan RO */}
            {roFormOpen && canApprove && (
              <div className="bg-[#0E1117] rounded-xl border border-[#D4AF37]/35 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-semibold text-[#F3DC99]">Form Receiving Order (RO)</h4>
                    <p className="text-[11px] text-[#6EE7B7]">
                      Menyimpan RO otomatis menambah stok ke Master Sparepart & mencatat mutasi penyesuaian stok.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRoFormOpen(false)}
                    className="text-xs text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    Tutup Form
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DocNumberSegmentedInput
                    prefix="RO"
                    label="Nomor RO (kosong = otomatis RO-YYYY/MM/NNNN)"
                    value={roDocParts}
                    onChange={setRoDocParts}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal RO *</label>
                      <input
                        type="date"
                        value={roDate}
                        onChange={(e) => setRoDate(e.target.value)}
                        className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#A1A1AA] block mb-1">Keterangan</label>
                      <input
                        type="text"
                        value={roNotes}
                        onChange={(e) => setRoNotes(e.target.value)}
                        placeholder="Surat jalan / catatan"
                        className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  {selectedPo.items
                    .filter((i) => !i.ditutup && Number(i.sisa_qty) > 0)
                    .map((it) => {
                      const sp = it.sparepart_id
                        ? spareparts.find((s) => s.id === it.sparepart_id) || null
                        : null;
                      const skuUomOptions = sp ? getSparepartUomOptions(sp) : [];
                      const poOpt = sp ? resolveSparepartUomOption(sp, it.uom_id, it.satuan) : null;
                      const poFactor = Number(it.conversion_factor || poOpt?.conversion_factor || 1);
                      const currentRoUom = roUomMap[it.id] || {
                        satuan: it.satuan || 'pcs',
                        uom_id: it.uom_id || null,
                      };
                      const roOpt = sp
                        ? resolveSparepartUomOption(sp, currentRoUom.uom_id, currentRoUom.satuan)
                        : null;
                      const roFactor = roOpt?.conversion_factor || 1;
                      const maxRoQty =
                        sp && roFactor > 0
                          ? Math.round(((Number(it.sisa_qty) * poFactor) / roFactor) * 10000) / 10000
                          : Number(it.sisa_qty);
                      const roQtyVal = Number(roQtyMap[it.id] ?? 0);
                      const addBaseQty = sp ? convertQtyToBase(roQtyVal, roFactor) : null;

                      return (
                        <div
                          key={it.id}
                          className="flex flex-wrap items-center justify-between gap-3 bg-[#141821] rounded-lg px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-[#F8FAFC] font-medium truncate">{it.nama_barang}</p>
                            <p className="text-[10px] text-[#71717A] tabular-nums">
                              {it.part_code || 'Non-Master'} • Sisa PO: {formatQty(it.sisa_qty)} {it.satuan}
                            </p>
                            {sp && addBaseQty !== null && roQtyVal > 0 && roFactor !== 1 && (
                              <p className="text-[10px] text-[#6EE7B7] tabular-nums mt-0.5">
                                Masuk stok: +{formatNumberId(addBaseQty, 2)} {sp.unit}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min="0"
                              max={maxRoQty}
                              step="any"
                              value={roQtyMap[it.id] ?? 0}
                              onChange={(e) =>
                                setRoQtyMap((prev) => ({ ...prev, [it.id]: Number(e.target.value) }))
                              }
                              className="luxury-input w-24 rounded-lg px-2.5 py-1.5 text-xs text-right tabular-nums"
                            />
                            {sp && skuUomOptions.length > 0 ? (
                              <select
                                value={roOpt?.kode_satuan || currentRoUom.satuan}
                                onChange={(e) => {
                                  const chosen = skuUomOptions.find((o) => o.kode_satuan === e.target.value);
                                  if (!chosen) return;
                                  const nextQty =
                                    roFactor > 0 && chosen.conversion_factor > 0
                                      ? Math.round(
                                          ((roQtyVal * roFactor) / chosen.conversion_factor) * 10000
                                        ) / 10000
                                      : roQtyVal;
                                  setRoUomMap((prev) => ({
                                    ...prev,
                                    [it.id]: {
                                      satuan: chosen.kode_satuan,
                                      uom_id: chosen.uom_id || null,
                                    },
                                  }));
                                  setRoQtyMap((prev) => ({ ...prev, [it.id]: nextQty }));
                                }}
                                className="luxury-input w-24 rounded-lg px-2 py-1.5 text-xs"
                              >
                                {skuUomOptions.map((opt) => (
                                  <option key={`${opt.level}-${opt.kode_satuan}`} value={opt.kode_satuan}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-[11px] text-[#A1A1AA] min-w-[44px]">{it.satuan}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>

                <div className="flex justify-end gap-2">
                  <TactileButton
                    variant="emerald"
                    icon="check"
                    disabled={receiveRo.isPending}
                    onClick={handleSubmitRo}
                    className="px-4 py-2 text-xs"
                  >
                    {receiveRo.isPending ? 'Memproses RO' : 'Simpan RO & Tambah Stok'}
                  </TactileButton>
                </div>
              </div>
            )}

            {/* Riwayat RO untuk PO ini + Koreksi RO */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-[#F8FAFC]">
                Riwayat Penerimaan RO ({relatedRosForSelectedPo.length})
              </h4>
              {relatedRosForSelectedPo.length === 0 ? (
                <p className="text-xs text-[#71717A] bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                  Belum ada penerimaan barang (RO) untuk PO ini.
                </p>
              ) : (
                relatedRosForSelectedPo.map((ro) => (
                  <div
                    key={ro.id}
                    className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-[#6EE7B7]">{ro.nomor_ro}</span>
                      <span className="text-[11px] text-[#A1A1AA]">
                        {formatDateId(ro.tgl_ro)} • Oleh {ro.diterima_oleh_name}
                      </span>
                    </div>
                    {ro.items.map((roi) => (
                      <div
                        key={roi.id}
                        className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06]"
                      >
                        <div>
                          <span className="text-[#E4E4E7]">{roi.nama_barang}</span>
                          <span className="text-[10px] text-[#71717A] ml-2 font-mono">{roi.ro_line_code}</span>
                          {roi.is_corrected && (
                            <span className="ml-2 text-[10px] text-[#FCD34D]">
                              (Dikoreksi: {roi.corrected_reason})
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 tabular-nums">
                          <span className="font-semibold text-[#F8FAFC]">
                            {formatQty(roi.qty_diterima)} {roi.satuan} ({formatRupiah(roi.nilai_ro)})
                          </span>
                          {canApprove && (
                            <button
                              type="button"
                              onClick={() => {
                                setCorrectingRoItem(roi);
                                setCorrectNewQty(Number(roi.qty_diterima));
                                setCorrectReason('');
                              }}
                              className="text-[11px] text-[#E8C670] hover:underline cursor-pointer"
                            >
                              Koreksi
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>

            {/* Panel Koreksi RO */}
            {correctingRoItem && canApprove && (
              <div className="bg-[#0E1117] rounded-xl border border-amber-500/35 p-4 space-y-2.5">
                <h4 className="text-xs font-semibold text-[#FCD34D]">
                  Koreksi Baris RO {correctingRoItem.ro_line_code} ({correctingRoItem.nama_barang})
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={correctNewQty}
                    onChange={(e) => setCorrectNewQty(Number(e.target.value))}
                    className="luxury-input rounded-xl px-3 py-2 text-xs tabular-nums"
                  />
                  <input
                    type="text"
                    value={correctReason}
                    onChange={(e) => setCorrectReason(e.target.value)}
                    placeholder="Alasan koreksi wajib diisi"
                    className="luxury-input sm:col-span-2 rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <TactileButton
                    variant="secondary"
                    onClick={() => setCorrectingRoItem(null)}
                    className="px-3 py-1.5 text-xs"
                  >
                    Batal
                  </TactileButton>
                  <TactileButton
                    variant="gold"
                    disabled={correctReason.trim().length < 3 || correctRo.isPending}
                    onClick={handleCorrectRo}
                    className="px-3.5 py-1.5 text-xs"
                  >
                    Simpan Koreksi & Sesuaikan Stok
                  </TactileButton>
                </div>
              </div>
            )}

            {/* Tutup PO */}
            {canApprove && !selectedPo.ditutup && selectedPo.status !== 'Diterima' && (
              <div className="bg-[#0E1117] rounded-xl border border-red-500/25 p-4 space-y-2">
                <h4 className="text-xs font-semibold text-[#FCA5A5]">Tutup PO Secara Manual</h4>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={closePoReason}
                    onChange={(e) => setClosePoReason(e.target.value)}
                    placeholder="Alasan penutupan sisa PO"
                    className="luxury-input flex-1 rounded-xl px-3 py-2 text-xs"
                  />
                  <TactileButton
                    variant="danger"
                    disabled={closePoReason.trim().length < 3 || closePo.isPending}
                    onClick={handleClosePo}
                    className="px-3.5 py-2 text-xs"
                  >
                    Tutup PO
                  </TactileButton>
                </div>
              </div>
            )}
          </div>
        )}
      </DraggableModal>

      {/* Portal Autocomplete Sparepart untuk Input PR Inline (Anti-Clipping) */}
      {activeSuggest &&
        typeof document !== 'undefined' &&
        (() => {
          const activeLine = prLines.find((l) => l.key === activeSuggest.key);
          if (!activeLine) return null;
          const suggestions = getSuggestions(activeLine.query);
          if (suggestions.length === 0) return null;
          const maxTop = Math.min(activeSuggest.top, window.innerHeight - 230);
          return createPortal(
            <div
              style={{
                position: 'fixed',
                top: `${Math.max(52, maxTop)}px`,
                left: `${Math.min(activeSuggest.left, window.innerWidth - activeSuggest.width - 12)}px`,
                width: `${activeSuggest.width}px`,
              }}
              className="z-[90] bg-[#181C26] border border-[#D4AF37]/35 rounded-xl shadow-[var(--shadow-luxury-popover)] max-h-56 overflow-y-auto py-1 lenis-scroller"
            >
              {suggestions.map((sp) => {
                const avail = Number(sp.current_stock || 0) - Number(sp.stok_reservasi || 0);
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onMouseDown={(ev) => {
                      ev.preventDefault();
                      selectSparepartForPrLine(activeSuggest.key, sp);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#141821] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#F8FAFC] truncate">{sp.part_name}</p>
                      <p className="text-[10px] font-mono text-[#A1A1AA]">
                        {sp.part_code}
                        {sp.kode_sku_accurate ? ` • SKU ${sp.kode_sku_accurate}` : ''} • {sp.category}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono text-[#E8C670] shrink-0 tabular-nums">
                      Stok {formatQty(avail)} {sp.unit}
                    </span>
                  </button>
                );
              })}
            </div>,
            document.body
          );
        })()}
    </div>
  );
};
