import React, { useEffect, useMemo, useState } from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import {
  buildAssetOption,
  buildSparepartOption,
} from '../../lib/selectOptionBuilders';
import { canApproveGudang, isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { useAssets, useSpareparts, useTechnicians } from '../../hooks/useCmmsQueries';
import {
  useApproveMaterialRequest,
  useCreateMaterialRequest,
  useCreatePR,
  useHandoverMaterialRequest,
  useMaterialRequests,
  usePurchaseOrders,
  usePurchaseRequests,
  useReceivingOrders,
  useUpdateDitRit,
  type MaterialRequest,
  type MaterialRequestItem,
} from '../../hooks/useGudangkuQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { formatMonthYearId } from '../../lib/dateFormat';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import {
  guardOfflineSubmit,
  handleSubmitNetworkError,
  OFFLINE_SUBMIT_SAFE_MESSAGE,
} from '../../hooks/useNetworkStatus';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { StatusBadge, type MierukaStatusTone } from '../../components/ui/StatusBadge';
import { SignatureCanvas, type SignatureUploadResult } from '../../components/ui/SignatureCanvas';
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

type ReqSection = 'requests' | 'dit_rit' | 'calendar';
type CalendarMode = 'dit_rit' | 'pr_po_ro';

interface ReqDraftLine {
  key: string;
  sparepart_id: string;
  nama_barang: string;
  satuan: string;
  uom_id: string;
  qty: number;
  barang_baru: boolean;
  keterangan: string;
}

interface CalendarEvent {
  id: string;
  date: string; // YYYY-MM-DD
  tag: 'REQ' | 'DIT' | 'RIT' | 'PR' | 'PO' | 'EST_TIBA' | 'RO';
  title: string;
  subtitle: string;
  tone: MierukaStatusTone;
}

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function reqStatusTone(status: MaterialRequest['status']): MierukaStatusTone {
  if (status === 'Diserahkan') return 'normal';
  if (status === 'Diajukan') return 'waspada';
  if (status === 'Disetujui') return 'info';
  return 'kritis';
}

function ditRitTone(status: MaterialRequestItem['status_dit_rit']): MierukaStatusTone {
  if (status === 'Selesai') return 'normal';
  if (status === 'Menunggu RIT') return 'info';
  if (status === 'Menunggu PR') return 'waspada';
  return 'neutral';
}

const MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const DAY_HEADERS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

export const GudangkuRequestCalendarModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const [section, setSection] = usePersistedTabSection<ReqSection>(
    parentTab.id,
    'requests',
    ['requests', 'dit_rit', 'calendar'] as const
  );
  const reqPerm = useModulePermission('gdk_request', section);
  const canOperate = isOperationalRole(currentUser?.role) && (reqPerm.create || reqPerm.edit);
  const canApprove = canApproveGudang(currentUser?.role) && (reqPerm.create || reqPerm.edit);
  const [secCollapsed, setSecCollapsed] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [reqSearch, setReqSearch] = useState('');
  const [reqStatusFilter, setReqStatusFilter] = useState('all');
  const [ditSearch, setDitSearch] = useState('');
  const [ditStatusFilter, setDitStatusFilter] = useState('all');

  // Calendar state
  const [calMode, setCalMode] = useState<CalendarMode>('dit_rit');
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth()); // 0..11
  const [selectedCalDate, setSelectedCalDate] = useState<string | null>(null);

  // Queries
  const { data: spareparts = [] } = useSpareparts();
  const { data: technicians = [] } = useTechnicians(); // Strict tanpa super_admin
  const { data: assets = [] } = useAssets();
  const { data: requests = [], isLoading: loadingReq } = useMaterialRequests(300);
  const { data: prs = [] } = usePurchaseRequests(300);
  const { data: pos = [] } = usePurchaseOrders(300);
  const { data: ros = [] } = useReceivingOrders(300);

  // Mutations
  const createReq = useCreateMaterialRequest();
  const approveReq = useApproveMaterialRequest();
  const handoverReq = useHandoverMaterialRequest();
  const updateDitRit = useUpdateDitRit();
  const createPr = useCreatePR();

  // --- Drawer: Create Material Request ---
  const [isReqFormOpen, setIsReqFormOpen] = useState(false);
  const [reqDate, setReqDate] = useState(todayIso());
  const [reqArea, setReqArea] = useState('Maintenance');
  const [reqDivisi, setReqDivisi] = useState('Maintenance');
  const [reqPrioritas, setReqPrioritas] = useState<'Low' | 'Normal' | 'High' | 'Urgent'>('Normal');
  const [reqShift, setReqShift] = useState<number>(1);
  const [reqTechId, setReqTechId] = useState('');
  const [reqTechName, setReqTechName] = useState('');
  const [reqAssetId, setReqAssetId] = useState('');
  const [reqWoMesin, setReqWoMesin] = useState('');
  const [reqNotes, setReqNotes] = useState('');
  const [reqPemohonTtd, setReqPemohonTtd] = useState<SignatureUploadResult | null>(null);
  const [reqLines, setReqLines] = useState<ReqDraftLine[]>([]);

  const matReqDraftData = useMemo(
    () => ({
      reqDate,
      reqArea,
      reqDivisi,
      reqPrioritas,
      reqShift,
      reqTechId,
      reqTechName,
      reqAssetId,
      reqWoMesin,
      reqNotes,
      reqPemohonTtd,
      reqLines,
    }),
    [
      reqDate,
      reqArea,
      reqDivisi,
      reqPrioritas,
      reqShift,
      reqTechId,
      reqTechName,
      reqAssetId,
      reqWoMesin,
      reqNotes,
      reqPemohonTtd,
      reqLines,
    ]
  );

  const matReqDraft = useLocalDraftSync({
    formKey: 'gudang_material_request',
    contextId: 'new',
    data: matReqDraftData,
    enabled: isReqFormOpen && canOperate,
    useIndexedDb: true,
    isDirty: (d) =>
      Boolean(
        d.reqNotes.trim() ||
          d.reqAssetId ||
          d.reqWoMesin.trim() ||
          d.reqPemohonTtd ||
          d.reqLines.some((ln) => ln.sparepart_id || ln.nama_barang.trim())
      ),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.reqDate === 'string' && d.reqDate) setReqDate(d.reqDate);
      if (typeof d.reqArea === 'string' && d.reqArea) setReqArea(d.reqArea);
      if (typeof d.reqDivisi === 'string' && d.reqDivisi) setReqDivisi(d.reqDivisi);
      if (d.reqPrioritas) setReqPrioritas(d.reqPrioritas);
      if (typeof d.reqShift === 'number') setReqShift(d.reqShift);
      if (typeof d.reqTechId === 'string') setReqTechId(d.reqTechId);
      if (typeof d.reqTechName === 'string') setReqTechName(d.reqTechName);
      if (typeof d.reqAssetId === 'string') setReqAssetId(d.reqAssetId);
      if (typeof d.reqWoMesin === 'string') setReqWoMesin(d.reqWoMesin);
      if (typeof d.reqNotes === 'string') setReqNotes(d.reqNotes);
      if (d.reqPemohonTtd) setReqPemohonTtd(d.reqPemohonTtd);
      if (Array.isArray(d.reqLines) && d.reqLines.length > 0) setReqLines(d.reqLines);
      setTabDirty(parentTab.id, true);
    },
  });

  // --- Drawer: Detail / Approve / Handover Request ---
  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);
  const selectedReq = useMemo(
    () => requests.find((r) => r.id === selectedReqId) || null,
    [requests, selectedReqId]
  );
  const [approveTtd, setApproveTtd] = useState<SignatureUploadResult | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [handoverTtd, setHandoverTtd] = useState<SignatureUploadResult | null>(null);
  const [handoverNote, setHandoverNote] = useState('');

  // --- Drawer: Edit DIT / RIT ---
  const [editingDitItem, setEditingDitItem] = useState<(MaterialRequestItem & { nomorPermintaan: string; namaTeknisi: string; tanggalReq: string }) | null>(null);
  const [editNomorDit, setEditNomorDit] = useState('');
  const [editTglDit, setEditTglDit] = useState('');
  const [editNomorRit, setEditNomorRit] = useState('');
  const [editTglRit, setEditTglRit] = useState('');

  const openCreateRequest = () => {
    setReqDate(todayIso());
    setReqArea('Maintenance');
    setReqDivisi('Maintenance');
    setReqPrioritas('Normal');
    setReqShift(1);
    const defaultTech = technicians.find((t) => t.id === currentUser?.id);
    setReqTechId(defaultTech?.id || '');
    setReqTechName(defaultTech?.full_name || currentUser?.full_name || '');
    setReqAssetId('');
    setReqWoMesin('');
    setReqNotes('');
    setReqPemohonTtd(null);
    setReqLines([
      {
        key: `rl-${Date.now()}`,
        sparepart_id: '',
        nama_barang: '',
        satuan: 'pcs',
        uom_id: '',
        qty: 1,
        barang_baru: false,
        keterangan: '',
      },
    ]);
    setIsReqFormOpen(true);
    setTabDirty(parentTab.id, true);
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const valid = reqLines.filter((l) => l.nama_barang.trim() && l.qty > 0);
    if (valid.length === 0) {
      setFeedback({ type: 'err', text: 'Minimal 1 barang valid wajib diisi.' });
      return;
    }
    if (!(await guardOfflineSubmit(() => matReqDraft.saveNow()))) {
      setFeedback({ type: 'err', text: OFFLINE_SUBMIT_SAFE_MESSAGE });
      return;
    }
    try {
      const res = await createReq.mutateAsync({
        tanggal: reqDate,
        area_departemen: reqArea,
        prioritas: reqPrioritas,
        technician_id: reqTechId || null,
        nama_teknisi: reqTechName || currentUser?.full_name || 'Teknisi MTC',
        no_wo_mesin: reqWoMesin.trim(),
        asset_id: reqAssetId || null,
        keterangan_tujuan: reqNotes.trim(),
        divisi_pengambil: reqDivisi,
        shift: reqShift,
        ttd_pemohon_path: reqPemohonTtd?.storagePath || '',
        ttd_pemohon_url: reqPemohonTtd?.publicUrl || '',
        items: valid.map((l) => ({
          sparepart_id: l.barang_baru ? null : l.sparepart_id || null,
          nama_barang: l.nama_barang.trim(),
          satuan: l.satuan || 'pcs',
          uom_id: l.barang_baru ? null : l.uom_id || null,
          qty: Number(l.qty),
          barang_baru: l.barang_baru || !l.sparepart_id,
          keterangan: l.keterangan.trim(),
        })),
      });
      matReqDraft.clearDraft();
      setIsReqFormOpen(false);
      setTabDirty(parentTab.id, false);
      setFeedback({ type: 'ok', text: `Permintaan ${res.nomor_permintaan} berhasil diajukan.` });
    } catch (err) {
      if (await handleSubmitNetworkError(err, () => matReqDraft.saveNow())) {
        setFeedback({ type: 'err', text: OFFLINE_SUBMIT_SAFE_MESSAGE });
        return;
      }
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal mengajukan permintaan.' });
    }
  };

  const handleApproveAction = async (action: 'Disetujui' | 'Ditolak' | 'Dibatalkan') => {
    if (!selectedReq) return;
    setFeedback(null);
    try {
      await approveReq.mutateAsync({
        request_id: selectedReq.id,
        action,
        alasan: rejectReason.trim(),
        ttd_path: approveTtd?.storagePath || '',
        ttd_url: approveTtd?.publicUrl || '',
      });
      setApproveTtd(null);
      setRejectReason('');
      setFeedback({ type: 'ok', text: `Permintaan ${selectedReq.nomor_permintaan} diperbarui menjadi ${action}.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memproses persetujuan.' });
    }
  };

  const handleHandover = async () => {
    if (!selectedReq) return;
    if (!handoverTtd) {
      setFeedback({ type: 'err', text: 'Goreskan dan simpan TTD Penyerahan terlebih dahulu.' });
      return;
    }
    setFeedback(null);
    try {
      const res = await handoverReq.mutateAsync({
        request_id: selectedReq.id,
        ttd_penyerahan_path: handoverTtd.storagePath,
        ttd_penyerahan_url: handoverTtd.publicUrl,
        catatan: handoverNote.trim(),
      });
      setHandoverTtd(null);
      setHandoverNote('');
      setFeedback({
        type: 'ok',
        text: `Permintaan ${selectedReq.nomor_permintaan} diserahkan (${res.deducted_items} item dipotong stok atomik).`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal menyerahkan barang.' });
    }
  };

  const handleCreatePrForNewItem = async (req: MaterialRequest, item: MaterialRequestItem) => {
    setFeedback(null);
    try {
      const res = await createPr.mutateAsync({
        tgl_pengajuan: todayIso(),
        proyek: `Dari Permintaan ${req.nomor_permintaan}`,
        keterangan: `Barang baru diminta oleh ${req.nama_teknisi}`,
        items: [
          {
            sparepart_id: null,
            nama_barang: item.nama_barang,
            jenis: 'Sparepart',
            asset_id: req.asset_id || null,
            mesin: req.no_wo_mesin || req.area_departemen,
            qty: Number(item.qty),
            satuan: item.satuan || 'pcs',
            harga_estimasi: 0,
            keterangan: item.keterangan || `Ref ${item.req_line_code}`,
            material_request_item_id: item.id,
          },
        ],
      });
      setFeedback({
        type: 'ok',
        text: `PR ${res.req_code} berhasil dibuat untuk barang baru "${item.nama_barang}".`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal membuat PR.' });
    }
  };

  const handleSaveDitRit = async () => {
    if (!editingDitItem) return;
    setFeedback(null);
    try {
      await updateDitRit.mutateAsync({
        req_item_id: editingDitItem.id,
        nomor_dit: editNomorDit.trim(),
        tgl_dit: editTglDit || null,
        nomor_rit: editNomorRit.trim(),
        tgl_rit: editTglRit || null,
      });
      setEditingDitItem(null);
      setFeedback({ type: 'ok', text: `Tracking DIT/RIT ${editingDitItem.req_line_code} diperbarui.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memperbarui DIT/RIT.' });
    }
  };

  // Filtered requests
  const filteredRequests = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (reqStatusFilter !== 'all' && r.status !== reqStatusFilter) return false;
      if (!q) return true;
      return (
        r.nomor_permintaan.toLowerCase().includes(q) ||
        r.req_code.toLowerCase().includes(q) ||
        r.nama_teknisi.toLowerCase().includes(q) ||
        r.no_wo_mesin.toLowerCase().includes(q) ||
        r.items.some((i) => i.nama_barang.toLowerCase().includes(q))
      );
    });
  }, [requests, reqStatusFilter, reqSearch]);

  // Flat DIT/RIT items
  const ditRitItems = useMemo(() => {
    const q = ditSearch.trim().toLowerCase();
    const flat = requests
      .filter((r) => r.status !== 'Ditolak' && r.status !== 'Dibatalkan')
      .flatMap((r) =>
        r.items.map((it) => ({
          ...it,
          nomorPermintaan: r.nomor_permintaan,
          namaTeknisi: r.nama_teknisi,
          tanggalReq: r.tanggal,
          statusReq: r.status,
        }))
      );
    return flat.filter((it) => {
      if (ditStatusFilter !== 'all' && it.status_dit_rit !== ditStatusFilter) return false;
      if (!q) return true;
      return (
        it.req_line_code.toLowerCase().includes(q) ||
        it.nomorPermintaan.toLowerCase().includes(q) ||
        it.nama_barang.toLowerCase().includes(q) ||
        it.nomor_dit.toLowerCase().includes(q) ||
        it.nomor_rit.toLowerCase().includes(q) ||
        it.namaTeknisi.toLowerCase().includes(q)
      );
    });
  }, [requests, ditStatusFilter, ditSearch]);

  // Unified Calendar events
  const calendarEventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    const push = (ev: CalendarEvent) => {
      if (!ev.date) return;
      const list = map.get(ev.date) || [];
      list.push(ev);
      map.set(ev.date, list);
    };
    const today = todayIso();

    if (calMode === 'dit_rit') {
      requests.forEach((req) => {
        push({
          id: `req-${req.id}`,
          date: req.tanggal,
          tag: 'REQ',
          title: `${req.nomor_permintaan} (${req.nama_teknisi})`,
          subtitle: `${req.items.length} item • Status: ${req.status}`,
          tone: reqStatusTone(req.status),
        });
        req.items.forEach((it) => {
          if (it.tgl_dit) {
            push({
              id: `dit-${it.id}`,
              date: it.tgl_dit,
              tag: 'DIT',
              title: `DIT ${it.nomor_dit} • ${it.nama_barang}`,
              subtitle: `${req.nomor_permintaan} • Qty ${formatQty(it.qty)} ${it.satuan}`,
              tone: 'info',
            });
          }
          if (it.tgl_rit) {
            push({
              id: `rit-${it.id}`,
              date: it.tgl_rit,
              tag: 'RIT',
              title: `RIT ${it.nomor_rit} • ${it.nama_barang}`,
              subtitle: `${req.nomor_permintaan} • Selesai oleh ${it.rit_oleh || '-'}`,
              tone: 'normal',
            });
          }
        });
      });
    } else {
      prs.forEach((pr) => {
        push({
          id: `pr-${pr.id}`,
          date: pr.tgl_pengajuan,
          tag: 'PR',
          title: pr.nomor_pr || pr.req_code,
          subtitle: `${pr.diajukan_oleh} • ${pr.items.length} baris • ${pr.status}`,
          tone: pr.status === 'Menunggu acc' ? 'waspada' : 'info',
        });
      });
      pos.forEach((po) => {
        push({
          id: `po-${po.id}`,
          date: po.tgl_po,
          tag: 'PO',
          title: `${po.nomor_po} (${po.penyedia})`,
          subtitle: `${formatRupiah(po.total)} • ${po.status}`,
          tone: 'info',
        });
        if (po.est_tiba) {
          const isOverdue = po.est_tiba < today && po.status !== 'Diterima' && po.status !== 'Ditutup';
          push({
            id: `est-${po.id}`,
            date: po.est_tiba,
            tag: 'EST_TIBA',
            title: `Est. Tiba ${po.nomor_po}`,
            subtitle: `${po.penyedia} • ${isOverdue ? 'Terlambat belum diterima penuh' : po.status}`,
            tone: isOverdue ? 'kritis' : po.status === 'Diterima' ? 'normal' : 'waspada',
          });
        }
      });
      ros.forEach((ro) => {
        push({
          id: `ro-${ro.id}`,
          date: ro.tgl_ro,
          tag: 'RO',
          title: `${ro.nomor_ro} (${ro.nomor_po})`,
          subtitle: `${ro.items.length} baris diterima oleh ${ro.diterima_oleh_name}`,
          tone: 'normal',
        });
      });
    }
    return map;
  }, [calMode, requests, prs, pos, ros]);

  const calendarGridDays = useMemo(() => {
    const first = new Date(calYear, calMonth, 1);
    const startWeekday = first.getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < startWeekday; i++) cells.push({ iso: null, day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const mStr = String(calMonth + 1).padStart(2, '0');
      const dStr = String(d).padStart(2, '0');
      cells.push({ iso: `${calYear}-${mStr}-${dStr}`, day: d });
    }
    return cells;
  }, [calYear, calMonth]);

  const pendingReqCount = requests.filter((r) => r.status === 'Diajukan' || r.status === 'Disetujui').length;
  const openDitCount = ditRitItems.filter((i) => i.status_dit_rit === 'Belum DIT' || i.status_dit_rit === 'Menunggu RIT').length;

  const secItems: SecBarItem[] = reqPerm.filterSecItems([
    {
      id: 'requests',
      label: 'Permintaan Barang',
      description: 'Ajukan, Setujui & Serahkan',
      icon: 'clipboard-list-check',
      badge: pendingReqCount,
      badgeTone: pendingReqCount > 0 ? 'waspada' : 'normal',
    },
    {
      id: 'dit_rit',
      label: 'DIT / RIT',
      description: 'Tracking barang keluar',
      icon: 'layers',
      badge: openDitCount,
      badgeTone: openDitCount > 0 ? 'gold' : 'normal',
    },
    {
      id: 'calendar',
      label: 'Kalendar Terpadu',
      description: 'DIT/RIT & PR/PO/RO',
      icon: 'calendar-check',
    },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === section)) {
      setSection(secItems[0].id as ReqSection);
    }
  }, [secItems, section]);

  const reqColumns: VirtualColumn<MaterialRequest>[] = [
    {
      key: 'no',
      header: 'Nomor Permintaan',
      width: '155px',
      sortValue: (r) => `${r.tanggal || ''} ${r.nomor_permintaan || r.req_code}`,
      filterValue: (r) => `${r.nomor_permintaan} ${r.req_code} ${formatDateId(r.tanggal)}`,
      render: (r) => (
        <div>
          <p className="font-mono text-amber-800 dark:text-amber-300 font-medium">{r.nomor_permintaan}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
            {r.req_code} • {formatDateId(r.tanggal)}
          </p>
        </div>
      ),
    },
    {
      key: 'tech',
      header: 'Teknisi & Area',
      sortValue: (r) => r.nama_teknisi || '',
      filterValue: (r) => `${r.nama_teknisi} ${r.area_departemen} Shift ${r.shift} ${r.no_wo_mesin || ''}`,
      render: (r) => (
        <div>
          <p className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{r.nama_teknisi}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {r.area_departemen} • Shift {r.shift} {r.no_wo_mesin ? `• ${r.no_wo_mesin}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Barang Diminta',
      sortValue: (r) => r.items[0]?.nama_barang || '',
      filterValue: (r) => r.items.map((i) => i.nama_barang).join(' '),
      render: (r) => {
        const hasNew = r.items.some((i) => i.barang_baru);
        return (
          <div>
            <p className="text-slate-700 dark:text-slate-200 truncate max-w-xs">
              {r.items[0]?.nama_barang || '-'}
              {r.items.length > 1 ? ` (+${r.items.length - 1} item)` : ''}
            </p>
            {hasNew && <span className="text-[10px] text-amber-800 dark:text-amber-300">Mengandung Barang Baru (Menunggu PR)</span>}
          </div>
        );
      },
    },
    {
      key: 'prio',
      header: 'Prioritas',
      width: '95px',
      align: 'center',
      sortValue: (r) => (r.prioritas === 'Urgent' ? 1 : r.prioritas === 'High' ? 2 : 3),
      filterValue: (r) => r.prioritas || '',
      render: (r) => (
        <StatusBadge
          tone={r.prioritas === 'Urgent' ? 'kritis' : r.prioritas === 'High' ? 'waspada' : 'neutral'}
          label={r.prioritas}
        />
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '120px',
      align: 'center',
      sortValue: (r) => r.status || '',
      filterValue: (r) => r.status || '',
      render: (r) => <StatusBadge tone={reqStatusTone(r.status)} label={r.status} />,
    },
  ];

  const ditColumns: VirtualColumn<(typeof ditRitItems)[number]>[] = [
    {
      key: 'line',
      header: 'ID / Permintaan',
      width: '150px',
      sortValue: (r) => `${r.nomorPermintaan || ''} ${r.req_line_code || ''}`,
      filterValue: (r) => `${r.req_line_code} ${r.nomorPermintaan}`,
      render: (r) => (
        <div>
          <p className="font-mono text-amber-800 dark:text-amber-300 font-medium">{r.req_line_code}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">{r.nomorPermintaan}</p>
        </div>
      ),
    },
    {
      key: 'item',
      header: 'Barang & Pemohon',
      sortValue: (r) => r.nama_barang || '',
      filterValue: (r) => `${r.nama_barang} ${r.namaTeknisi} ${r.satuan} ${r.nomor_pr_dibuat || ''}`,
      render: (r) => (
        <div>
          <p className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{r.nama_barang}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {r.namaTeknisi} • Qty {formatQty(r.qty)} {r.satuan}
            {r.barang_baru ? ` • Barang Baru (${r.nomor_pr_dibuat || 'Belum PR'})` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'dit',
      header: 'Nomor & Tgl DIT',
      width: '150px',
      sortValue: (r) => `${r.tgl_dit || ''} ${r.nomor_dit || ''}`,
      filterValue: (r) => `${r.nomor_dit || ''} ${formatDateId(r.tgl_dit)}`,
      render: (r) => (
        <div>
          <p className="font-mono text-slate-700 dark:text-slate-200">{r.nomor_dit || '-'}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{formatDateId(r.tgl_dit)}</p>
        </div>
      ),
    },
    {
      key: 'rit',
      header: 'Nomor & Tgl RIT',
      width: '150px',
      sortValue: (r) => `${r.tgl_rit || ''} ${r.nomor_rit || ''}`,
      filterValue: (r) => `${r.nomor_rit || ''} ${formatDateId(r.tgl_rit)}`,
      render: (r) => (
        <div>
          <p className="font-mono text-slate-700 dark:text-slate-200">{r.nomor_rit || '-'}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{formatDateId(r.tgl_rit)}</p>
        </div>
      ),
    },
    {
      key: 'st',
      header: 'Status DIT/RIT',
      width: '130px',
      align: 'center',
      sortValue: (r) => r.status_dit_rit || '',
      filterValue: (r) => r.status_dit_rit || '',
      render: (r) => <StatusBadge tone={ditRitTone(r.status_dit_rit)} label={r.status_dit_rit} />,
    },
  ];

  const handleExportDitRit = () => {
    exportRowsToExcel(
      ditRitItems.map((i) => ({
        'ID Baris': i.req_line_code,
        'No. Permintaan': i.nomorPermintaan,
        Tanggal: formatDateId(i.tanggalReq),
        Teknisi: i.namaTeknisi,
        'Kode Barang': i.part_code || '-',
        'Nama Barang': i.nama_barang,
        Qty: i.qty,
        Satuan: i.satuan,
        'Barang Baru': i.barang_baru ? 'Ya' : 'Tidak',
        'Nomor DIT': i.nomor_dit,
        'Tgl DIT': formatDateId(i.tgl_dit),
        'Nomor RIT': i.nomor_rit,
        'Tgl RIT': formatDateId(i.tgl_rit),
        'Status DIT/RIT': i.status_dit_rit,
      })),
      'Tracking_DIT_RIT',
      `Tracking_DIT_RIT_${todayIso()}.xlsx`
    );
  };

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10 flex flex-col lg:flex-row gap-4 items-start">
      <SecondarySidebar
        title="Permintaan & Kalendar"
        items={secItems}
        activeItemId={section}
        onSelect={(id) => setSection(id as ReqSection)}
        collapsed={secCollapsed}
        onToggleCollapse={() => setSecCollapsed((c) => !c)}
      />

      <div className="flex-1 min-w-0 w-full space-y-4 @container">
        <header className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            {section === 'requests'
              ? 'Permintaan Barang'
              : section === 'dit_rit'
                ? 'Tracking DIT / RIT'
                : 'Kalendar Terpadu'}
          </h1>
          <div className="flex items-center gap-2">
            {section === 'requests' && canOperate && (
              <TactileButton
                variant="gold"
                icon="plus"
                onClick={openCreateRequest}
                className="px-3.5 py-2 text-xs"
              >
                Ajukan Permintaan
              </TactileButton>
            )}
            {section === 'dit_rit' && (
              <TactileButton
                variant="secondary"
                icon="file-excel"
                onClick={handleExportDitRit}
                disabled={ditRitItems.length === 0}
                className="px-3 py-2 text-xs"
              >
                Ekspor DIT/RIT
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
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-80 hover:opacity-100 cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="sm" />
            </button>
          </div>
        )}

        {/* SECTION 1: PERMINTAAN BARANG */}
        {section === 'requests' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {['all', 'Diajukan', 'Disetujui', 'Diserahkan', 'Ditolak', 'Dibatalkan'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setReqStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                      reqStatusFilter === st
                        ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40'
                        : 'bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                  className="text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={reqSearch}
                  onChange={(e) => setReqSearch(e.target.value)}
                  placeholder="Cari No. Permintaan / Teknisi / WO"
                  className="luxury-input rounded-xl pl-9 pr-3 py-2 text-xs w-60"
                />
              </div>
            </div>

            <VirtualTable
              data={filteredRequests}
              columns={reqColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingReq}
              onRowClick={(r) => {
                setSelectedReqId(r.id);
                setApproveTtd(null);
                setHandoverTtd(null);
                setRejectReason('');
                setHandoverNote('');
              }}
              maxHeightClass="max-h-[520px]"
              emptyTitle="Belum ada Permintaan Barang"
              emptyDescription="Klik Ajukan Permintaan untuk membuat pengajuan barang baru."
              emptyIcon="clipboard-list-check"
            />
          </div>
        )}

        {/* SECTION 2: DIT / RIT */}
        {section === 'dit_rit' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {['all', 'Belum DIT', 'Menunggu RIT', 'Selesai', 'Menunggu PR'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setDitStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                      ditStatusFilter === st
                        ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40'
                        : 'bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                  className="text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={ditSearch}
                  onChange={(e) => setDitSearch(e.target.value)}
                  placeholder="Cari No. DIT / RIT / Barang"
                  className="luxury-input rounded-xl pl-9 pr-3 py-2 text-xs w-60"
                />
              </div>
            </div>

            <VirtualTable
              data={ditRitItems}
              columns={ditColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingReq}
              onRowClick={(row) => {
                setEditingDitItem(row);
                setEditNomorDit(row.nomor_dit || '');
                setEditTglDit(row.tgl_dit || todayIso());
                setEditNomorRit(row.nomor_rit || '');
                setEditTglRit(row.tgl_rit || '');
              }}
              maxHeightClass="max-h-[520px]"
              emptyTitle="Belum ada baris tracking DIT/RIT"
              emptyDescription="Setiap baris dari Permintaan Barang aktif akan muncul di sini."
              emptyIcon="layers"
            />
          </div>
        )}

        {/* SECTION 3: KALENDAR TERPADU */}
        {section === 'calendar' && (
          <div className="space-y-3">
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-[#0b1220] p-1 rounded-xl border border-slate-200 dark:border-slate-700/60">
                <button
                  type="button"
                  onClick={() => setCalMode('dit_rit')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    calMode === 'dit_rit'
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Mode DIT / RIT
                </button>
                <button
                  type="button"
                  onClick={() => setCalMode('pr_po_ro')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    calMode === 'pr_po_ro'
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Mode PR / PO / RO
                </button>
              </div>

              <div className="flex items-center gap-2">
                <TactileButton
                  variant="secondary"
                  icon="angle-small-left"
                  onClick={() => {
                    if (calMonth === 0) {
                      setCalMonth(11);
                      setCalYear((y) => y - 1);
                    } else setCalMonth((m) => m - 1);
                  }}
                  className="px-2.5 py-1.5 text-xs"
                />
                <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] min-w-36 text-center tabular-nums">
                  {formatMonthYearId(`${calYear}-${String(calMonth + 1).padStart(2, '0')}`)}
                </span>
                <TactileButton
                  variant="secondary"
                  icon="angle-small-right"
                  onClick={() => {
                    if (calMonth === 11) {
                      setCalMonth(0);
                      setCalYear((y) => y + 1);
                    } else setCalMonth((m) => m + 1);
                  }}
                  className="px-2.5 py-1.5 text-xs"
                />
                <TactileButton
                  variant="ghost"
                  onClick={() => {
                    const t = new Date();
                    setCalYear(t.getFullYear());
                    setCalMonth(t.getMonth());
                  }}
                  className="px-2.5 py-1.5 text-xs"
                >
                  Hari Ini
                </TactileButton>
              </div>
            </div>

            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
              <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b]">
                {DAY_HEADERS.map((d) => (
                  <div key={d} className="py-2.5 text-center text-[11px] font-medium text-[#475569] dark:text-slate-400">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 divide-x divide-y divide-slate-200 dark:divide-slate-700/60">
                {calendarGridDays.map((cell, idx) => {
                  if (!cell.iso) {
                    return <div key={`empty-${idx}`} className="min-h-24 bg-slate-50/50 dark:bg-[#0b1220]/50" />;
                  }
                  const evs = calendarEventsByDate.get(cell.iso) || [];
                  const isToday = cell.iso === todayIso();
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => setSelectedCalDate(cell.iso)}
                      className={`min-h-24 p-2 text-left flex flex-col gap-1 transition-colors cursor-pointer hover:bg-slate-100 dark:hover:bg-[#1e293b] ${
                        isToday ? 'bg-amber-50 dark:bg-[#f59e0b]/15' : ''
                      }`}
                    >
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          isToday ? 'text-amber-800 dark:text-amber-300 font-semibold' : 'text-[#475569] dark:text-slate-400'
                        }`}
                      >
                        {cell.day}
                      </span>
                      <div className="space-y-1 w-full">
                        {evs.slice(0, 3).map((ev) => (
                          <div
                            key={ev.id}
                            className={`px-1.5 py-0.5 rounded text-[10px] truncate border ${
                              ev.tone === 'kritis'
                                ? 'mieruka-pill-kritis'
                                : ev.tone === 'waspada'
                                ? 'mieruka-pill-waspada'
                                : ev.tone === 'normal'
                                ? 'mieruka-pill-normal'
                                : 'bg-slate-100/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/60'
                            }`}
                          >
                            <span className="font-mono mr-1">{ev.tag}</span>
                            {ev.title}
                          </div>
                        ))}
                        {evs.length > 3 && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 pl-1">+{evs.length - 3} lainnya</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SLIDE-OVER 1: FORM AJUKAN PERMINTAAN BARANG */}
      <DraggableModal
        open={isReqFormOpen}
        onClose={() => {
          setIsReqFormOpen(false);
          setTabDirty(parentTab.id, false);
        }}
        title="Ajukan Permintaan Barang"
        icon="clipboard-list-check"
        size="xl"
        isDirty={isReqFormOpen}
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => {
                setIsReqFormOpen(false);
                setTabDirty(parentTab.id, false);
              }}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              icon="check"
              disabled={createReq.isPending}
              onClick={handleSubmitRequest}
              className="px-4 py-2 text-xs"
            >
              {createReq.isPending ? 'Mengirim' : 'Kirim Permintaan'}
            </TactileButton>
          </>
        }
        tabs={[
          {
            id: 'req_info',
            label: 'Info Pemohon & Tujuan',
            icon: 'user',
            content: (
              <div className="space-y-4">
                <LocalDraftBadge
                  hasDraft={matReqDraft.hasDraft}
                  lastSavedAt={matReqDraft.lastSavedAt}
                  onResetDraft={() => {
                    matReqDraft.clearDraft();
                    setReqArea('Maintenance');
                    setReqDivisi('Maintenance');
                    setReqPrioritas('Normal');
                    setReqShift(1);
                    setReqTechId('');
                    setReqTechName('');
                    setReqAssetId('');
                    setReqWoMesin('');
                    setReqNotes('');
                    setReqPemohonTtd(null);
                    setReqLines([]);
                    setTabDirty(parentTab.id, false);
                  }}
                  compact
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Tanggal *</label>
                    <input
                      type="date"
                      value={reqDate}
                      onChange={(e) => setReqDate(e.target.value)}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Teknisi Pengambil *</label>
                    <SearchableSelect
                      value={reqTechId}
                      onChange={(val) => {
                        const t = technicians.find((x) => x.id === val);
                        setReqTechId(val);
                        if (t) setReqTechName(t.full_name);
                      }}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="">-- Pilih Teknisi (non-Super Admin) --</option>
                      {technicians.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.full_name} ({t.department || t.role})
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>
                  <div>
                    <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Prioritas</label>
                    <SearchableSelect
                      value={reqPrioritas}
                      onChange={(val) => setReqPrioritas(val as 'Low' | 'Normal' | 'High' | 'Urgent')}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="Low">Low</option>
                      <option value="Normal">Normal</option>
                      <option value="High">High</option>
                      <option value="Urgent">Urgent</option>
                    </SearchableSelect>
                  </div>
                  <div>
                    <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Area / Departemen</label>
                    <input
                      type="text"
                      value={reqArea}
                      onChange={(e) => setReqArea(e.target.value)}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Shift</label>
                    <SearchableSelect
                      value={reqShift}
                      onChange={(val) => setReqShift(Number(val))}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value={1}>Shift 1</option>
                      <option value={2}>Shift 2</option>
                      <option value={3}>Shift 3</option>
                    </SearchableSelect>
                  </div>
                  <div>
                    <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Mesin / No. WO (opsional)</label>
                    <SearchableSelect
                      value={reqAssetId}
                      recentKey="mesin"
                      placeholder="-- Pilih Mesin (opsional) --"
                      searchPlaceholder="Cari kode, nama mesin, atau area..."
                      onChange={(val) => {
                        const a = assets.find((x) => x.id === val);
                        setReqAssetId(val);
                        if (a) setReqWoMesin(`${a.asset_code} - ${a.asset_name}`);
                      }}
                      options={[
                        { value: '', label: '-- Pilih Mesin (opsional) --' },
                        ...assets.map((a) => buildAssetOption(a)),
                      ]}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">No. WO / Keterangan Mesin</label>
                    <input
                      type="text"
                      value={reqWoMesin}
                      onChange={(e) => setReqWoMesin(e.target.value)}
                      placeholder="Mis. WO-0045 / Chiller 2"
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Tujuan / Keperluan</label>
                    <input
                      type="text"
                      value={reqNotes}
                      onChange={(e) => setReqNotes(e.target.value)}
                      placeholder="Penggantian komponen / PM rutin"
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <SignatureCanvas
                  label="TTD Pemohon (opsional saat pengajuan)"
                  signerName={reqTechName || currentUser?.full_name}
                  filePrefix="gdk_req_pemohon"
                  initialPreviewUrl={reqPemohonTtd?.publicUrl}
                  onSave={(res) => setReqPemohonTtd(res)}
                  onClear={() => setReqPemohonTtd(null)}
                  height={120}
                />
              </div>
            ),
          },
          {
            id: 'req_items',
            label: `Daftar Barang (${reqLines.length})`,
            icon: 'package',
            content: (

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">Daftar Barang ({reqLines.length})</h4>
              <TactileButton
                variant="secondary"
                icon="plus"
                onClick={() =>
                  setReqLines((prev) => [
                    ...prev,
                    {
                      key: `rl-${Date.now()}-${prev.length}`,
                      sparepart_id: '',
                      nama_barang: '',
                      satuan: 'pcs',
                      uom_id: '',
                      qty: 1,
                      barang_baru: false,
                      keterangan: '',
                    },
                  ])
                }
                className="px-3 py-1.5 text-xs"
              >
                Tambah Baris
              </TactileButton>
            </div>

            {reqLines.map((line, idx) => {
              const selectedSp = !line.barang_baru
                ? spareparts.find((s) => s.id === line.sparepart_id) || null
                : null;
              const skuUomOptions = selectedSp ? getSparepartUomOptions(selectedSp) : [];
              const activeUomOpt = selectedSp
                ? resolveSparepartUomOption(selectedSp, line.uom_id, line.satuan)
                : null;
              const qtyBaseEquiv =
                selectedSp && activeUomOpt
                  ? convertQtyToBase(Number(line.qty || 0), activeUomOpt.conversion_factor)
                  : null;

              return (
                <div key={line.key} className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono text-amber-700 dark:text-amber-300">Item #{idx + 1}</span>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={line.barang_baru}
                          onChange={(e) =>
                            setReqLines((prev) =>
                              prev.map((x) =>
                                x.key === line.key
                                  ? {
                                      ...x,
                                      barang_baru: e.target.checked,
                                      sparepart_id: e.target.checked ? '' : x.sparepart_id,
                                      uom_id: e.target.checked ? '' : x.uom_id,
                                    }
                                  : x
                              )
                            )
                          }
                          className="accent-amber-600 dark:accent-[#f59e0b]"
                        />
                        Barang Baru (Menunggu PR)
                      </label>
                      {reqLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setReqLines((prev) => prev.filter((x) => x.key !== line.key))}
                          className="text-xs text-red-700 dark:text-red-300 hover:underline cursor-pointer"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>

                  {!line.barang_baru ? (
                    <SearchableSelect
                      value={line.sparepart_id}
                      recentKey="sparepart"
                      placeholder="-- Pilih dari Master Sparepart --"
                      searchPlaceholder="Cari kode, nama, rak, atau SKU..."
                      onChange={(val) => {
                        const sp = spareparts.find((s) => s.id === val);
                        setReqLines((prev) =>
                          prev.map((x) =>
                            x.key === line.key
                              ? {
                                  ...x,
                                  sparepart_id: val,
                                  nama_barang: sp ? sp.part_name : '',
                                  satuan: sp?.unit || 'pcs',
                                  uom_id: sp?.base_uom_id || '',
                                }
                              : x
                          )
                        );
                      }}
                      options={[
                        { value: '', label: '-- Pilih dari Master Sparepart --' },
                        ...spareparts
                          .filter((s) => (s.status || 'Aktif') === 'Aktif')
                          .map((sp) => buildSparepartOption(sp, { useAvailableStock: true })),
                      ]}
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  ) : (
                    <input
                      type="text"
                      value={line.nama_barang}
                      onChange={(e) =>
                        setReqLines((prev) =>
                          prev.map((x) => (x.key === line.key ? { ...x, nama_barang: e.target.value } : x))
                        )
                      }
                      placeholder="Ketik nama & spesifikasi barang baru *"
                      className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={line.qty}
                      onChange={(e) =>
                        setReqLines((prev) =>
                          prev.map((x) => (x.key === line.key ? { ...x, qty: Number(e.target.value) } : x))
                        )
                      }
                      placeholder="Qty"
                      className="luxury-input rounded-xl px-3 py-2 text-xs tabular-nums"
                    />
                    {selectedSp && skuUomOptions.length > 0 ? (
                      <SearchableSelect
                        value={activeUomOpt?.kode_satuan || line.satuan}
                        onChange={(val) => {
                          const chosen = skuUomOptions.find((o) => o.kode_satuan === val);
                          setReqLines((prev) =>
                            prev.map((x) =>
                              x.key === line.key
                                ? {
                                    ...x,
                                    satuan: chosen?.kode_satuan || val,
                                    uom_id: chosen?.uom_id || '',
                                  }
                                : x
                            )
                          );
                        }}
                        className="luxury-input rounded-xl px-3 py-2 text-xs"
                      >
                        {skuUomOptions.map((opt) => (
                          <option key={`${opt.level}-${opt.kode_satuan}`} value={opt.kode_satuan}>
                            {opt.label}
                          </option>
                        ))}
                      </SearchableSelect>
                    ) : (
                      <input
                        type="text"
                        value={line.satuan}
                        onChange={(e) =>
                          setReqLines((prev) =>
                            prev.map((x) => (x.key === line.key ? { ...x, satuan: e.target.value } : x))
                          )
                        }
                        placeholder="Satuan"
                        className="luxury-input rounded-xl px-3 py-2 text-xs"
                      />
                    )}
                    <input
                      type="text"
                      value={line.keterangan}
                      onChange={(e) =>
                        setReqLines((prev) =>
                          prev.map((x) => (x.key === line.key ? { ...x, keterangan: e.target.value } : x))
                        )
                      }
                      placeholder="Catatan baris"
                      className="luxury-input rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  {selectedSp && activeUomOpt && activeUomOpt.conversion_factor !== 1 && qtyBaseEquiv !== null && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 tabular-nums">
                      = <span className="font-semibold">{formatNumberId(qtyBaseEquiv, 2)} {selectedSp.unit}</span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
            ),
          },
        ]}
      />

      {/* MODAL 2: DETAIL, PERSETUJUAN & PENYERAHAN PERMINTAAN */}
      <DraggableModal
        open={Boolean(selectedReq)}
        onClose={() => setSelectedReqId(null)}
        title={selectedReq?.nomor_permintaan || 'Detail Permintaan'}
        icon="clipboard-list-check"
        badge={selectedReq ? <StatusBadge tone={reqStatusTone(selectedReq.status)} label={selectedReq.status} /> : undefined}
        size="lg"
        footer={
          <TactileButton variant="secondary" onClick={() => setSelectedReqId(null)} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        }
      >
        {selectedReq && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 text-xs grid grid-cols-2 gap-2">
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Area / Shift</span>
                <span className="text-[#0f172a] dark:text-[#f8fafc]">
                  {selectedReq.area_departemen} • Shift {selectedReq.shift}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">No. WO / Mesin</span>
                <span className="text-[#0f172a] dark:text-[#f8fafc]">{selectedReq.no_wo_mesin || '-'}</span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500 dark:text-slate-400 block">Tujuan / Keterangan</span>
                <span className="text-slate-700 dark:text-slate-200">{selectedReq.keterangan_tujuan || '-'}</span>
              </div>
              {selectedReq.alasan_tolak_batal && (
                <div className="col-span-2 text-red-700 dark:text-red-300">
                  Alasan Tolak/Batal: {selectedReq.alasan_tolak_batal}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Daftar Item ({selectedReq.items.length})
              </h4>
              {selectedReq.items.map((it) => (
                <div
                  key={it.id}
                  className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{it.nama_barang}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {it.req_line_code} • {it.barang_baru ? 'Barang Baru (tidak potong stok)' : it.part_code}
                    </p>
                    {it.nomor_pr_dibuat && (
                      <p className="text-[10px] text-emerald-700 dark:text-emerald-300">PR Terbuat: {it.nomor_pr_dibuat}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                      {formatQty(it.qty)} {it.satuan}
                    </span>
                    <StatusBadge tone={ditRitTone(it.status_dit_rit)} label={it.status_dit_rit} />
                    {it.barang_baru && !it.nomor_pr_dibuat && canOperate && (
                      <TactileButton
                        variant="secondary"
                        disabled={createPr.isPending}
                        onClick={() => handleCreatePrForNewItem(selectedReq, it)}
                        className="px-2.5 py-1 text-[11px]"
                      >
                        Buat PR
                      </TactileButton>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Panel Persetujuan Staff */}
            {canApprove && selectedReq.status === 'Diajukan' && (
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4 space-y-3">
                <h4 className="text-xs font-semibold text-amber-800 dark:text-amber-300">Persetujuan Staff Gudang</h4>
                <SignatureCanvas
                  label="TTD Persetujuan"
                  signerName={currentUser?.full_name}
                  filePrefix={`gdk_acc_${selectedReq.req_code}`}
                  initialPreviewUrl={approveTtd?.publicUrl}
                  onSave={(res) => setApproveTtd(res)}
                  onClear={() => setApproveTtd(null)}
                  height={110}
                />
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Catatan persetujuan / alasan jika ditolak (min 3 karakter)"
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
                <div className="flex flex-wrap justify-end gap-2">
                  <TactileButton
                    variant="danger"
                    disabled={rejectReason.trim().length < 3 || approveReq.isPending}
                    onClick={() => handleApproveAction('Ditolak')}
                    className="px-3.5 py-2 text-xs"
                  >
                    Tolak
                  </TactileButton>
                  <TactileButton
                    variant="gold"
                    icon="check"
                    disabled={approveReq.isPending}
                    onClick={() => handleApproveAction('Disetujui')}
                    className="px-4 py-2 text-xs"
                  >
                    Setujui Permintaan
                  </TactileButton>
                </div>
              </div>
            )}

            {/* Panel Penyerahan & Potong Stok Atomik */}
            {canApprove && selectedReq.status === 'Disetujui' && (
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-emerald-500/35 p-4 space-y-3">
                <h4 className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  Penyerahan Barang & Pemotongan Stok Atomik
                </h4>
                <SignatureCanvas
                  label="TTD Penyerahan (Wajib)"
                  signerName={currentUser?.full_name}
                  filePrefix={`gdk_handover_${selectedReq.req_code}`}
                  initialPreviewUrl={handoverTtd?.publicUrl}
                  onSave={(res) => setHandoverTtd(res)}
                  onClear={() => setHandoverTtd(null)}
                  height={120}
                />
                <input
                  type="text"
                  value={handoverNote}
                  onChange={(e) => setHandoverNote(e.target.value)}
                  placeholder="Catatan penyerahan (opsional)"
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
                <div className="flex justify-end">
                  <TactileButton
                    variant="emerald"
                    icon="check"
                    disabled={!handoverTtd || handoverReq.isPending}
                    onClick={handleHandover}
                    className="px-4 py-2 text-xs"
                  >
                    {handoverReq.isPending ? 'Memproses Stok' : 'Serahkan & Potong Stok'}
                  </TactileButton>
                </div>
              </div>
            )}

            {/* Preview TTD Tersimpan */}
            {(selectedReq.ttd_pemohon_url || selectedReq.ttd_persetujuan_url || selectedReq.ttd_penyerahan_url) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  { label: 'Pemohon', name: selectedReq.nama_teknisi, url: selectedReq.ttd_pemohon_url },
                  { label: 'Persetujuan', name: selectedReq.persetujuan_oleh_name, url: selectedReq.ttd_persetujuan_url },
                  { label: 'Penyerahan', name: selectedReq.diserahkan_oleh_name, url: selectedReq.ttd_penyerahan_url },
                ]
                  .filter((s) => Boolean(s.url))
                  .map((sig) => (
                    <div key={sig.label} className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-2.5 text-center">
                      <p className="text-[10px] text-[#475569] dark:text-slate-400 mb-1.5">TTD {sig.label}</p>
                      <div className="bg-[#F4F4F5] rounded-lg p-1.5 flex items-center justify-center h-16">
                        <img src={sig.url} alt={`TTD ${sig.label}`} className="max-h-14 object-contain" />
                      </div>
                      <p className="text-[11px] text-[#0f172a] dark:text-[#f8fafc] mt-1 truncate">{sig.name || '-'}</p>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </DraggableModal>

      {/* MODAL 3: UPDATE DIT / RIT */}
      <DraggableModal
        open={Boolean(editingDitItem)}
        onClose={() => setEditingDitItem(null)}
        title={editingDitItem ? `Tracking DIT / RIT • ${editingDitItem.req_line_code}` : 'DIT / RIT'}
        icon="layers"
        size="md"
        footer={
          <>
            <TactileButton variant="secondary" onClick={() => setEditingDitItem(null)} className="px-4 py-2 text-xs">
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              icon="check"
              disabled={updateDitRit.isPending}
              onClick={handleSaveDitRit}
              className="px-4 py-2 text-xs"
            >
              Simpan DIT/RIT
            </TactileButton>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Nomor DIT</label>
              <input
                type="text"
                value={editNomorDit}
                onChange={(e) => setEditNomorDit(e.target.value)}
                placeholder="Mis. DIT-2026-001"
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Tanggal DIT</label>
              <input
                type="date"
                value={editTglDit}
                onChange={(e) => setEditTglDit(e.target.value)}
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Nomor RIT</label>
              <input
                type="text"
                value={editNomorRit}
                onChange={(e) => setEditNomorRit(e.target.value)}
                placeholder="Mis. RIT-2026-001"
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Tanggal RIT</label>
              <input
                type="date"
                value={editTglRit}
                onChange={(e) => setEditTglRit(e.target.value)}
                className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Status otomatis berpindah: Belum DIT → Menunggu RIT (saat Nomor DIT terisi) → Selesai (saat Nomor DIT dan RIT terisi). Nomor DIT/RIT otomatis disinkronkan ke Pergerakan Stok.
          </p>
        </div>
      </DraggableModal>

      {/* MODAL 4: DETAIL TANGGAL KALENDAR */}
      <DraggableModal
        open={Boolean(selectedCalDate)}
        onClose={() => setSelectedCalDate(null)}
        title={selectedCalDate ? `Jadwal ${formatDateId(selectedCalDate)}` : 'Detail Tanggal'}
        icon="calendar-check"
        size="md"
        footer={
          <TactileButton variant="secondary" onClick={() => setSelectedCalDate(null)} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        }
      >
        {selectedCalDate && (
          <div className="space-y-2.5">
            {(calendarEventsByDate.get(selectedCalDate) || []).length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                Tidak ada aktivitas tercatat pada tanggal ini.
              </p>
            ) : (
              (calendarEventsByDate.get(selectedCalDate) || []).map((ev) => (
                <div
                  key={ev.id}
                  className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{ev.title}</p>
                    <p className="text-[11px] text-[#475569] dark:text-slate-400">{ev.subtitle}</p>
                  </div>
                  <StatusBadge tone={ev.tone} label={ev.tag} />
                </div>
              ))
            )}
          </div>
        )}
      </DraggableModal>
    </div>
  );
};
