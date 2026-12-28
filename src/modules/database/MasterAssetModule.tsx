import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AssetDivisi,
  AssetGedungArea,
  AssetKritikalitas,
  AssetLokasi,
  EquipmentNumberingMode,
  MachineIssueReport,
  MasterAssetFull,
  QrPrintLogRow,
  fetchPreviewMasterAutoNumber,
  useDeleteAsset,
  useMachineInitials,
  useMachineIssueReports,
  useMasterAssetsWithSpecs,
  useMigrateLegacyAssetCodes,
  useQrPrintLogs,
  useSaveAssetWithSpec,
  useSaveMachineInitial,
  useToggleAssetNumberingMode,
  useVendors,
} from '../../hooks/useMasterDatabaseQueries';
import {
  type MasterBuildingRecord,
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
import { usePmPlans } from '../../hooks/useMaintenanceQueries';
import { getErrorMessage, supabase } from '../../lib/supabase';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { buildMachineIssueQrUrl, generateQrDataUrl } from '../../lib/qrUtils';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { HighlightText } from '../../components/ui/HighlightText';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { ImageFileUploader } from '../../components/ui/ImageFileUploader';
import { RoomSearchCombobox } from '../../components/ui/RoomSearchCombobox';
import {
  buildEquipmentBuildingOptions,
  calcNextEquipmentPreview,
  deriveBuildingShortCode,
  extractEqpSequenceNumber,
  extractInitialPrefixFromAbbr,
  findSmallestMissingSeq,
  formatBuildingDropdownLabel,
  formatProcurementPeriodFromMonthInput,
  getBuildingShortCode,
  isStandardEqpCode,
  lookupMachineInitial,
  normalizeMachineAbbr,
  normalizeRoomCodeNoDash,
  normalizeUppercaseCode,
  parseMonthInputFromProcurementPeriod,
  resolveMachineAbbrV2,
} from '../../lib/masterAutoNumber';
import {
  deriveAssetGedungAreaFromBuilding,
  doesAssetBelongToBuilding,
  doesAssetBelongToRoom,
  doesBuildingBelongToPmGroup,
  doesRoomBelongToBuilding,
  filterAndSortRoomsByBuilding,
  formatPmGroupDisplayLabel,
  getAssetLocationAudit,
  isAssetLocationIncomplete,
  resolveAssetBuildingId,
  resolveAssetPmGroup,
  syncEqpCodeSegments,
} from '../../lib/roomCascading';
import { matchesSmartSearch } from '../../lib/smartSearch';
import { QrLabelPrintModal, QrPrintableItem } from '../../components/qr/QrLabelPrintModal';
import { QrScannerModal } from '../../components/qr/QrScannerModal';
import { QrIssueReportScreen } from '../../components/qr/QrIssueReportScreen';

interface Props {
  parentTab: WorkspaceTab;
}

type AssetSecView =
  | 'all'
  | 'Mesin LBI 1'
  | 'Mesin LBI 2'
  | 'Fac & Utl LBI 1'
  | 'Fac & Utl LBI 2'
  | 'qr_reports'
  | 'qr_logs';

interface AssetFormState {
  id?: string;
  system_code: string;
  numbering_mode: EquipmentNumberingMode;
  procurement_month: string; // format HTML month input 'YYYY-MM' (kosong => '000000')
  room_id: string | null;
  room_code: string; // format tanpa strip: 'RM01', fallback 'RM00'
  physical_position: string;
  machine_abbr: string;
  building_id: string;
  building_code: string;
  asset_code: string;
  asset_name: string;
  divisi: AssetDivisi;
  gedung_area: AssetGedungArea;
  lokasi: AssetLokasi;
  area_proses: string;
  status: string;
  ikut_pm: boolean;
  no_urut_pm: string;
  id_equipment: string;
  tgl_nonaktif_pm: string;
  catatan_pm: string;
  tgl_disposan: string;
  ket_disposan: string;
  // Spek Mesin
  kritikalitas: AssetKritikalitas;
  merk: string;
  model: string;
  no_seri: string;
  tahun: string;
  kapasitas: string;
  daya: string;
  tegangan: string;
  vendor: string;
  tgl_instalasi: string;
  manual_url: string;
  komponen_utama: string;
  spek_lain: string;
  catatan: string;
  foto_path: string;
  foto_url: string;
}

function createEmptyAssetForm(
  defaultLokasi: AssetLokasi = 'Mesin LBI 1',
  defaultBuilding: MasterBuildingRecord | null = null
): AssetFormState {
  const isLbi2 = defaultLokasi.includes('LBI 2');
  const isFac = defaultLokasi.startsWith('Fac');
  const defaultGedung: AssetGedungArea = defaultBuilding
    ? deriveAssetGedungAreaFromBuilding(defaultBuilding, isLbi2 ? 'LBI 2 - Mandu' : 'LBI 1')
    : isLbi2
      ? 'LBI 2 - Mandu'
      : 'LBI 1';
  const defaultDivisi: AssetDivisi = isFac ? 'Facility' : 'Mesin Produksi';
  return {
    system_code: '',
    numbering_mode: 'manual',
    procurement_month: '',
    room_id: null,
    room_code: 'RM00',
    physical_position: '',
    machine_abbr: '',
    building_id: defaultBuilding?.id || '',
    building_code: defaultBuilding
      ? getBuildingShortCode(defaultBuilding, defaultDivisi)
      : '',
    asset_code: '',
    asset_name: '',
    divisi: defaultDivisi,
    gedung_area: defaultGedung,
    lokasi: deriveLokasi(defaultGedung, defaultDivisi),
    area_proses: '',
    status: 'Operasional',
    ikut_pm: true,
    no_urut_pm: '',
    id_equipment: '',
    tgl_nonaktif_pm: '',
    catatan_pm: '',
    tgl_disposan: '',
    ket_disposan: '',
    kritikalitas: 'Medium',
    merk: '',
    model: '',
    no_seri: '',
    tahun: '',
    kapasitas: '',
    daya: '',
    tegangan: '',
    vendor: '',
    tgl_instalasi: '',
    manual_url: '',
    komponen_utama: '',
    spek_lain: '',
    catatan: '',
    foto_path: '',
    foto_url: '',
  };
}

function deriveLokasi(gedung: AssetGedungArea, divisi: AssetDivisi): AssetLokasi {
  const isLbi2 = gedung.startsWith('LBI 2');
  const isFacUtl = divisi === 'Facility' || divisi === 'Utility';
  if (isLbi2 && isFacUtl) return 'Fac & Utl LBI 2';
  if (isLbi2) return 'Mesin LBI 2';
  if (isFacUtl) return 'Fac & Utl LBI 1';
  return 'Mesin LBI 1';
}

export const MasterAssetModule: React.FC<Props> = ({ parentTab }) => {
  const queryClient = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const pendingAssetCardId = useTabStore((s) => s.pendingAssetCardId);
  const setPendingAssetCardId = useTabStore((s) => s.setPendingAssetCardId);
  const pendingAssetFilter = useTabStore((s) => s.pendingAssetFilter);
  const setPendingAssetFilter = useTabStore((s) => s.setPendingAssetFilter);
  const assetPerm = useModulePermission('master_asset', 'mesin');
  const isAdminLevel = isAdminOrSuper(currentUser?.role);
  const canEdit = isAdminLevel && (assetPerm.create || assetPerm.edit);
  const canOperate = isOperationalRole(currentUser?.role) && (assetPerm.create || assetPerm.edit);

  const { data: assets = [], isLoading } = useMasterAssetsWithSpecs();
  const { data: buildings = [] } = useMasterBuildings();
  const { data: areas = [] } = useMasterAreas();
  const { data: rooms = [] } = useMasterRooms();
  const { data: machineInitials = [] } = useMachineInitials();
  const { data: issueReports = [], isLoading: loadingReports } = useMachineIssueReports();
  const { data: printLogs = [], isLoading: loadingLogs } = useQrPrintLogs();
  const { data: vendors = [] } = useVendors();
  const { data: pmPlans = [] } = usePmPlans();
  const saveAsset = useSaveAssetWithSpec();
  const deleteAsset = useDeleteAsset();
  const toggleNumberingMode = useToggleAssetNumberingMode();
  const migrateLegacyCodes = useMigrateLegacyAssetCodes();
  const saveMachineInitial = useSaveMachineInitial();

  const [togglingAssetId, setTogglingAssetId] = useState<string | null>(null);
  const [migrateModalOpen, setMigrateModalOpen] = useState(false);

  // Quick-Add Inisial (+) langsung di dalam form Kartu Mesin
  const [quickInitialOpen, setQuickInitialOpen] = useState(false);
  const [quickInitialForm, setQuickInitialForm] = useState({
    keyword_nama_mesin: '',
    inisial: '',
    keterangan: '',
  });

  const [secView, setSecView] = useState<AssetSecView>('all');
  const [secCollapsed, setSecCollapsed] = useState(false);

  const [search, setSearch] = useState('');
  const [filterBuildingId, setFilterBuildingId] = useState<string>('all');
  const [filterRoomId, setFilterRoomId] = useState<string>('all');
  const [filterInitial, setFilterInitial] = useState<string>('all');
  const [filterDivisi, setFilterDivisi] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [onlyIncompleteLocation, setOnlyIncompleteLocation] = useState<boolean>(false);
  const [onlyWithoutPmPlan, setOnlyWithoutPmPlan] = useState<boolean>(false);
  const [lastConsumedFilterNonce, setLastConsumedFilterNonce] = useState<number>(0);

  // Terima drill-down filter instan 0ms saat render (tanpa 1 frame kedip & tanpa cascading effect)
  if (pendingAssetFilter && pendingAssetFilter.nonce !== lastConsumedFilterNonce) {
    setLastConsumedFilterNonce(pendingAssetFilter.nonce);
    setSecView(pendingAssetFilter.secView || 'all');
    setFilterBuildingId(pendingAssetFilter.buildingId || 'all');
    setFilterRoomId(pendingAssetFilter.roomId || 'all');
    setOnlyIncompleteLocation(isAdminLevel && Boolean(pendingAssetFilter.incompleteLocationOnly));
    setOnlyWithoutPmPlan(isAdminLevel && Boolean(pendingAssetFilter.withoutPmPlanOnly));
    setFilterInitial('all');
    setFilterDivisi('all');
    setFilterStatus('all');
    setSearch('');
  }

  // Batch QR Selection
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [qrPrintItems, setQrPrintItems] = useState<QrPrintableItem[] | null>(null);

  // SlideOver Detail / Form Mesin + Spek
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'info' | 'spek' | 'qr'>('info');
  const [formState, setFormState] = useState<AssetFormState>(() => createEmptyAssetForm());
  const [formDirty, setFormDirty] = useState(false);

  const assetDraft = useLocalDraftSync<AssetFormState>({
    formKey: 'master_asset',
    contextId: formState.id || 'new',
    data: formState,
    enabled: drawerOpen && canEdit,
    useIndexedDb: true,
    isDirty: (d) => Boolean(d.asset_name.trim() || d.merk.trim() || d.model.trim() || d.foto_url),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      setFormState((prev) => ({ ...prev, ...d }));
      setFormDirty(true);
    },
  });
  const [drawerQrPreview, setDrawerQrPreview] = useState<string>('');
  const [serverAssetPreview, setServerAssetPreview] = useState<{
    system_code?: string;
    next_eqp_seq?: number;
  } | null>(null);

  const activeBuildings = useMemo(
    () => buildings.filter((b) => b.is_active !== false),
    [buildings]
  );

  const buildingOptions = useMemo(
    () => buildEquipmentBuildingOptions(activeBuildings),
    [activeBuildings]
  );

  const buildingByIdMap = useMemo(() => {
    const map = new Map<string, MasterBuildingRecord>();
    for (const b of buildings) map.set(b.id, b);
    return map;
  }, [buildings]);

  const roomByIdMap = useMemo(() => {
    const map = new Map<string, (typeof rooms)[number]>();
    for (const r of rooms) map.set(r.id, r);
    return map;
  }, [rooms]);

  // Mode Edit & Restore Draft safe resolution: jika `building_id` belum terisi pada data lama,
  // resolusi deterministik dari `room_id`/`building_code` TANPA me-reset ruangan yang tersimpan.
  const effectiveFormBuildingId = useMemo(() => {
    if (formState.building_id) return formState.building_id;
    if (!formState.room_id && !formState.building_code.trim()) return '';
    return resolveAssetBuildingId(
      {
        building_id: formState.building_id || null,
        room_id: formState.room_id,
        area_id: null,
        building_code: formState.building_code,
        gedung_area: formState.gedung_area,
        lokasi: formState.lokasi,
        divisi: formState.divisi,
        master_rooms: null,
      },
      buildings,
      rooms,
      areas
    );
  }, [
    formState.building_id,
    formState.room_id,
    formState.building_code,
    formState.gedung_area,
    formState.lokasi,
    formState.divisi,
    buildings,
    rooms,
    areas,
  ]);

  const selectedFormBuilding = useMemo(
    () => (effectiveFormBuildingId ? buildingByIdMap.get(effectiveFormBuildingId) || null : null),
    [effectiveFormBuildingId, buildingByIdMap]
  );

  // Selalu prioritaskan `kode_singkat` langsung dari Master Gedung terpilih di database
  const effectiveFormBuildingCode = useMemo(() => {
    if (selectedFormBuilding) {
      return getBuildingShortCode(selectedFormBuilding, formState.divisi);
    }
    if (formState.building_code.trim()) return formState.building_code.trim();
    return '';
  }, [selectedFormBuilding, formState.divisi, formState.building_code]);

  const procurementPeriod = useMemo(
    () => formatProcurementPeriodFromMonthInput(formState.procurement_month),
    [formState.procurement_month]
  );

  const existingEqpSeq = useMemo(
    () => (formState.id ? extractEqpSequenceNumber(formState.asset_code) : null),
    [formState.id, formState.asset_code]
  );

  useEffect(() => {
    if (!drawerOpen) return;
    let active = true;
    void fetchPreviewMasterAutoNumber('asset', '').then((res) => {
      if (!active || !res) return;
      setServerAssetPreview({
        system_code: typeof res.system_code === 'string' ? res.system_code : undefined,
        next_eqp_seq: typeof res.next_eqp_seq === 'number' ? res.next_eqp_seq : undefined,
      });
    });
    return () => {
      active = false;
    };
  }, [drawerOpen, assets.length]);

  const localEquipmentPreview = useMemo(
    () =>
      calcNextEquipmentPreview(assets, {
        machineName: formState.asset_name,
        machineAbbr: formState.machine_abbr,
        procurementPeriod,
        buildingId: effectiveFormBuildingId || null,
        roomId: formState.room_id,
        roomCode: formState.room_code,
        buildingCode: effectiveFormBuildingCode,
        mode: formState.numbering_mode,
        initials: machineInitials,
        excludeAssetId: formState.id,
        overrideSeq:
          formState.id && existingEqpSeq
            ? existingEqpSeq
            : !formState.id
            ? serverAssetPreview?.next_eqp_seq
            : undefined,
      }),
    [
      assets,
      formState.asset_name,
      formState.machine_abbr,
      procurementPeriod,
      effectiveFormBuildingId,
      formState.room_id,
      formState.room_code,
      effectiveFormBuildingCode,
      formState.numbering_mode,
      machineInitials,
      formState.id,
      existingEqpSeq,
      serverAssetPreview?.next_eqp_seq,
    ]
  );

  const effectiveSystemCode = formState.id
    ? formState.system_code || localEquipmentPreview.systemCode
    : serverAssetPreview?.system_code || localEquipmentPreview.systemCode;

  const effectiveMachineAbbr =
    formState.numbering_mode === 'auto'
      ? localEquipmentPreview.machineAbbr
      : formState.machine_abbr;

  const effectiveAssetCode =
    formState.numbering_mode === 'auto'
      ? localEquipmentPreview.assetCode
      : formState.asset_code;

  const legacyNonEqpAssets = useMemo(
    () => assets.filter((a) => !isStandardEqpCode(a.asset_code)),
    [assets]
  );

  const toolbarRelevantBuildings = useMemo(() => {
    const base =
      secView === 'Mesin LBI 1' ||
      secView === 'Mesin LBI 2' ||
      secView === 'Fac & Utl LBI 1' ||
      secView === 'Fac & Utl LBI 2'
        ? activeBuildings.filter((b) => doesBuildingBelongToPmGroup(b, secView))
        : activeBuildings;
    // Pastikan gedung nonaktif tetap tampil sementara bila dipilih lewat drill-down dari Master Gedung
    if (
      filterBuildingId !== 'all' &&
      !base.some((b) => b.id === filterBuildingId)
    ) {
      const inactiveSelected = buildingByIdMap.get(filterBuildingId);
      if (
        inactiveSelected &&
        (secView === 'all' ||
          secView === 'qr_reports' ||
          secView === 'qr_logs' ||
          doesBuildingBelongToPmGroup(inactiveSelected, secView))
      ) {
        return [inactiveSelected, ...base];
      }
    }
    return base;
  }, [activeBuildings, secView, filterBuildingId, buildingByIdMap]);

  // Jaga agar filter Gedung & Ruangan tidak terjebak pada ID gedung/ruangan yang sudah dihapus atau beda grup
  const effectiveFilterBuildingId = useMemo(() => {
    if (filterBuildingId === 'all') return 'all';
    if (buildings.length > 0 && !toolbarRelevantBuildings.some((b) => b.id === filterBuildingId)) {
      return 'all';
    }
    return filterBuildingId;
  }, [filterBuildingId, buildings.length, toolbarRelevantBuildings]);

  // Filter Ruangan (RMXX) pada toolbar Master Equipment: ketat per Gedung terpilih + Natural Sort
  const filterRoomOptions = useMemo(() => {
    if (effectiveFilterBuildingId === 'all') return [];
    const scoped = filterAndSortRoomsByBuilding(rooms, { buildingId: effectiveFilterBuildingId });
    const opts = scoped.map((r) => {
      const code = normalizeRoomCodeNoDash(r.room_code);
      return {
        id: r.id,
        code,
        label: `${code} — ${r.room_name}`,
      };
    });
    // Tetap dukung drill-down ke ruangan yang saat ini nonaktif
    if (filterRoomId !== 'all' && !opts.some((o) => o.id === filterRoomId)) {
      const inactiveRoom = roomByIdMap.get(filterRoomId);
      if (
        inactiveRoom &&
        doesRoomBelongToBuilding(inactiveRoom, { buildingId: effectiveFilterBuildingId })
      ) {
        const code = normalizeRoomCodeNoDash(inactiveRoom.room_code);
        opts.unshift({
          id: inactiveRoom.id,
          code,
          label: `${code} — ${inactiveRoom.room_name} [Nonaktif]`,
        });
      }
    }
    return opts;
  }, [rooms, effectiveFilterBuildingId, filterRoomId, roomByIdMap]);

  const effectiveFilterRoomId = useMemo(() => {
    if (effectiveFilterBuildingId === 'all' || filterRoomId === 'all') return 'all';
    if (rooms.length > 0 && !filterRoomOptions.some((r) => r.id === filterRoomId)) {
      return 'all';
    }
    return filterRoomId;
  }, [effectiveFilterBuildingId, filterRoomId, rooms.length, filterRoomOptions]);

  const filterInitialOptions = useMemo(() => {
    const set = new Set<string>();
    for (const init of machineInitials) {
      if (init.inisial) set.add(init.inisial.toUpperCase());
    }
    for (const a of assets) {
      const p = extractInitialPrefixFromAbbr(a.machine_abbr);
      if (p) set.add(p);
    }
    return Array.from(set).sort();
  }, [machineInitials, assets]);

  // Scanner & Embedded QR Issue Form
  const [scannerOpen, setScannerOpen] = useState(false);
  const [reportMachineCode, setReportMachineCode] = useState<string | null>(null);
  const [inspectedReport, setInspectedReport] = useState<MachineIssueReport | null>(null);

  useEffect(() => {
    setTabDirty(parentTab.id, formDirty);
  }, [formDirty, parentTab.id, setTabDirty]);

  const effectiveQrIdentifier = (formState.id || effectiveAssetCode).trim();

  useEffect(() => {
    if (!drawerOpen || !effectiveQrIdentifier) {
      return;
    }
    let active = true;
    void generateQrDataUrl(buildMachineIssueQrUrl(effectiveQrIdentifier), 280).then((url) => {
      if (active) setDrawerQrPreview(url);
    });
    return () => {
      active = false;
    };
  }, [drawerOpen, effectiveQrIdentifier]);

  const effectiveDrawerQr =
    drawerOpen && effectiveQrIdentifier ? drawerQrPreview : '';

  const countsByLokasi = useMemo(() => {
    const map: Record<string, number> = {
      'Mesin LBI 1': 0,
      'Mesin LBI 2': 0,
      'Fac & Utl LBI 1': 0,
      'Fac & Utl LBI 2': 0,
    };
    assets.forEach((a) => {
      const grp = resolveAssetPmGroup(a, buildings, rooms, areas);
      if (map[grp] !== undefined) map[grp] += 1;
    });
    return map;
  }, [assets, buildings, rooms, areas]);

  const newReportCount = useMemo(
    () => issueReports.filter((r) => r.status === 'Baru').length,
    [issueReports]
  );

  const secItems: SecBarItem[] = useMemo(
    () => [
      {
        id: 'all',
        label: 'Semua Aset',
        description: 'Seluruh LBI 1 & LBI 2',
        icon: 'apps',
        badge: assets.length,
        badgeTone: 'gold',
      },
      {
        id: 'Mesin LBI 1',
        label: 'Mesin LBI 1',
        description: 'Produksi LBI 1',
        icon: 'microchip',
        badge: countsByLokasi['Mesin LBI 1'],
      },
      {
        id: 'Mesin LBI 2',
        label: 'Mesin LBI 2',
        description: 'Mandu & Seaweed',
        icon: 'microchip',
        badge: countsByLokasi['Mesin LBI 2'],
      },
      {
        id: 'Fac & Utl LBI 1',
        label: 'Fac & Utl LBI 1',
        description: 'Facility & Utility 1',
        icon: 'building',
        badge: countsByLokasi['Fac & Utl LBI 1'],
      },
      {
        id: 'Fac & Utl LBI 2',
        label: 'Fac & Utl LBI 2',
        description: 'Facility & Utility 2',
        icon: 'building',
        badge: countsByLokasi['Fac & Utl LBI 2'],
      },
      {
        id: 'qr_reports',
        label: 'Laporan QR Masuk',
        description: 'Laporan scan lantai',
        icon: 'shield-exclamation',
        badge: newReportCount,
        badgeTone: newReportCount > 0 ? 'kritis' : 'neutral',
      },
      {
        id: 'qr_logs',
        label: 'Riwayat Cetak QR',
        description: 'Log label 50×50 mm',
        icon: 'print',
        badge: printLogs.length,
      },
    ],
    [assets.length, countsByLokasi, newReportCount, printLogs.length]
  );

  // Index aset yang sudah memiliki Plan PM aktif (sinkron 100% dengan computePmDataset)
  const activePmAssetIds = useMemo(() => {
    const ids = new Set<string>();
    const byName = new Map<string, string>();
    const byLocName = new Map<string, string>();
    for (const a of assets) {
      const nk = a.asset_name.trim().toLowerCase();
      const lk = a.lokasi.trim().toLowerCase();
      byLocName.set(`${lk}|${nk}`, a.id);
      if (nk && !byName.has(nk)) byName.set(nk, a.id);
    }
    for (const p of pmPlans) {
      if (!p.is_active || p.is_deleted) continue;
      if (p.asset_id) {
        ids.add(p.asset_id);
        continue;
      }
      const nk = String(p.mesin || '').trim().toLowerCase();
      const lk = String(p.lokasi || '').trim().toLowerCase();
      const matched = byLocName.get(`${lk}|${nk}`) || byName.get(nk);
      if (matched) ids.add(matched);
    }
    return ids;
  }, [assets, pmPlans]);

  // Jumlah mesin dengan lokasi belum lengkap & jumlah mesin aktif (Ikut PM) yang belum punya Plan PM
  const { incompleteLocationCount, withoutPmPlanCount } = useMemo(() => {
    if (!isAdminLevel) return { incompleteLocationCount: 0, withoutPmPlanCount: 0 };
    let incCount = 0;
    let noPlanCount = 0;
    for (const a of assets) {
      if (
        secView !== 'all' &&
        secView !== 'qr_reports' &&
        secView !== 'qr_logs' &&
        resolveAssetPmGroup(a, buildings, rooms, areas) !== secView
      ) {
        continue;
      }
      if (isAssetLocationIncomplete(a, buildings, rooms)) {
        incCount += 1;
      }
      if (a.status !== 'Disposed' && a.ikut_pm !== false && !activePmAssetIds.has(a.id)) {
        noPlanCount += 1;
      }
    }
    return { incompleteLocationCount: incCount, withoutPmPlanCount: noPlanCount };
  }, [isAdminLevel, assets, secView, buildings, rooms, areas, activePmAssetIds]);

  const filteredAssets = useMemo(() => {
    const trimmedQuery = search.trim();
    return assets.filter((a) => {
      if (
        secView !== 'all' &&
        secView !== 'qr_reports' &&
        secView !== 'qr_logs' &&
        resolveAssetPmGroup(a, buildings, rooms, areas) !== secView
      ) {
        return false;
      }
      if (isAdminLevel && onlyIncompleteLocation) {
        if (!isAssetLocationIncomplete(a, buildings, rooms)) return false;
      }
      if (isAdminLevel && onlyWithoutPmPlan) {
        if (a.status === 'Disposed' || a.ikut_pm === false || activePmAssetIds.has(a.id)) {
          return false;
        }
      }
      if (effectiveFilterBuildingId !== 'all') {
        if (!doesAssetBelongToBuilding(a, effectiveFilterBuildingId, buildings, rooms, areas)) {
          return false;
        }
      }
      if (effectiveFilterRoomId !== 'all') {
        if (!doesAssetBelongToRoom(a, effectiveFilterRoomId, buildings, rooms, areas)) {
          return false;
        }
      }
      if (filterInitial !== 'all') {
        const initPrefix = extractInitialPrefixFromAbbr(a.machine_abbr);
        if (initPrefix !== filterInitial) return false;
      }
      if (filterDivisi !== 'all' && a.divisi !== filterDivisi) return false;
      if (filterStatus !== 'all' && a.status !== filterStatus) return false;
      if (!trimmedQuery) return true;

      const resolvedBldgId = resolveAssetBuildingId(a, buildings, rooms, areas);
      const bldgObj = resolvedBldgId ? buildingByIdMap.get(resolvedBldgId) : null;
      const bldgCode = bldgObj
        ? getBuildingShortCode(bldgObj, a.divisi)
        : a.building_code || deriveBuildingShortCode(a.gedung_area, a.divisi);
      const bldgName = bldgObj?.building_name || a.gedung_area || '';
      const linkedRoomName =
        a.master_rooms?.room_name || (a.room_id ? roomByIdMap.get(a.room_id)?.room_name || '' : '');
      const linkedRoomCode = normalizeRoomCodeNoDash(a.master_rooms?.room_code || a.room_code);

      return matchesSmartSearch(trimmedQuery, [
        a.asset_code,
        a.system_code,
        a.legacy_machine_id,
        a.machine_abbr,
        a.building_code,
        bldgCode,
        bldgName,
        linkedRoomCode,
        linkedRoomName,
        a.physical_position,
        a.procurement_period,
        a.asset_name,
        a.area_proses,
        a.id_equipment,
        a.divisi,
        a.lokasi,
        formatPmGroupDisplayLabel(resolveAssetPmGroup(a, buildings, rooms, areas)),
        a.asset_specs?.merk,
        a.asset_specs?.model,
        a.asset_specs?.kapasitas,
      ]);
    });
  }, [
    assets,
    buildings,
    rooms,
    areas,
    secView,
    isAdminLevel,
    onlyIncompleteLocation,
    onlyWithoutPmPlan,
    activePmAssetIds,
    effectiveFilterBuildingId,
    effectiveFilterRoomId,
    filterInitial,
    filterDivisi,
    filterStatus,
    search,
    buildingByIdMap,
    roomByIdMap,
  ]);

  const selectedPrintableAssets: QrPrintableItem[] = useMemo(() => {
    return filteredAssets
      .filter((a) => selectedIds[a.id])
      .map((a) => ({
        id: a.id,
        asset_id: a.id,
        code: a.asset_code,
        name: a.asset_name,
        lokasi: a.gedung_area || a.lokasi || a.building_code || 'LBI',
      }));
  }, [filteredAssets, selectedIds]);

  const openNewAssetDrawer = () => {
    if (!canEdit) return;
    const defaultLoc: AssetLokasi =
      secView === 'Mesin LBI 1' ||
      secView === 'Mesin LBI 2' ||
      secView === 'Fac & Utl LBI 1' ||
      secView === 'Fac & Utl LBI 2'
        ? secView
        : 'Mesin LBI 1';
    // Pre-pilih gedung hanya jika user sedang memfilter gedung spesifik di toolbar (100% dinamis dari DB)
    const preselectedBuilding =
      effectiveFilterBuildingId !== 'all'
        ? activeBuildings.find((b) => b.id === effectiveFilterBuildingId) || null
        : null;
    setFormState(createEmptyAssetForm(defaultLoc, preselectedBuilding));
    setQuickInitialOpen(false);
    setFormDirty(false);
    setDrawerTab('info');
    setDrawerOpen(true);
  };

  const openAssetDetailDrawer = useCallback(
    (asset: MasterAssetFull, initialTab: 'info' | 'spek' | 'qr' = 'info') => {
    const spec = asset.asset_specs;
    const gedungArea = asset.gedung_area || 'LBI 1';
    const divisi = asset.divisi || 'Mesin Produksi';
    const resolvedBuildingId = resolveAssetBuildingId(asset, buildings, rooms, areas);
    const resolvedBuildingObj = resolvedBuildingId
      ? buildings.find((b) => b.id === resolvedBuildingId) || null
      : null;
    const bldgCode = resolvedBuildingObj
      ? getBuildingShortCode(resolvedBuildingObj, divisi)
      : asset.building_code || deriveBuildingShortCode(gedungArea, divisi);
    const resolvedRoomCode = normalizeRoomCodeNoDash(
      asset.master_rooms?.room_code || asset.room_code
    );
    const resolvedAbbr =
      asset.machine_abbr ||
      resolveMachineAbbrV2(asset.asset_name, machineInitials, {
        assets,
        buildingId: resolvedBuildingId || null,
        roomId: asset.room_id || asset.master_rooms?.id || null,
        buildingCode: bldgCode,
        roomCode: resolvedRoomCode,
        excludeAssetId: asset.id,
      }).abbr;
    setFormState({
      id: asset.id,
      system_code: asset.system_code || '',
      numbering_mode: asset.numbering_mode === 'auto' ? 'auto' : 'manual',
      procurement_month: parseMonthInputFromProcurementPeriod(asset.procurement_period),
      room_id: asset.room_id || asset.master_rooms?.id || null,
      room_code: resolvedRoomCode,
      physical_position: asset.physical_position || '',
      machine_abbr: resolvedAbbr,
      building_id: resolvedBuildingId,
      building_code: bldgCode,
      asset_code: asset.asset_code,
      asset_name: asset.asset_name,
      divisi,
      gedung_area: gedungArea,
      lokasi: asset.lokasi || 'Mesin LBI 1',
      area_proses: asset.area_proses || asset.master_rooms?.room_name || '',
      status: asset.status || 'Operasional',
      ikut_pm: asset.ikut_pm !== false,
      no_urut_pm: asset.no_urut_pm !== null && asset.no_urut_pm !== undefined ? String(asset.no_urut_pm) : '',
      id_equipment: asset.id_equipment || '',
      tgl_nonaktif_pm: asset.tgl_nonaktif_pm || '',
      catatan_pm: asset.catatan_pm || '',
      tgl_disposan: asset.tgl_disposan || '',
      ket_disposan: asset.ket_disposan || '',
      kritikalitas: spec?.kritikalitas || 'Medium',
      merk: spec?.merk || '',
      model: spec?.model || '',
      no_seri: spec?.no_seri || '',
      tahun: spec?.tahun || '',
      kapasitas: spec?.kapasitas || '',
      daya: spec?.daya || '',
      tegangan: spec?.tegangan || '',
      vendor: spec?.vendor || '',
      tgl_instalasi: spec?.tgl_instalasi || '',
      manual_url: spec?.manual_url || '',
      komponen_utama: spec?.komponen_utama || '',
      spek_lain: spec?.spek_lain || '',
      catatan: spec?.catatan || '',
      foto_path: spec?.foto_path || '',
      foto_url: spec?.foto_url || '',
    });
    setQuickInitialOpen(false);
    setFormDirty(false);
    setDrawerTab(initialTab);
    setDrawerOpen(true);
  }, [assets, buildings, rooms, areas, machineInitials]);

  useEffect(() => {
    if (!pendingAssetCardId || assets.length === 0) return;
    const found = assets.find((a) => a.id === pendingAssetCardId);
    if (found) {
      openAssetDetailDrawer(found, 'info');
      setPendingAssetCardId(null);
    }
  }, [pendingAssetCardId, assets, openAssetDetailDrawer, setPendingAssetCardId]);

  // Bersihkan token pendingAssetFilter di external store setelah selesai diterapkan
  useEffect(() => {
    if (!pendingAssetFilter) return;
    if (lastConsumedFilterNonce === pendingAssetFilter.nonce) {
      setPendingAssetFilter(null);
    }
  }, [pendingAssetFilter, lastConsumedFilterNonce, setPendingAssetFilter]);

  const handleOpenQuickInitial = () => {
    const cleanKeyword = formState.asset_name
      .replace(/\b\d+\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const suggested = lookupMachineInitial(cleanKeyword || formState.asset_name, []).inisial;
    setQuickInitialForm({
      keyword_nama_mesin: cleanKeyword,
      inisial: suggested || '',
      keterangan: '',
    });
    setQuickInitialOpen(true);
  };

  const handleSaveQuickInitial = async () => {
    const kw = quickInitialForm.keyword_nama_mesin.trim();
    const ini = quickInitialForm.inisial.trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (!kw) {
      alert('Kata kunci nama mesin wajib diisi.');
      return;
    }
    if (!/^[A-Z]{3}$/.test(ini)) {
      alert('Inisial wajib tepat 3 huruf kapital (contoh: CMP, BOI, ACU).');
      return;
    }
    try {
      const saved = await saveMachineInitial.mutateAsync({
        keyword_nama_mesin: kw,
        inisial: ini,
        keterangan: quickInitialForm.keterangan.trim(),
        is_active: true,
      });
      const updatedInitials = [...machineInitials, saved];
      const recomputed = resolveMachineAbbrV2(formState.asset_name || kw, updatedInitials, {
        assets,
        buildingId: effectiveFormBuildingId || null,
        roomId: formState.room_id,
        buildingCode: effectiveFormBuildingCode,
        roomCode: formState.room_code,
        excludeAssetId: formState.id,
        overrideInitial: saved.inisial,
      });
      setFormState((s) => ({
        ...s,
        machine_abbr: recomputed.abbr || saved.inisial,
      }));
      setFormDirty(true);
      setQuickInitialOpen(false);
    } catch (err: unknown) {
      alert('Gagal menambah Master Inisial: ' + getErrorMessage(err));
    }
  };

  const handleQuickToggleMode = async (asset: MasterAssetFull) => {
    if (!canEdit || togglingAssetId) return;
    const nextMode: EquipmentNumberingMode = asset.numbering_mode === 'auto' ? 'manual' : 'auto';
    setTogglingAssetId(asset.id);
    try {
      await toggleNumberingMode.mutateAsync({ assetId: asset.id, mode: nextMode });
    } catch (err: unknown) {
      alert(
        'Gagal mengubah mode penomoran: ' +
          (err instanceof Error ? err.message : 'Error tidak diketahui')
      );
    } finally {
      setTogglingAssetId(null);
    }
  };

  const handleConfirmMigrateLegacy = async () => {
    if (!canEdit) return;
    try {
      const res = await migrateLegacyCodes.mutateAsync(true);
      setMigrateModalOpen(false);
      alert(
        `Berhasil mengonversi ${res?.migrated_count ?? 0} mesin ke format standar EQP/XXX/YYYYMM/RMXX/SingkatanMesin-XX/ME/GEDUNG dengan mode tetap Manual.`
      );
    } catch (err: unknown) {
      alert(
        'Gagal mengonversi format ID lama: ' +
          (err instanceof Error ? err.message : 'Error tidak diketahui')
      );
    }
  };

  const handleSaveAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!formState.asset_name.trim()) {
      alert('Nama mesin / aset wajib diisi.');
      return;
    }
    if (!effectiveFormBuildingId && !effectiveFormBuildingCode) {
      alert('Gedung (Kode ID Equipment) wajib dipilih terlebih dahulu.');
      return;
    }

    if (formState.room_id && effectiveFormBuildingId) {
      const pickedRoom = roomByIdMap.get(formState.room_id);
      if (
        pickedRoom &&
        !doesRoomBelongToBuilding(pickedRoom, {
          buildingId: effectiveFormBuildingId,
          buildingCode: effectiveFormBuildingCode,
        })
      ) {
        alert(
          'Ruangan yang dipilih tidak termasuk dalam Gedung saat ini. Silakan pilih ulang ruangan sesuai gedung.'
        );
        return;
      }
    }

    const finalMode: EquipmentNumberingMode = formState.numbering_mode;
    const finalPeriod = formatProcurementPeriodFromMonthInput(formState.procurement_month);
    const finalRoomCode = normalizeRoomCodeNoDash(formState.room_code);
    const finalBuildingCode = effectiveFormBuildingCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '');
    const finalBuildingId = effectiveFormBuildingId || null;
    const finalAbbr =
      finalMode === 'auto'
        ? localEquipmentPreview.machineAbbr || 'EQP'
        : normalizeMachineAbbr(formState.machine_abbr) || localEquipmentPreview.machineAbbr || 'EQP';
    const finalAssetCode =
      finalMode === 'auto'
        ? effectiveAssetCode.trim().toUpperCase()
        : formState.asset_code.trim().toUpperCase();

    if (finalMode === 'manual' && !finalAssetCode) {
      alert(
        'ID Equipment wajib diisi pada mode Manual. Klik "Auto-Fill Format Baru" atau beralih ke mode Auto.'
      );
      return;
    }

    const derivedPmGroup = resolveAssetPmGroup(
      {
        building_id: finalBuildingId,
        building_code: finalBuildingCode,
        gedung_area: formState.gedung_area,
        divisi: formState.divisi,
        lokasi: formState.lokasi,
      },
      buildings,
      rooms,
      areas
    );

    try {
      await saveAsset.mutateAsync({
        asset: {
          id: formState.id,
          system_code: effectiveSystemCode,
          numbering_mode: finalMode,
          procurement_period: finalPeriod,
          room_id: formState.room_id,
          room_code: finalRoomCode,
          physical_position: formState.physical_position.trim(),
          machine_abbr: finalAbbr,
          building_id: finalBuildingId,
          building_code: finalBuildingCode,
          equipment_prefix: finalAbbr,
          asset_code: finalAssetCode,
          asset_name: formState.asset_name.trim(),
          divisi: formState.divisi,
          gedung_area: formState.gedung_area,
          lokasi: derivedPmGroup,
          area_proses: formState.area_proses.trim(),
          status: formState.status,
          ikut_pm: formState.ikut_pm,
          no_urut_pm: formState.no_urut_pm ? Number(formState.no_urut_pm) : null,
          id_equipment: normalizeUppercaseCode(formState.id_equipment),
          tgl_nonaktif_pm: formState.tgl_nonaktif_pm || null,
          catatan_pm: formState.catatan_pm.trim(),
          tgl_disposan: formState.tgl_disposan || null,
          ket_disposan: formState.ket_disposan.trim(),
        },
        spec: {
          kritikalitas: formState.kritikalitas,
          merk: formState.merk.trim(),
          model: formState.model.trim(),
          no_seri: formState.no_seri.trim(),
          tahun: formState.tahun.trim(),
          kapasitas: formState.kapasitas.trim(),
          daya: formState.daya.trim(),
          tegangan: formState.tegangan.trim(),
          vendor: formState.vendor.trim(),
          tgl_instalasi: formState.tgl_instalasi || null,
          manual_url: formState.manual_url.trim(),
          komponen_utama: formState.komponen_utama.trim(),
          spek_lain: formState.spek_lain.trim(),
          catatan: formState.catatan.trim(),
          foto_path: formState.foto_path,
          foto_url: formState.foto_url,
        },
      });
      assetDraft.clearDraft();
      setFormDirty(false);
      setDrawerOpen(false);
    } catch (err: unknown) {
      alert('Gagal menyimpan mesin: ' + (err instanceof Error ? err.message : 'Error tidak diketahui'));
    }
  };

  const handleDeleteCurrentAsset = async () => {
    if (!canEdit || !formState.id) return;
    if (!window.confirm(`Hapus permanen mesin ${formState.asset_code} — ${formState.asset_name}?`)) {
      return;
    }
    try {
      await deleteAsset.mutateAsync(formState.id);
      assetDraft.clearDraft();
      setFormDirty(false);
      setDrawerOpen(false);
    } catch (err: unknown) {
      alert('Gagal menghapus mesin: ' + (err instanceof Error ? err.message : 'Error'));
    }
  };

  const handleToggleAllFiltered = () => {
    const allSelected =
      filteredAssets.length > 0 && filteredAssets.every((a) => selectedIds[a.id]);
    if (allSelected) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      filteredAssets.forEach((a) => {
        next[a.id] = true;
      });
      setSelectedIds(next);
    }
  };

  const assetColumns: VirtualColumn<MasterAssetFull>[] = [
    {
      key: 'select',
      header: 'QR',
      width: '46px',
      align: 'center',
      render: (row) => (
        <input
          type="checkbox"
          checked={Boolean(selectedIds[row.id])}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) =>
            setSelectedIds((prev) => ({ ...prev, [row.id]: e.target.checked }))
          }
          aria-label={`Pilih ${row.asset_code} untuk cetak QR`}
          className="rounded accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
        />
      ),
    },
    {
      key: 'code',
      header: 'ID Equipment / Sistem',
      width: '268px',
      sortValue: (row) => row.asset_code || '',
      filterValue: (row) =>
        `${row.asset_code} ${row.system_code || ''} ${row.machine_abbr || ''} ${row.legacy_machine_id || ''}`,
      render: (row) => (
        <div className="min-w-0">
          <p className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300 truncate" title={row.asset_code}>
            <HighlightText text={row.asset_code} query={search} />
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            <HighlightText text={row.system_code || '-'} query={search} />
            {row.machine_abbr ? (
              <>
                {' · '}
                <HighlightText text={row.machine_abbr} query={search} />
              </>
            ) : null}
            {row.legacy_machine_id ? ` · Lama: ${row.legacy_machine_id}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'numbering_mode',
      header: 'Mode ID',
      width: '124px',
      align: 'center',
      sortValue: (row) => (row.numbering_mode === 'auto' ? 'Auto' : 'Manual'),
      filterValue: (row) => (row.numbering_mode === 'auto' ? 'Auto' : 'Manual'),
      render: (row) => {
        const isAuto = row.numbering_mode === 'auto';
        const isBusy = togglingAssetId === row.id;
        if (!canEdit) {
          return (
            <StatusBadge
              tone={isAuto ? 'gold' : 'neutral'}
              icon={false}
              label={isAuto ? 'Auto' : 'Manual'}
            />
          );
        }
        return (
          <div
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5"
          >
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                if (isAuto) void handleQuickToggleMode(row);
              }}
              title="Mode Manual: ID Equipment bebas diedit & tidak ditimpa saat re-index"
              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                !isAuto
                  ? 'bg-slate-800 text-white dark:bg-sky-500 dark:text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Manual
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                if (!isAuto) void handleQuickToggleMode(row);
              }}
              title="Mode Auto: ID Equipment otomatis mengikuti EQP/XXX/YYYYMM/RMXX/AAA-XX/ME/GEDUNG"
              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                isAuto
                  ? 'bg-amber-600 text-white dark:bg-amber-500 dark:text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-amber-800 dark:hover:text-amber-200'
              }`}
            >
              Auto
            </button>
          </div>
        );
      },
    },
    {
      key: 'name',
      header: 'Nama Mesin & Spek',
      sortValue: (row) => row.asset_name || '',
      filterValue: (row) =>
        `${row.asset_name} ${row.asset_specs?.merk || ''} ${row.asset_specs?.model || ''} ${row.asset_specs?.kapasitas || ''}`,
      render: (row) => {
        const specLine =
          [row.asset_specs?.merk, row.asset_specs?.model, row.asset_specs?.kapasitas]
            .filter(Boolean)
            .join(' • ') || 'Belum ada spek terisi';
        return (
          <div className="min-w-[175px]">
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              <HighlightText text={row.asset_name} query={search} />
            </p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
              <HighlightText text={specLine} query={search} />
            </p>
          </div>
        );
      },
    },
    {
      key: 'lokasi',
      header: 'Gedung & Ruangan',
      width: '235px',
      sortValue: (row) => {
        const bId = resolveAssetBuildingId(row, buildings, rooms, areas);
        const bObj = bId ? buildingByIdMap.get(bId) : null;
        const bCode = bObj
          ? getBuildingShortCode(bObj, row.divisi)
          : row.building_code || deriveBuildingShortCode(row.gedung_area, row.divisi);
        const rCode = normalizeRoomCodeNoDash(row.master_rooms?.room_code || row.room_code);
        return `${bCode} ${bObj?.building_name || ''} ${rCode}`;
      },
      filterValue: (row) => {
        const bId = resolveAssetBuildingId(row, buildings, rooms, areas);
        const bObj = bId ? buildingByIdMap.get(bId) : null;
        const rCode = normalizeRoomCodeNoDash(row.master_rooms?.room_code || row.room_code);
        const rName =
          row.master_rooms?.room_name ||
          (row.room_id ? roomByIdMap.get(row.room_id)?.room_name || '' : '') ||
          row.area_proses;
        const bCode = bObj
          ? getBuildingShortCode(bObj, row.divisi)
          : row.building_code || deriveBuildingShortCode(row.gedung_area, row.divisi);
        return `${bCode} ${bObj?.building_code || ''} ${bObj?.building_name || ''} ${rCode} ${rName} ${row.physical_position || ''} ${row.lokasi || ''}`;
      },
      render: (row) => {
        const bId = resolveAssetBuildingId(row, buildings, rooms, areas);
        const bObj = bId ? buildingByIdMap.get(bId) : null;
        const rCode = normalizeRoomCodeNoDash(row.master_rooms?.room_code || row.room_code);
        const rName =
          row.master_rooms?.room_name ||
          (row.room_id ? roomByIdMap.get(row.room_id)?.room_name || '' : '') ||
          row.area_proses;
        const bCode = bObj
          ? getBuildingShortCode(bObj, row.divisi)
          : row.building_code || deriveBuildingShortCode(row.gedung_area, row.divisi);
        const bName = bObj?.building_name || row.gedung_area || row.lokasi;
        const roomLabel =
          rCode !== 'RM00'
            ? rName
              ? `${rCode} - ${rName}`
              : rCode
            : rName || bName;
        const subLine = row.physical_position
          ? `${bName} · Posisi: ${row.physical_position}`
          : bName;
        const locAudit = isAdminLevel ? getAssetLocationAudit(row, buildings, rooms) : null;
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[10px] font-bold px-1.5 py-0.2 rounded bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300 shrink-0">
                <HighlightText text={bCode} query={search} />
              </span>
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                <HighlightText text={roomLabel} query={search} />
              </span>
            </div>
            <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                <HighlightText text={subLine} query={search} />
              </p>
              {locAudit?.isIncomplete && (
                <span
                  title={`Perlu dilengkapi: ${locAudit.reasons.join(', ')}`}
                  className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-semibold bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-300/80 dark:border-rose-500/35"
                >
                  {locAudit.missingBuilding
                    ? 'Tanpa Gedung'
                    : locAudit.missingRoom || locAudit.isRm00
                      ? 'RM00 / Kosong'
                      : 'Beda Gedung'}
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'divisi',
      header: 'Divisi',
      width: '125px',
      sortValue: (row) => row.divisi || '',
      filterValue: (row) => `${row.divisi} ${row.procurement_period || ''}`,
      render: (row) => (
        <div>
          <p className="text-xs text-slate-700 dark:text-slate-200">{row.divisi}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
            {row.procurement_period && row.procurement_period !== '000000'
              ? row.procurement_period
              : '000000'}
          </p>
        </div>
      ),
    },
    {
      key: 'pm',
      header: 'PM',
      width: '90px',
      align: 'center',
      sortValue: (row) => (row.ikut_pm ? row.no_urut_pm ?? 9999 : 99999),
      filterValue: (row) =>
        row.ikut_pm ? (row.no_urut_pm ? `PM #${row.no_urut_pm}` : 'Ikut PM') : 'Non-PM',
      render: (row) =>
        row.ikut_pm ? (
          <StatusBadge
            tone="gold"
            icon={false}
            label={row.no_urut_pm ? `PM #${row.no_urut_pm}` : 'Ikut PM'}
          />
        ) : (
          <StatusBadge tone="neutral" icon={false} label="Non-PM" />
        ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '115px',
      sortValue: (row) => row.status || 'Operasional',
      filterValue: (row) => row.status || 'Operasional',
      render: (row) => {
        const st = row.status || 'Operasional';
        const tone =
          st === 'Operasional' || st === 'Active'
            ? 'normal'
            : st === 'Maintenance'
            ? 'waspada'
            : st === 'Breakdown' || st === 'Stopped'
            ? 'kritis'
            : 'neutral';
        return <StatusBadge tone={tone} dot label={st} />;
      },
    },
    {
      key: 'actions',
      header: 'Aksi',
      width: '175px',
      align: 'right',
      render: (row) => (
        <div
          className="flex items-center justify-end gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            title="Cetak QR 50×50 mm"
            onClick={() =>
              setQrPrintItems([
                {
                  id: row.id,
                  asset_id: row.id,
                  code: row.asset_code,
                  name: row.asset_name,
                  lokasi: row.gedung_area || row.lokasi || row.building_code || 'LBI',
                },
              ])
            }
            className="luxury-tactile px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-amber-700 dark:text-amber-300 cursor-pointer"
          >
            <FlaticonIcon name="qrcode" size="sm" />
          </button>
          {canOperate && (
            <button
              type="button"
              title="Lapor Masalah QR"
              onClick={() => setReportMachineCode(row.asset_code)}
              className="luxury-tactile px-2 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 cursor-pointer"
            >
              <FlaticonIcon name="shield-exclamation" size="sm" />
            </button>
          )}
          <button
            type="button"
            onClick={() => openAssetDetailDrawer(row, 'info')}
            className="luxury-tactile px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[#0f172a] dark:text-[#f8fafc] font-semibold text-[11px] cursor-pointer"
          >
            Kartu
          </button>
        </div>
      ),
    },
  ];

  const reportColumns: VirtualColumn<MachineIssueReport>[] = [
    {
      key: 'code',
      header: 'Kode Laporan',
      width: '120px',
      sortValue: (row) => row.reported_at || row.report_code || '',
      filterValue: (row) => `${row.report_code} ${row.reported_at}`,
      render: (row) => (
        <div>
          <p className="font-mono font-extrabold text-amber-700 dark:text-amber-300">{row.report_code}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            {new Date(row.reported_at).toLocaleString('id-ID', {
              dateStyle: 'short',
              timeStyle: 'short',
            })}
          </p>
        </div>
      ),
    },
    {
      key: 'machine',
      header: 'Mesin & Lokasi',
      width: '210px',
      sortValue: (row) => `${row.nama_mesin} ${row.id_mesin}`,
      filterValue: (row) => `${row.id_mesin} ${row.nama_mesin} ${row.lokasi}`,
      render: (row) => (
        <div>
          <p className="font-mono font-bold text-[#0f172a] dark:text-[#f8fafc]">{row.id_mesin}</p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate max-w-[200px]">{row.nama_mesin}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{row.lokasi}</p>
        </div>
      ),
    },
    {
      key: 'reporter',
      header: 'Pelapor',
      width: '150px',
      sortValue: (row) => row.nama_pelapor || '',
      filterValue: (row) => `${row.nama_pelapor} ${row.departemen}`,
      render: (row) => (
        <div>
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{row.nama_pelapor}</p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400">{row.departemen}</p>
        </div>
      ),
    },
    {
      key: 'status_mesin',
      header: 'Kondisi Mesin',
      width: '175px',
      sortValue: (row) => row.status_mesin || '',
      filterValue: (row) => row.status_mesin || '',
      render: (row) => (
        <StatusBadge
          tone={row.status_mesin === 'Beroperasi dengan Kendala' ? 'waspada' : 'kritis'}
          dot
          label={row.status_mesin}
        />
      ),
    },
    {
      key: 'deskripsi',
      header: 'Deskripsi Masalah',
      sortValue: (row) => row.deskripsi || '',
      filterValue: (row) => row.deskripsi || '',
      render: (row) => <p className="text-xs text-slate-700 dark:text-slate-200 line-clamp-2">{row.deskripsi}</p>,
    },
    {
      key: 'status',
      header: 'Status Tindak',
      width: '165px',
      sortValue: (row) => row.status || '',
      filterValue: (row) => `${row.status} ${row.no_wo || ''}`,
      render: (row) => (
        <div>
          <StatusBadge
            tone={
              row.status === 'Baru'
                ? 'waspada'
                : row.status === 'Tim dikerahkan & Jadi WO'
                ? 'normal'
                : 'neutral'
            }
            label={row.status}
          />
          {row.no_wo && <p className="text-[10px] font-mono text-amber-700 dark:text-amber-300 mt-0.5">{row.no_wo}</p>}
        </div>
      ),
    },
  ];

  const logColumns: VirtualColumn<QrPrintLogRow>[] = [
    {
      key: 'printed_at',
      header: 'Waktu Cetak',
      width: '160px',
      sortValue: (row) => row.printed_at || '',
      filterValue: (row) =>
        `${row.printed_at} ${new Date(row.printed_at).toLocaleString('id-ID', {
          dateStyle: 'short',
          timeStyle: 'short',
        })}`,
      render: (row) =>
        new Date(row.printed_at).toLocaleString('id-ID', {
          dateStyle: 'short',
          timeStyle: 'short',
        }),
    },
    {
      key: 'label_type',
      header: 'Preset Label',
      width: '145px',
      sortValue: (row) => row.label_type || '',
      filterValue: (row) => row.label_type || '',
      render: (row) => (
        <StatusBadge
          tone={row.label_type === 'MESIN_50MM' ? 'gold' : 'info'}
          icon={false}
          label={row.label_type}
        />
      ),
    },
    {
      key: 'item_code',
      header: 'Kode',
      width: '130px',
      sortValue: (row) => row.item_code || '',
      filterValue: (row) => row.item_code || '',
      render: (row) => <span className="font-mono font-bold text-amber-700 dark:text-amber-300">{row.item_code}</span>,
    },
    {
      key: 'item_name',
      header: 'Nama Aset / Item',
      sortValue: (row) => row.item_name || '',
      filterValue: (row) => row.item_name || '',
      render: (row) => <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{row.item_name}</span>,
    },
    {
      key: 'lokasi',
      header: 'Lokasi / Rak',
      width: '140px',
      sortValue: (row) => row.lokasi || '',
      filterValue: (row) => row.lokasi || '',
      render: (row) => <span className="text-[#475569] dark:text-slate-400">{row.lokasi || '-'}</span>,
    },
    {
      key: 'qty',
      header: 'Qty',
      width: '70px',
      align: 'right',
      sortValue: (row) => Number(row.jumlah_label ?? 0),
      filterValue: (row) => String(row.jumlah_label ?? ''),
      render: (row) => <span className="font-bold">{row.jumlah_label}</span>,
    },
    {
      key: 'by',
      header: 'Dicetak Oleh',
      width: '150px',
      sortValue: (row) => row.printed_by_name || '',
      filterValue: (row) => row.printed_by_name || '',
      render: (row) => <span className="text-[#475569] dark:text-slate-400">{row.printed_by_name}</span>,
    },
  ];

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10">
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <SecondarySidebar
          title="Master Aset"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => {
            const nextSec = id as AssetSecView;
            setSecView(nextSec);
            if (
              filterBuildingId !== 'all' &&
              (nextSec === 'Mesin LBI 1' ||
                nextSec === 'Mesin LBI 2' ||
                nextSec === 'Fac & Utl LBI 1' ||
                nextSec === 'Fac & Utl LBI 2')
            ) {
              const currB = activeBuildings.find((b) => b.id === filterBuildingId);
              if (!currB || !doesBuildingBelongToPmGroup(currB, nextSec)) {
                setFilterBuildingId('all');
                setFilterRoomId('all');
              }
            }
          }}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              {secView === 'qr_reports'
                ? 'Laporan Masalah Mesin (QR)'
                : secView === 'qr_logs'
                  ? 'Riwayat Cetak Label QR'
                  : secView === 'all'
                    ? 'Master Aset Mesin'
                    : `Daftar Aset — ${secView}`}
            </h2>

            <div className="flex flex-wrap items-center gap-2 relative">
              {canOperate && (
                <TactileButton
                  variant="obsidian"
                  onClick={() => setScannerOpen(true)}
                  icon="barcode-read"
                  className="px-3.5 py-2 text-xs"
                >
                  Scan QR
                </TactileButton>
              )}
              {secView !== 'qr_reports' && secView !== 'qr_logs' && (
                <>
                  {selectedPrintableAssets.length > 0 && (
                    <TactileButton
                      variant="emerald"
                      onClick={() => setQrPrintItems(selectedPrintableAssets)}
                      icon="qrcode"
                      iconVariant="sr"
                      className="px-3.5 py-2 text-xs"
                    >
                      Cetak QR 50×50 mm ({selectedPrintableAssets.length})
                    </TactileButton>
                  )}
                  {canEdit && legacyNonEqpAssets.length > 0 && (
                    <TactileButton
                      variant="obsidian"
                      onClick={() => setMigrateModalOpen(true)}
                      icon="refresh"
                      className="px-3.5 py-2 text-xs"
                    >
                      Konversi ID Lama ({legacyNonEqpAssets.length})
                    </TactileButton>
                  )}
                  {canEdit && (
                    <TactileButton
                      variant="gold"
                      onClick={openNewAssetDrawer}
                      icon="plus"
                      iconVariant="sr"
                      className="px-4 py-2 text-xs"
                    >
                      Tambah Mesin
                    </TactileButton>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Konten Sesuai Sec-bar */}
          {secView === 'qr_reports' ? (
            <VirtualTable
              data={issueReports}
              columns={reportColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingReports}
              emptyIcon="shield-exclamation"
              emptyTitle="Belum ada laporan masalah via QR"
              emptyDescription="Laporan baru dari hasil scan QR mesin di lantai pabrik akan muncul real-time di sini."
              onRowClick={(row) => setInspectedReport(row)}
            />
          ) : secView === 'qr_logs' ? (
            <VirtualTable
              data={printLogs}
              columns={logColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingLogs}
              emptyIcon="print"
              emptyTitle="Belum ada riwayat cetak QR"
              emptyDescription="Setiap batch pencetakan label QR 50×50 mm atau 35×35 mm otomatis tercatat di sini."
            />
          ) : (
            <>
              {/* Bar Filter & Seleksi (Gedung, Ruangan RMXX, Inisial AAA, Divisi, Status + Detektor Lokasi Belum Lengkap) */}
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-2.5 items-center">
                  <div className="sm:col-span-2">
                    <InstantSearchInput
                      value={search}
                      onChange={setSearch}
                      debounceMs={120}
                      placeholder="Cari mesin, RM03, gedung, ID EQP (multi-kata)..."
                      inputClassName="py-2"
                    />
                  </div>

                  <SearchableSelect
                    value={effectiveFilterBuildingId}
                    onChange={(val) => {
                      const nextBldgId = val || 'all';
                      setFilterBuildingId(nextBldgId);
                      if (nextBldgId !== 'all') {
                        setOnlyIncompleteLocation(false);
                      }
                      if (nextBldgId === 'all') {
                        setFilterRoomId('all');
                      } else if (effectiveFilterRoomId !== 'all') {
                        const currentRoom = roomByIdMap.get(effectiveFilterRoomId);
                        if (
                          !currentRoom ||
                          !doesRoomBelongToBuilding(currentRoom, { buildingId: nextBldgId })
                        ) {
                          setFilterRoomId('all');
                        }
                      }
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Gedung ({toolbarRelevantBuildings.length})</option>
                    {toolbarRelevantBuildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {formatBuildingDropdownLabel(b)}
                        {b.is_active === false ? ' [Nonaktif]' : ''}
                      </option>
                    ))}
                  </SearchableSelect>

                  <SearchableSelect
                    value={effectiveFilterBuildingId === 'all' ? 'all' : effectiveFilterRoomId}
                    disabled={effectiveFilterBuildingId === 'all'}
                    placeholder={
                      effectiveFilterBuildingId === 'all'
                        ? 'Pilih gedung terlebih dahulu'
                        : 'Semua Ruangan (RMXX)'
                    }
                    searchPlaceholder="Cari kode RMXX atau nama ruangan..."
                    onChange={(val) => {
                      const nextRoomId = val || 'all';
                      setFilterRoomId(nextRoomId);
                      if (nextRoomId !== 'all') {
                        setOnlyIncompleteLocation(false);
                      }
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    {effectiveFilterBuildingId === 'all' ? (
                      <option value="all">Pilih gedung terlebih dahulu</option>
                    ) : (
                      <>
                        <option value="all">
                          Semua Ruangan ({filterRoomOptions.length})
                        </option>
                        {filterRoomOptions.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </>
                    )}
                  </SearchableSelect>

                  <SearchableSelect
                    value={filterInitial}
                    onChange={(val) => setFilterInitial(val)}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  >
                    <option value="all">Semua Inisial (AAA)</option>
                    {filterInitialOptions.map((init) => (
                      <option key={init} value={init}>
                        Inisial: {init}
                      </option>
                    ))}
                  </SearchableSelect>

                  <div className="flex items-center gap-2">
                    <SearchableSelect
                      value={filterDivisi}
                      onChange={(val) => setFilterDivisi(val)}
                      className="luxury-input flex-1 px-2.5 py-2 rounded-xl text-xs"
                    >
                      <option value="all">Semua Divisi</option>
                      <option value="Mesin Produksi">Mesin Produksi</option>
                      <option value="Facility">Facility</option>
                      <option value="Utility">Utility</option>
                    </SearchableSelect>
                    <SearchableSelect
                      value={filterStatus}
                      onChange={(val) => setFilterStatus(val)}
                      className="luxury-input flex-1 px-2.5 py-2 rounded-xl text-xs"
                    >
                      <option value="all">Status</option>
                      <option value="Operasional">Operasional</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Breakdown">Breakdown</option>
                      <option value="Standby">Standby</option>
                      <option value="Disposed">Disposed</option>
                    </SearchableSelect>
                    <button
                      type="button"
                      onClick={handleToggleAllFiltered}
                      title="Pilih/batal pilih semua hasil filter untuk cetak QR"
                      className="luxury-tactile px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0 cursor-pointer"
                    >
                      Pilih QR
                    </button>
                  </div>
                </div>

                {/* Baris Pill Filter Cepat (Khusus Admin & Super Admin: Detektor Lokasi Belum Lengkap + Reset Filter) */}
                {(isAdminLevel ||
                  effectiveFilterBuildingId !== 'all' ||
                  effectiveFilterRoomId !== 'all' ||
                  filterInitial !== 'all' ||
                  filterDivisi !== 'all' ||
                  filterStatus !== 'all' ||
                  search.trim() !== '') && (
                  <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {isAdminLevel && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setOnlyIncompleteLocation((prev) => {
                                const next = !prev;
                                if (next) {
                                  setFilterBuildingId('all');
                                  setFilterRoomId('all');
                                }
                                return next;
                              });
                            }}
                            title="Deteksi cepat mesin yang belum memiliki Gedung valid, Ruangan kosong, atau masih RM00"
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                              onlyIncompleteLocation
                                ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                                : incompleteLocationCount > 0
                                  ? 'bg-rose-50 dark:bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-500/40 hover:border-rose-400'
                                  : 'bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-300/80 dark:border-emerald-500/35'
                            }`}
                          >
                            <FlaticonIcon
                              name={incompleteLocationCount > 0 ? 'exclamation' : 'check-circle'}
                              variant="sr"
                              size="xs"
                            />
                            <span>Lokasi Belum Lengkap</span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                                onlyIncompleteLocation
                                  ? 'bg-white/20 text-white'
                                  : incompleteLocationCount > 0
                                    ? 'bg-rose-500/20 text-rose-800 dark:text-rose-200'
                                    : 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                              }`}
                            >
                              {incompleteLocationCount}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setOnlyWithoutPmPlan((prev) => !prev)}
                            title="Deteksi cepat mesin aktif (Ikut PM) yang belum memiliki Plan PM aktif"
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                              onlyWithoutPmPlan
                                ? 'bg-amber-600 dark:bg-amber-500 text-white dark:text-[#0B0D12] border-amber-600 dark:border-amber-400 shadow-2xs'
                                : withoutPmPlanCount > 0
                                  ? 'bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40 hover:border-amber-400'
                                  : 'bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-300/80 dark:border-emerald-500/35'
                            }`}
                          >
                            <FlaticonIcon
                              name={withoutPmPlanCount > 0 ? 'triangle-warning' : 'check-circle'}
                              variant="sr"
                              size="xs"
                            />
                            <span>Belum Ada Plan PM</span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                                onlyWithoutPmPlan
                                  ? 'bg-white/20 dark:bg-black/15'
                                  : withoutPmPlanCount > 0
                                    ? 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                                    : 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                              }`}
                            >
                              {withoutPmPlanCount}
                            </span>
                          </button>
                        </>
                      )}

                      {(effectiveFilterBuildingId !== 'all' ||
                        effectiveFilterRoomId !== 'all' ||
                        onlyIncompleteLocation ||
                        onlyWithoutPmPlan ||
                        filterInitial !== 'all' ||
                        filterDivisi !== 'all' ||
                        filterStatus !== 'all' ||
                        search.trim() !== '') && (
                        <button
                          type="button"
                          onClick={() => {
                            setFilterBuildingId('all');
                            setFilterRoomId('all');
                            setOnlyIncompleteLocation(false);
                            setOnlyWithoutPmPlan(false);
                            setFilterInitial('all');
                            setFilterDivisi('all');
                            setFilterStatus('all');
                            setSearch('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-800 dark:text-amber-300 hover:border-amber-500/60 cursor-pointer"
                        >
                          <FlaticonIcon name="cross-small" size="xs" />
                          <span>Reset Filter</span>
                        </button>
                      )}
                    </div>

                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Menampilkan <strong className="text-[#0f172a] dark:text-[#f8fafc]">{filteredAssets.length}</strong> mesin
                    </span>
                  </div>
                )}
              </div>

              <VirtualTable
                data={filteredAssets}
                columns={assetColumns}
                getRowKey={(r) => r.id}
                isLoading={isLoading}
                emptyIcon="microchip"
                emptyTitle="Belum ada aset mesin yang cocok"
                emptyDescription="Tambahkan mesin baru atau ubah kata kunci pencarian dan filter lokasi."
                onRowClick={(row) => openAssetDetailDrawer(row, 'info')}
              />
            </>
          )}
        </div>
      </div>

      {/* DraggableModal — Kartu Mesin + Spek Mesin + Riwayat & QR */}
      <DraggableModal
        open={drawerOpen}
        onClose={() => {
          setFormDirty(false);
          setDrawerOpen(false);
        }}
        title={formState.id ? `Kartu Mesin: ${formState.asset_code}` : 'Tambah Mesin Baru'}
        icon="microchip"
        size="xl"
        isDirty={formDirty}
        activeTabId={drawerTab}
        onTabChange={(id) => setDrawerTab(id as 'info' | 'spek' | 'qr')}
        footerLeft={
          canEdit && formState.id ? (
            <TactileButton
              variant="danger"
              onClick={handleDeleteCurrentAsset}
              icon="trash"
              className="px-3.5 py-2 text-xs"
            >
              Hapus Mesin
            </TactileButton>
          ) : undefined
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => {
                if (formDirty && !window.confirm('Buang perubahan pada kartu mesin?')) return;
                setFormDirty(false);
                setDrawerOpen(false);
              }}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            {canEdit && (
              <TactileButton
                variant="gold"
                disabled={saveAsset.isPending}
                onClick={handleSaveAsset}
                icon="disk"
                iconVariant="sr"
                className="px-5 py-2 text-xs"
              >
                {saveAsset.isPending ? 'Menyimpan...' : 'Simpan Kartu & Spek'}
              </TactileButton>
            )}
          </>
        }
        tabs={[
          {
            id: 'info',
            label: 'Info Utama',
            icon: 'microchip',
            content: (
              <form onSubmit={handleSaveAsset} className="space-y-4">
                <LocalDraftBadge
                  hasDraft={assetDraft.hasDraft}
                  lastSavedAt={assetDraft.lastSavedAt}
                  onResetDraft={() => {
                    assetDraft.clearDraft();
                    setFormState(createEmptyAssetForm());
                    setFormDirty(false);
                  }}
                  compact
                />
                {/* Panel Identitas & Mode Penomoran ID Equipment (7 Segmen) */}
                <div className="rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 bg-slate-50 dark:bg-[#182336] p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-700/60">
                    <div>
                      <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        Format &amp; Mode Penomoran ID Equipment
                      </p>
                      <p className="text-[10px] text-[#475569] dark:text-slate-400 font-mono mt-0.5">
                        EQP/XXX/YYYYMM/RMXX/SingkatanMesin-XX/ME/GEDUNG
                      </p>
                    </div>

                    <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-1">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          setFormState((s) => ({
                            ...s,
                            numbering_mode: 'manual',
                            asset_code: s.asset_code || effectiveAssetCode,
                            machine_abbr: s.machine_abbr || localEquipmentPreview.machineAbbr,
                          }));
                          setFormDirty(true);
                        }}
                        className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          formState.numbering_mode === 'manual'
                            ? 'bg-slate-800 text-white dark:bg-sky-500 dark:text-slate-950 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        Manual (Default)
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          setFormState((s) => ({
                            ...s,
                            numbering_mode: 'auto',
                            machine_abbr: localEquipmentPreview.machineAbbr,
                          }));
                          setFormDirty(true);
                        }}
                        className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          formState.numbering_mode === 'auto'
                            ? 'bg-amber-600 text-white dark:bg-amber-500 dark:text-slate-950 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-amber-800 dark:hover:text-amber-200'
                        }`}
                      >
                        Auto
                      </button>
                    </div>
                  </div>

                  {/* Baris 1: Gedung (GEDUNG) + Searchable Combobox Ruangan (RMXX) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Gedung (Kode GEDUNG) *
                      </label>
                      <SearchableSelect
                        required
                        allowClear={canEdit}
                        disabled={!canEdit}
                        value={effectiveFormBuildingId}
                        placeholder="-- Pilih Gedung --"
                        searchPlaceholder="Cari kode atau nama gedung..."
                        onChange={(val) => {
                          const nextBldgId = val.trim();
                          const matchedBldg = nextBldgId ? buildingByIdMap.get(nextBldgId) || null : null;
                          setFormState((s) => {
                            if (!matchedBldg) {
                              const oldRoom = s.room_id ? roomByIdMap.get(s.room_id) : null;
                              const nextAssetCode =
                                s.numbering_mode === 'manual' && isStandardEqpCode(s.asset_code)
                                  ? syncEqpCodeSegments(s.asset_code, { roomCode: 'RM00' })
                                  : s.asset_code;
                              return {
                                ...s,
                                building_id: '',
                                building_code: '',
                                room_id: null,
                                room_code: 'RM00',
                                area_proses:
                                  oldRoom && s.area_proses === oldRoom.room_name
                                    ? ''
                                    : s.area_proses,
                                asset_code: nextAssetCode,
                              };
                            }

                            const nextBldgCode = getBuildingShortCode(matchedBldg, s.divisi);
                            const nextGedungArea = deriveAssetGedungAreaFromBuilding(
                              matchedBldg,
                              s.gedung_area
                            );
                            const currentRoom = s.room_id ? roomByIdMap.get(s.room_id) : null;
                            const roomStillValid = currentRoom
                              ? doesRoomBelongToBuilding(currentRoom, {
                                  buildingId: matchedBldg.id,
                                  buildingCode: nextBldgCode,
                                })
                              : false;

                            const nextRoomId = roomStillValid ? s.room_id : null;
                            const nextRoomCode = roomStillValid
                              ? normalizeRoomCodeNoDash(currentRoom?.room_code || s.room_code)
                              : 'RM00';
                            const nextAreaProses = roomStillValid
                              ? s.area_proses
                              : currentRoom && s.area_proses === currentRoom.room_name
                                ? ''
                                : s.area_proses;
                            const nextAssetCode =
                              s.numbering_mode === 'manual' && isStandardEqpCode(s.asset_code)
                                ? syncEqpCodeSegments(s.asset_code, {
                                    roomCode: nextRoomCode,
                                    buildingCode: nextBldgCode,
                                  })
                                : s.asset_code;

                            return {
                              ...s,
                              building_id: matchedBldg.id,
                              building_code: nextBldgCode,
                              gedung_area: nextGedungArea,
                              lokasi: deriveLokasi(nextGedungArea, s.divisi),
                              room_id: nextRoomId,
                              room_code: nextRoomCode,
                              area_proses: nextAreaProses,
                              asset_code: nextAssetCode,
                            };
                          });
                          setFormDirty(true);
                        }}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                      >
                        <option value="">-- Pilih Gedung --</option>
                        {effectiveFormBuildingId &&
                          !activeBuildings.some((b) => b.id === effectiveFormBuildingId) &&
                          selectedFormBuilding && (
                            <option value={selectedFormBuilding.id}>
                              {formatBuildingDropdownLabel(selectedFormBuilding)} [Nonaktif]
                            </option>
                          )}
                        {buildingOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                          Ruangan / Area (Kode RMXX)
                        </label>
                        <span className="text-[10px] font-mono text-amber-700 dark:text-amber-300">
                          ID: {normalizeRoomCodeNoDash(formState.room_code)}
                        </span>
                      </div>
                      <RoomSearchCombobox
                        rooms={rooms}
                        buildings={activeBuildings}
                        selectedBuildingId={effectiveFormBuildingId}
                        selectedBuildingCode={effectiveFormBuildingCode}
                        selectedBuildingName={selectedFormBuilding?.building_name || ''}
                        valueRoomId={formState.room_id}
                        valueRoomCode={formState.room_code}
                        disabled={!canEdit}
                        allowQuickAdd={canEdit}
                        showFilterHint
                        onChange={(sel) => {
                          setFormState((s) => {
                            const nextAssetCode =
                              s.numbering_mode === 'manual' && isStandardEqpCode(s.asset_code)
                                ? syncEqpCodeSegments(s.asset_code, { roomCode: sel.roomCode })
                                : s.asset_code;
                            return {
                              ...s,
                              room_id: sel.roomId,
                              room_code: sel.roomCode,
                              area_proses: sel.roomId ? sel.roomName || s.area_proses : '',
                              asset_code: nextAssetCode,
                            };
                          });
                          setFormDirty(true);
                        }}
                      />
                    </div>
                  </div>

                  {/* Baris 2: Bulan & Tahun Pengadaan + ID Sistem */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                          Bulan &amp; Tahun Pengadaan
                        </label>
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {procurementPeriod}
                        </span>
                      </div>
                      <input
                        disabled={!canEdit}
                        type="month"
                        value={formState.procurement_month}
                        onChange={(e) => {
                          setFormState((s) => ({ ...s, procurement_month: e.target.value }));
                          setFormDirty(true);
                        }}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                      />
                    </div>

                    <AutoCodeField
                      label="ID Sistem (Index Global)"
                      value={effectiveSystemCode}
                      leadingIcon="database"
                      badgeText={formState.id ? 'Terkunci' : 'Auto'}
                    />
                  </div>

                  {/* Baris 3: Nama Mesin + Singkatan Mesin (AAA-XX) & Quick-Add Master Inisial (+) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Nama Mesin / Equipment *
                      </label>
                      <input
                        required
                        disabled={!canEdit}
                        type="text"
                        value={formState.asset_name}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          const nextResolved = resolveMachineAbbrV2(nextName, machineInitials, {
                            assets,
                            buildingId: effectiveFormBuildingId || null,
                            roomId: formState.room_id,
                            buildingCode: effectiveFormBuildingCode,
                            roomCode: formState.room_code,
                            excludeAssetId: formState.id,
                          });
                          setFormState((s) => ({
                            ...s,
                            asset_name: nextName,
                            machine_abbr:
                              s.numbering_mode === 'auto'
                                ? nextResolved.abbr
                                : s.machine_abbr,
                          }));
                          setFormDirty(true);
                        }}
                        placeholder="Contoh: Kompresor 02 / AC Indoor 01 / Boiler"
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                      />
                      {formState.asset_name.trim() && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          {localEquipmentPreview.isFromMasterInitial ? (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                              Master Inisial: &ldquo;{localEquipmentPreview.matchedKeyword}&rdquo; → {localEquipmentPreview.machineAbbr}
                            </span>
                          ) : (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300">
                              Belum ada di Master Inisial (fallback: {localEquipmentPreview.machineAbbr})
                            </span>
                          )}
                          {localEquipmentPreview.isSmartDuplicateSuggested && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300">
                              Smart Suggest: {localEquipmentPreview.existingSameRoomCount} unit kembar di {localEquipmentPreview.roomCode} → {localEquipmentPreview.machineAbbr}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                          Singkatan Mesin (AAA-XX)
                        </label>
                        {formState.numbering_mode === 'manual' && canEdit ? (
                          <button
                            type="button"
                            onClick={() => {
                              setFormState((s) => ({
                                ...s,
                                machine_abbr: localEquipmentPreview.machineAbbr,
                              }));
                              setFormDirty(true);
                            }}
                            className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                          >
                            Auto Inisial
                          </button>
                        ) : (
                          <span className="text-[10px] text-amber-700 dark:text-amber-300">Real-time Auto</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          disabled={!canEdit || formState.numbering_mode === 'auto'}
                          type="text"
                          value={effectiveMachineAbbr}
                          onChange={(e) => {
                            setFormState((s) => ({
                              ...s,
                              machine_abbr: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''),
                            }));
                            setFormDirty(true);
                          }}
                          onBlur={() =>
                            setFormState((s) => ({
                              ...s,
                              machine_abbr: normalizeMachineAbbr(s.machine_abbr),
                            }))
                          }
                          placeholder="Mis. CMP-02, ACU-01, BOI"
                          className="luxury-input flex-1 px-3 py-2 rounded-xl text-xs font-mono font-semibold uppercase disabled:opacity-75"
                        />
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              quickInitialOpen
                                ? setQuickInitialOpen(false)
                                : handleOpenQuickInitial()
                            }
                            title="Quick-Add Inisial (3 huruf kapital) ke Master Inisial Mesin"
                            className={`luxury-tactile px-2.5 py-2 rounded-xl border text-xs font-bold shrink-0 cursor-pointer flex items-center gap-1 ${
                              quickInitialOpen
                                ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                                : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            <FlaticonIcon name="plus" size="xs" />
                            <span className="hidden sm:inline text-[10px]">Inisial</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Quick-Add Master Inisial Inline Panel */}
                  {quickInitialOpen && canEdit && (
                    <div className="rounded-xl border border-amber-400/60 dark:border-[#f59e0b]/40 bg-white dark:bg-[#152033] p-3 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                          Quick-Add Master Inisial Baru (3 Huruf Kapital)
                        </p>
                        <button
                          type="button"
                          onClick={() => setQuickInitialOpen(false)}
                          className="text-[10px] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                        >
                          Tutup
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-5">
                          <input
                            type="text"
                            value={quickInitialForm.keyword_nama_mesin}
                            onChange={(e) =>
                              setQuickInitialForm((p) => ({
                                ...p,
                                keyword_nama_mesin: e.target.value,
                              }))
                            }
                            placeholder="Kata kunci (mis. Retort)"
                            className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <input
                            type="text"
                            maxLength={3}
                            value={quickInitialForm.inisial}
                            onChange={(e) =>
                              setQuickInitialForm((p) => ({
                                ...p,
                                inisial: e.target.value
                                  .toUpperCase()
                                  .replace(/[^A-Z]/g, '')
                                  .slice(0, 3),
                              }))
                            }
                            placeholder="3 Huruf (RTR)"
                            className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold uppercase tracking-wider"
                          />
                        </div>
                        <div className="sm:col-span-4 flex items-center gap-1.5">
                          <input
                            type="text"
                            value={quickInitialForm.keterangan}
                            onChange={(e) =>
                              setQuickInitialForm((p) => ({
                                ...p,
                                keterangan: e.target.value,
                              }))
                            }
                            placeholder="Keterangan (opsional)"
                            className="luxury-input flex-1 px-2.5 py-1.5 rounded-lg text-xs"
                          />
                          <button
                            type="button"
                            disabled={saveMachineInitial.isPending}
                            onClick={() => void handleSaveQuickInitial()}
                            className="px-3 py-1.5 rounded-lg bg-[#f59e0b] hover:bg-[#E8C670] text-[#080A0E] text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {saveMachineInitial.isPending ? '...' : 'Simpan'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Live Preview / Input ID Equipment */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60">
                    {formState.numbering_mode === 'auto' ? (
                      <AutoCodeField
                        label="ID Equipment"
                        value={effectiveAssetCode}
                        placeholder="Ketik Nama Mesin untuk membentuk ID Equipment"
                        leadingIcon="qrcode"
                        badgeText="Auto"
                      />
                    ) : (
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                          <label className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                            ID Equipment *
                          </label>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                setFormState((s) => ({
                                  ...s,
                                  machine_abbr:
                                    s.machine_abbr || localEquipmentPreview.machineAbbr,
                                  asset_code: localEquipmentPreview.assetCode,
                                }));
                                setFormDirty(true);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 text-[10px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
                            >
                              Auto-Fill Format Baru: {localEquipmentPreview.assetCode}
                            </button>
                          )}
                        </div>
                        <input
                          required
                          disabled={!canEdit}
                          type="text"
                          value={formState.asset_code}
                          onChange={(e) => {
                            setFormState((s) => ({
                              ...s,
                              asset_code: e.target.value.toUpperCase(),
                            }));
                            setFormDirty(true);
                          }}
                          placeholder="EQP/001/202707/RM01/CMP-02/ME/LBI1"
                          className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono font-semibold uppercase"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      No. Tag Nameplate / Referensi Lama (Opsional)
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.id_equipment}
                      onChange={(e) => {
                        setFormState((s) => ({
                          ...s,
                          id_equipment: e.target.value.toUpperCase(),
                        }));
                        setFormDirty(true);
                      }}
                      onBlur={() =>
                        setFormState((s) => ({
                          ...s,
                          id_equipment: normalizeUppercaseCode(s.id_equipment),
                        }))
                      }
                      placeholder="Tag fisik pabrik / kode lama opsional"
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Status Mesin
                    </label>
                    <SearchableSelect
                      disabled={!canEdit}
                      value={formState.status}
                      onChange={(val) => {
                        setFormState((s) => ({ ...s, status: val }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      <option value="Operasional">Operasional</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Breakdown">Breakdown</option>
                      <option value="Standby">Standby</option>
                      <option value="Disposed">Disposed</option>
                    </SearchableSelect>
                  </div>
                </div>

                {/* Pengaturan PM */}
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
                      Konfigurasi Preventive Maintenance (PM)
                    </span>
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer">
                      <input
                        disabled={!canEdit}
                        type="checkbox"
                        checked={formState.ikut_pm}
                        onChange={(e) => {
                          setFormState((s) => ({ ...s, ikut_pm: e.target.checked }));
                          setFormDirty(true);
                        }}
                        className="rounded accent-amber-600 dark:accent-[#f59e0b]"
                      />
                      Ikut Jadwal PM
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        No Urut PM
                      </label>
                      <input
                        disabled={!canEdit}
                        type="number"
                        value={formState.no_urut_pm}
                        onChange={(e) => {
                          setFormState((s) => ({ ...s, no_urut_pm: e.target.value }));
                          setFormDirty(true);
                        }}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Tgl Nonaktif PM
                      </label>
                      <input
                        disabled={!canEdit}
                        type="date"
                        value={formState.tgl_nonaktif_pm}
                        onChange={(e) => {
                          setFormState((s) => ({ ...s, tgl_nonaktif_pm: e.target.value }));
                          setFormDirty(true);
                        }}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Catatan PM
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.catatan_pm}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, catatan_pm: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                {/* Disposan */}
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Tanggal Disposan
                    </label>
                    <input
                      disabled={!canEdit}
                      type="date"
                      value={formState.tgl_disposan}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, tgl_disposan: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Keterangan Disposan
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.ket_disposan}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, ket_disposan: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>
              </form>
            ),
          },
          {
            id: 'spek',
            label: 'Spesifikasi & Lokasi',
            icon: 'settings-sliders',
            content: (
              <form onSubmit={handleSaveAsset} className="space-y-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#182336] p-4 space-y-3">
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                    Lokasi Detail &amp; Klasifikasi Area
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Divisi / Bagian
                      </label>
                      <SearchableSelect
                        disabled={!canEdit}
                        value={formState.divisi}
                        onChange={(val) => {
                          const divisi = val as AssetDivisi;
                          setFormState((s) => ({
                            ...s,
                            divisi,
                            lokasi: deriveLokasi(s.gedung_area, divisi),
                          }));
                          setFormDirty(true);
                        }}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                      >
                        <option value="Mesin Produksi">Mesin Produksi</option>
                        <option value="Facility">Facility</option>
                        <option value="Utility">Utility</option>
                      </SearchableSelect>
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Gedung (Master Gedung)
                      </label>
                      <SearchableSelect
                        disabled={!canEdit}
                        value={effectiveFormBuildingId}
                        placeholder="-- Pilih Gedung --"
                        searchPlaceholder="Cari kode atau nama gedung..."
                        onChange={(val) => {
                          const nextBldgId = val.trim();
                          const matchedBldg = nextBldgId ? buildingByIdMap.get(nextBldgId) || null : null;
                          setFormState((s) => {
                            if (!matchedBldg) {
                              const oldRoom = s.room_id ? roomByIdMap.get(s.room_id) : null;
                              const nextAssetCode =
                                s.numbering_mode === 'manual' && isStandardEqpCode(s.asset_code)
                                  ? syncEqpCodeSegments(s.asset_code, { roomCode: 'RM00' })
                                  : s.asset_code;
                              return {
                                ...s,
                                building_id: '',
                                building_code: '',
                                room_id: null,
                                room_code: 'RM00',
                                area_proses:
                                  oldRoom && s.area_proses === oldRoom.room_name
                                    ? ''
                                    : s.area_proses,
                                asset_code: nextAssetCode,
                              };
                            }

                            const nextCode = getBuildingShortCode(matchedBldg, s.divisi);
                            const nextGedungArea = deriveAssetGedungAreaFromBuilding(
                              matchedBldg,
                              s.gedung_area
                            );
                            const currentRoom = s.room_id ? roomByIdMap.get(s.room_id) : null;
                            const roomStillValid = currentRoom
                              ? doesRoomBelongToBuilding(currentRoom, {
                                  buildingId: matchedBldg.id,
                                  buildingCode: nextCode,
                                })
                              : false;
                            const nextRoomId = roomStillValid ? s.room_id : null;
                            const nextRoomCode = roomStillValid
                              ? normalizeRoomCodeNoDash(currentRoom?.room_code || s.room_code)
                              : 'RM00';
                            const nextAreaProses = roomStillValid
                              ? s.area_proses
                              : currentRoom && s.area_proses === currentRoom.room_name
                                ? ''
                                : s.area_proses;
                            const nextAssetCode =
                              s.numbering_mode === 'manual' && isStandardEqpCode(s.asset_code)
                                ? syncEqpCodeSegments(s.asset_code, {
                                    roomCode: nextRoomCode,
                                    buildingCode: nextCode,
                                  })
                                : s.asset_code;
                            return {
                              ...s,
                              gedung_area: nextGedungArea,
                              building_id: matchedBldg.id,
                              building_code: nextCode,
                              lokasi: deriveLokasi(nextGedungArea, s.divisi),
                              room_id: nextRoomId,
                              room_code: nextRoomCode,
                              area_proses: nextAreaProses,
                              asset_code: nextAssetCode,
                            };
                          });
                          setFormDirty(true);
                        }}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                      >
                        <option value="">-- Pilih Gedung --</option>
                        {effectiveFormBuildingId &&
                          !activeBuildings.some((b) => b.id === effectiveFormBuildingId) &&
                          selectedFormBuilding && (
                            <option value={selectedFormBuilding.id}>
                              {formatBuildingDropdownLabel(selectedFormBuilding)} [Nonaktif]
                            </option>
                          )}
                        {buildingOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>

                    <div>
                      <AutoCodeField
                        label="Grup PM (Otomatis dari Gedung & Divisi)"
                        value={formatPmGroupDisplayLabel(
                          resolveAssetPmGroup(
                            {
                              building_id: effectiveFormBuildingId || null,
                              building_code: effectiveFormBuildingCode,
                              gedung_area: formState.gedung_area,
                              divisi: formState.divisi,
                              lokasi: formState.lokasi,
                            },
                            buildings,
                            rooms,
                            areas
                          )
                        )}
                        leadingIcon="layers"
                        badgeText="Otomatis"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Area Proses / Ruangan
                      </label>
                      <input
                        disabled={!canEdit}
                        type="text"
                        value={formState.area_proses}
                        onChange={(e) => {
                          setFormState((s) => ({ ...s, area_proses: e.target.value }));
                          setFormDirty(true);
                        }}
                        placeholder="Mis. Ruang Filling / Boiler Room"
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Posisi / Titik Lokasi Fisik (Opsional)
                      </label>
                      <input
                        disabled={!canEdit}
                        type="text"
                        value={formState.physical_position}
                        onChange={(e) => {
                          setFormState((s) => ({ ...s, physical_position: e.target.value }));
                          setFormDirty(true);
                        }}
                        placeholder="Mis. Dinding Utara dekat pintu"
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Kritikalitas
                    </label>
                    <SearchableSelect
                      disabled={!canEdit}
                      value={formState.kritikalitas}
                      onChange={(val) => {
                        setFormState((s) => ({
                          ...s,
                          kritikalitas: val as AssetKritikalitas,
                        }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      <option value="Low">Low</option>
                      <option value="Medium">Medium</option>
                      <option value="High">High</option>
                      <option value="Critical">Critical</option>
                    </SearchableSelect>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Merk
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.merk}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, merk: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Model / Tipe
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.model}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, model: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      No Seri (S/N)
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.no_seri}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, no_seri: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Tahun Pembuatan
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.tahun}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, tahun: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Tgl Instalasi
                    </label>
                    <input
                      disabled={!canEdit}
                      type="date"
                      value={formState.tgl_instalasi}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, tgl_instalasi: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Kapasitas
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.kapasitas}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, kapasitas: e.target.value }));
                        setFormDirty(true);
                      }}
                      placeholder="Mis. 500 kg/jam"
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Daya (kW / HP)
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.daya}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, daya: e.target.value }));
                        setFormDirty(true);
                      }}
                      placeholder="Mis. 7.5 kW"
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Tegangan / Phase
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.tegangan}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, tegangan: e.target.value }));
                        setFormDirty(true);
                      }}
                      placeholder="380V / 3 Phase"
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Vendor / Supplier
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      list="vendor-suggestions"
                      value={formState.vendor}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, vendor: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                    <datalist id="vendor-suggestions">
                      {vendors.map((v) => (
                        <option key={v.id} value={v.nama_vendor} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      URL Manual Book
                    </label>
                    <input
                      disabled={!canEdit}
                      type="url"
                      value={formState.manual_url}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, manual_url: e.target.value }));
                        setFormDirty(true);
                      }}
                      placeholder="https://..."
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                    Komponen Utama
                  </label>
                  <textarea
                    disabled={!canEdit}
                    rows={2}
                    value={formState.komponen_utama}
                    onChange={(e) => {
                      setFormState((s) => ({ ...s, komponen_utama: e.target.value }));
                      setFormDirty(true);
                    }}
                    placeholder="Motor, Inverter, Gearbox, Bearing, Heater..."
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Spek Tambahan
                    </label>
                    <textarea
                      disabled={!canEdit}
                      rows={2}
                      value={formState.spek_lain}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, spek_lain: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Catatan Teknis
                    </label>
                    <textarea
                      disabled={!canEdit}
                      rows={2}
                      value={formState.catatan}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, catatan: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                {/* Foto Mesin via Upload Gambar (Galeri / File Perangkat) */}
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
                  <div>
                    <p className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc]">Foto Fisik Mesin</p>
                    <p className="text-[11px] text-[#475569] dark:text-slate-400">
                      Unggah foto mesin dari galeri atau file perangkat ke bucket{' '}
                      <code className="text-amber-700 dark:text-amber-300">cmms-attachments</code>.
                    </p>
                  </div>
                  <ImageFileUploader
                    label="Pilih / Unggah Foto Mesin"
                    filePrefix={`mesin_${formState.asset_code || 'spec'}`}
                    currentUrl={formState.foto_url}
                    disabled={!canEdit}
                    onUploaded={(res) => {
                      setFormState((s) => ({
                        ...s,
                        foto_path: res.storagePath,
                        foto_url: res.publicUrl,
                      }));
                      setFormDirty(true);
                    }}
                    onClear={() => {
                      setFormState((s) => ({ ...s, foto_path: '', foto_url: '' }));
                      setFormDirty(true);
                    }}
                  />
                </div>
              </form>
            ),
          },
          {
            id: 'qr',
            label: 'Riwayat/QR',
            icon: 'qrcode',
            content: (
              <div className="space-y-4">
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-5 flex flex-col items-center text-center space-y-4">
                  {effectiveAssetCode.trim() ? (
                    <>
                      <div className="bg-white text-black p-[2.5mm] rounded-xl border border-slate-300 shadow-lg w-[50mm] h-[50mm] flex flex-col items-center justify-center gap-[1.4mm] text-center overflow-hidden">
                        {effectiveDrawerQr && (
                          <img
                            src={effectiveDrawerQr}
                            alt={`QR ${formState.asset_name || effectiveAssetCode}`}
                            className="w-[31mm] h-[31mm] object-contain shrink-0 block"
                          />
                        )}
                        <div className="w-full space-y-[0.5mm]">
                          <p className="text-[7pt] font-semibold text-slate-700 leading-tight truncate">
                            {formState.gedung_area || formState.lokasi || 'LBI'}
                          </p>
                          <p className="text-[7.5pt] font-bold text-black leading-tight line-clamp-2 break-words">
                            {formState.asset_name || 'Nama Mesin'}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-1 max-w-md">
                        <p className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc]">URL Scan QR Lapor Masalah (Anti-Putus via ID Mesin):</p>
                        <p className="text-[11px] font-mono text-amber-700 dark:text-amber-300 break-all bg-slate-50 dark:bg-[#0b1220] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/60">
                          {buildMachineIssueQrUrl(effectiveQrIdentifier)}
                        </p>
                      </div>

                      <div className="flex flex-wrap justify-center gap-2">
                        {formState.id && (
                          <TactileButton
                            variant="gold"
                            icon="print"
                            iconVariant="sr"
                            onClick={() =>
                              setQrPrintItems([
                                {
                                  id: formState.id!,
                                  asset_id: formState.id!,
                                  code: effectiveAssetCode,
                                  name: formState.asset_name,
                                  lokasi: formState.gedung_area || formState.lokasi,
                                },
                              ])
                            }
                            className="px-4 py-2 text-xs"
                          >
                            Cetak QR 50×50 mm
                          </TactileButton>
                        )}
                        {canOperate && (
                          <TactileButton
                            variant="obsidian"
                            icon="shield-exclamation"
                            onClick={() => setReportMachineCode(effectiveAssetCode)}
                            className="px-4 py-2 text-xs"
                          >
                            Uji Form Lapor Masalah QR
                          </TactileButton>
                        )}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[#475569] dark:text-slate-400">
                      Isi ID Equipment terlebih dahulu untuk melihat pratinjau QR 50×50 mm.
                    </p>
                  )}
                </div>

                {formState.id && (
                  <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        Riwayat Laporan Masalah QR Mesin Ini
                      </p>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {
                          issueReports.filter(
                            (r) =>
                              r.asset_id === formState.id ||
                              r.id_mesin === effectiveAssetCode ||
                              r.id_mesin === formState.asset_code
                          ).length
                        }{' '}
                        laporan
                      </span>
                    </div>
                    {(() => {
                      const machineReports = issueReports.filter(
                        (r) =>
                          r.asset_id === formState.id ||
                          r.id_mesin === effectiveAssetCode ||
                          r.id_mesin === formState.asset_code
                      );
                      if (machineReports.length === 0) {
                        return (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Belum ada laporan masalah QR yang tercatat untuk mesin ini.
                          </p>
                        );
                      }
                      return (
                        <div className="space-y-2 max-h-48 overflow-y-auto pr-1 lenis-scroller">
                          {machineReports.slice(0, 10).map((rep) => (
                            <div
                              key={rep.id}
                              onClick={() => setInspectedReport(rep)}
                              className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 p-3 flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <div className="min-w-0">
                                <p className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                                  {rep.report_code} · {rep.nama_pelapor}
                                </p>
                                <p className="text-[11px] text-slate-700 dark:text-slate-300 truncate">
                                  {rep.deskripsi}
                                </p>
                              </div>
                              <StatusBadge
                                tone={
                                  rep.status_mesin === 'Beroperasi dengan Kendala'
                                    ? 'waspada'
                                    : 'kritis'
                                }
                                label={rep.status}
                              />
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            ),
          },
        ]}
      />

      {/* Detail Laporan QR Masuk Modal */}
      <DraggableModal
        open={Boolean(inspectedReport)}
        onClose={() => setInspectedReport(null)}
        title={inspectedReport ? `Laporan QR ${inspectedReport.report_code} · ${inspectedReport.id_mesin}` : ''}
        icon="shield-exclamation"
        size="md"
        footer={
          <TactileButton
            variant="secondary"
            onClick={() => setInspectedReport(null)}
            className="px-4 py-2 text-xs"
          >
            Tutup
          </TactileButton>
        }
      >
        {inspectedReport && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <StatusBadge
                  tone={
                    inspectedReport.status_mesin === 'Beroperasi dengan Kendala'
                      ? 'waspada'
                      : 'kritis'
                  }
                  dot
                  label={inspectedReport.status_mesin}
                />
                <StatusBadge tone="gold" icon={false} label={inspectedReport.status} />
              </div>
              <p className="text-[#475569] dark:text-slate-400">
                Pelapor: <strong className="text-[#0f172a] dark:text-[#f8fafc]">{inspectedReport.nama_pelapor}</strong> (
                {inspectedReport.departemen})
              </p>
              <p className="text-[#475569] dark:text-slate-400">
                Lokasi: <strong className="text-[#0f172a] dark:text-[#f8fafc]">{inspectedReport.lokasi}</strong>
              </p>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60">
                <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mb-1">Deskripsi Masalah:</p>
                <p className="text-[#0f172a] dark:text-[#f8fafc] leading-relaxed">{inspectedReport.deskripsi}</p>
              </div>
            </div>

            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2">
              <p className="text-xs font-bold text-amber-700 dark:text-amber-300">Tanda Tangan Pelapor</p>
              {(() => {
                const sigSrc = inspectedReport.ttd_pelapor_path
                  ? supabase.storage
                      .from('cmms-signatures')
                      .getPublicUrl(inspectedReport.ttd_pelapor_path).data.publicUrl
                  : inspectedReport.ttd_pelapor_data;
                return sigSrc ? (
                  <div className="bg-[#F4F4F5] rounded-xl p-2 flex justify-center">
                    <img src={sigSrc} alt="TTD Pelapor" className="max-h-32 object-contain" />
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Tidak ada lampiran tanda tangan.</p>
                );
              })()}
            </div>
          </div>
        )}
      </DraggableModal>

      {/* Embedded Form Lapor Masalah QR */}
      <DraggableModal
        open={reportMachineCode !== null}
        onClose={() => setReportMachineCode(null)}
        title="Form Lapor Masalah QR"
        icon="qrcode"
        size="lg"
      >
        {reportMachineCode !== null && (
          <QrIssueReportScreen
            embedded
            initialMachineCode={reportMachineCode}
            defaultReporterName={currentUser?.full_name || ''}
            isAuthenticated={Boolean(currentUser)}
            onSubmitted={() => {
              queryClient.invalidateQueries({ queryKey: ['machine_issue_reports'] });
              queryClient.invalidateQueries({ queryKey: ['notifications'] });
            }}
          />
        )}
      </DraggableModal>

      {/* Modal Cetak Label QR 50x50 mm */}
      <QrLabelPrintModal
        open={Boolean(qrPrintItems && qrPrintItems.length > 0)}
        onClose={() => setQrPrintItems(null)}
        preset="MESIN_50MM"
        items={qrPrintItems || []}
      />

      {/* Modal Konfirmasi Konversi Format ID Equipment Lama */}
      <DraggableModal
        open={migrateModalOpen}
        onClose={() => setMigrateModalOpen(false)}
        title="Konversi Format ID Equipment Lama"
        icon="refresh"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setMigrateModalOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={migrateLegacyCodes.isPending || legacyNonEqpAssets.length === 0}
              onClick={() => void handleConfirmMigrateLegacy()}
              icon="check"
              className="px-4 py-2 text-xs"
            >
              {migrateLegacyCodes.isPending
                ? 'Mengonversi...'
                : `Konversi ${legacyNonEqpAssets.length} Mesin`}
            </TactileButton>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 bg-slate-50 dark:bg-[#182336] p-4 space-y-2">
            <p className="font-semibold text-amber-800 dark:text-amber-300">Jaminan Integritas Data</p>
            <ul className="space-y-1.5 text-slate-700 dark:text-slate-300 list-disc pl-4">
              <li>
                Mode penomoran seluruh mesin yang dikonversi <strong>tetap Manual</strong>.
              </li>
              <li>
                Kode mesin lama otomatis disimpan di kolom <span className="font-mono">legacy_machine_id</span> agar QR lama yang sudah tercetak tetap terhubung.
              </li>
              <li>
                Seluruh histori Work Order, Activity Logbook, PM, Sparepart, dan Layout LBI terhubung via UUID internal sehingga tidak pernah terputus.
              </li>
              <li>
                Data lama tanpa bulan/tahun pengadaan memakai fallback <span className="font-mono">000000</span> dan ruangan kosong memakai <span className="font-mono">RM00</span>.
              </li>
            </ul>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#152033] p-4 space-y-2.5">
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Contoh Pratinjau Konversi (5 data pertama)
            </p>
            <div className="space-y-2">
              {(() => {
                const usedSeqs = assets
                  .filter((a) => isStandardEqpCode(a.asset_code))
                  .map((a) => extractEqpSequenceNumber(a.asset_code))
                  .filter((n): n is number => n !== null);
                return legacyNonEqpAssets.slice(0, 5).map((item) => {
                  const nextSeq = findSmallestMissingSeq(usedSeqs);
                  usedSeqs.push(nextSeq);
                  const bObj = item.building_id ? buildingByIdMap.get(item.building_id) : null;
                  const bldg = bObj
                    ? getBuildingShortCode(bObj, item.divisi)
                    : item.building_code || deriveBuildingShortCode(item.gedung_area, item.divisi);
                  const room = normalizeRoomCodeNoDash(
                    item.master_rooms?.room_code || item.room_code
                  );
                  const abbr =
                    resolveMachineAbbrV2(item.asset_name, machineInitials, {
                      assets,
                      buildingId: item.building_id || null,
                      roomId: item.room_id || item.master_rooms?.id || null,
                      buildingCode: bldg,
                      roomCode: room,
                      excludeAssetId: item.id,
                    }).abbr || 'EQP';
                  const period =
                    item.procurement_period && /^\d{6}$/.test(item.procurement_period)
                      ? item.procurement_period
                      : '000000';
                  const seqStr = String(nextSeq).padStart(Math.max(3, String(nextSeq).length), '0');
                  const previewCode = `EQP/${seqStr}/${period}/${room}/${abbr}/ME/${bldg}`;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-2.5 space-y-1"
                    >
                      <p className="text-[#0f172a] dark:text-[#f8fafc] font-semibold truncate">{item.asset_name}</p>
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                        <span className="text-[#475569] dark:text-slate-400">{item.asset_code}</span>
                        <span className="text-slate-500 dark:text-slate-400">→</span>
                        <span className="text-amber-700 dark:text-amber-300 font-semibold break-all">{previewCode}</span>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      </DraggableModal>

      {/* Modal Scanner QR */}
      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(parsed) => {
          if (parsed.kind === 'machine') {
            setReportMachineCode(parsed.code);
          } else if (parsed.kind === 'lbi_monitor') {
            alert(`QR Monitoring Layout LBI terdeteksi (${parsed.areaKey}). Gunakan Scan QR di header atas untuk membuka Mode Inspeksi.`);
          } else {
            alert(`QR terdeteksi (${parsed.kind}): ${parsed.kind === 'sparepart' ? parsed.code : parsed.raw}`);
          }
        }}
      />
    </div>
  );
};
