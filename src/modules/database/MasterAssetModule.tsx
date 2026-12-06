import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AssetDivisi,
  AssetGedungArea,
  AssetKritikalitas,
  AssetLokasi,
  MachineIssueReport,
  MasterAssetFull,
  QrPrintLogRow,
  fetchPreviewMasterAutoNumber,
  useDeleteAsset,
  useMachineIssueReports,
  useMasterAssetsWithSpecs,
  useQrPrintLogs,
  useSaveAssetWithSpec,
  useVendors,
} from '../../hooks/useMasterDatabaseQueries';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { buildMachineIssueQrUrl, generateQrDataUrl } from '../../lib/qrUtils';
import { supabase } from '../../lib/supabase';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { ImageFileUploader } from '../../components/ui/ImageFileUploader';
import {
  calcNextAssetCodes,
  extractSavedEquipmentPrefixes,
  normalizePrefixToken,
  normalizeUppercaseCode,
  parsePrefixFromAssetCode,
} from '../../lib/masterAutoNumber';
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
  equipment_prefix: string;
  regenerate_code: boolean;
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

function createEmptyAssetForm(defaultLokasi: AssetLokasi = 'Mesin LBI 1'): AssetFormState {
  const isLbi2 = defaultLokasi.includes('LBI 2');
  const isFac = defaultLokasi.startsWith('Fac');
  return {
    system_code: '',
    equipment_prefix: '',
    regenerate_code: false,
    asset_code: '',
    asset_name: '',
    divisi: isFac ? 'Facility' : 'Mesin Produksi',
    gedung_area: isLbi2 ? 'LBI 2 - Mandu' : 'LBI 1',
    lokasi: defaultLokasi,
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
  const { currentUser, setTabDirty } = useTabStore();
  const canEdit = isAdminOrSuper(currentUser?.role);
  const canOperate = isOperationalRole(currentUser?.role);

  const { data: assets = [], isLoading } = useMasterAssetsWithSpecs();
  const { data: issueReports = [], isLoading: loadingReports } = useMachineIssueReports();
  const { data: printLogs = [], isLoading: loadingLogs } = useQrPrintLogs();
  const { data: vendors = [] } = useVendors();
  const saveAsset = useSaveAssetWithSpec();
  const deleteAsset = useDeleteAsset();

  const [secView, setSecView] = useState<AssetSecView>('all');
  const [secCollapsed, setSecCollapsed] = useState(false);

  const [search, setSearch] = useState('');
  const [filterArea, setFilterArea] = useState<string>('all');
  const [filterDivisi, setFilterDivisi] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  // Batch QR Selection
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [qrPrintItems, setQrPrintItems] = useState<QrPrintableItem[] | null>(null);

  // SlideOver Detail / Form Mesin + Spek
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'info' | 'spek' | 'qr'>('info');
  const [formState, setFormState] = useState<AssetFormState>(() => createEmptyAssetForm());
  const [formDirty, setFormDirty] = useState(false);
  const [drawerQrPreview, setDrawerQrPreview] = useState<string>('');
  const [serverAssetPreview, setServerAssetPreview] = useState<{
    scope: string;
    system_code?: string;
    asset_code?: string;
  } | null>(null);

  const savedPrefixes = useMemo(() => extractSavedEquipmentPrefixes(assets), [assets]);

  const localAssetAuto = useMemo(
    () => calcNextAssetCodes(assets, formState.equipment_prefix, formState.id),
    [assets, formState.equipment_prefix, formState.id]
  );

  const normalizedPrefixKey = normalizePrefixToken(formState.equipment_prefix);

  useEffect(() => {
    if (!drawerOpen) return;
    if (formState.id && !formState.regenerate_code) return;
    let active = true;
    void fetchPreviewMasterAutoNumber('asset', normalizedPrefixKey).then((res) => {
      if (!active || !res) return;
      setServerAssetPreview({
        scope: normalizedPrefixKey,
        system_code: typeof res.system_code === 'string' ? res.system_code : undefined,
        asset_code: typeof res.asset_code === 'string' ? res.asset_code : undefined,
      });
    });
    return () => {
      active = false;
    };
  }, [drawerOpen, formState.id, formState.regenerate_code, normalizedPrefixKey, assets.length]);

  const matchedServerAsset =
    serverAssetPreview?.scope === normalizedPrefixKey ? serverAssetPreview : null;

  const effectiveSystemCode = formState.id
    ? formState.system_code || localAssetAuto.systemCode
    : matchedServerAsset?.system_code || localAssetAuto.systemCode;

  const effectiveAssetCode =
    formState.id && !formState.regenerate_code
      ? formState.asset_code
      : matchedServerAsset?.asset_code ?? localAssetAuto.assetCode;

  // Scanner & Embedded QR Issue Form
  const [scannerOpen, setScannerOpen] = useState(false);
  const [reportMachineCode, setReportMachineCode] = useState<string | null>(null);
  const [inspectedReport, setInspectedReport] = useState<MachineIssueReport | null>(null);

  useEffect(() => {
    setTabDirty(parentTab.id, formDirty);
  }, [formDirty, parentTab.id, setTabDirty]);

  useEffect(() => {
    if (!drawerOpen || !effectiveAssetCode.trim()) {
      return;
    }
    let active = true;
    void generateQrDataUrl(buildMachineIssueQrUrl(effectiveAssetCode), 220).then((url) => {
      if (active) setDrawerQrPreview(url);
    });
    return () => {
      active = false;
    };
  }, [drawerOpen, effectiveAssetCode]);

  const effectiveDrawerQr =
    drawerOpen && effectiveAssetCode.trim() ? drawerQrPreview : '';

  const countsByLokasi = useMemo(() => {
    const map: Record<string, number> = {
      'Mesin LBI 1': 0,
      'Mesin LBI 2': 0,
      'Fac & Utl LBI 1': 0,
      'Fac & Utl LBI 2': 0,
    };
    assets.forEach((a) => {
      if (map[a.lokasi] !== undefined) map[a.lokasi] += 1;
    });
    return map;
  }, [assets]);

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

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (
        secView !== 'all' &&
        secView !== 'qr_reports' &&
        secView !== 'qr_logs' &&
        a.lokasi !== secView
      ) {
        return false;
      }
      if (filterArea !== 'all' && a.gedung_area !== filterArea) return false;
      if (filterDivisi !== 'all' && a.divisi !== filterDivisi) return false;
      if (filterStatus !== 'all' && a.status !== filterStatus) return false;
      if (!q) return true;
      return (
        a.asset_code.toLowerCase().includes(q) ||
        (a.system_code || '').toLowerCase().includes(q) ||
        a.asset_name.toLowerCase().includes(q) ||
        a.area_proses.toLowerCase().includes(q) ||
        (a.id_equipment || '').toLowerCase().includes(q) ||
        (a.asset_specs?.merk || '').toLowerCase().includes(q)
      );
    });
  }, [assets, secView, filterArea, filterDivisi, filterStatus, search]);

  const selectedPrintableAssets: QrPrintableItem[] = useMemo(() => {
    return filteredAssets
      .filter((a) => selectedIds[a.id])
      .map((a) => ({
        id: a.id,
        asset_id: a.id,
        code: a.asset_code,
        name: a.asset_name,
        lokasi: a.gedung_area || a.lokasi,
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
    setFormState(createEmptyAssetForm(defaultLoc));
    setFormDirty(false);
    setDrawerTab('info');
    setDrawerOpen(true);
  };

  const openAssetDetailDrawer = (asset: MasterAssetFull, initialTab: 'info' | 'spek' | 'qr' = 'info') => {
    const spec = asset.asset_specs;
    setFormState({
      id: asset.id,
      system_code: asset.system_code || '',
      equipment_prefix:
        asset.equipment_prefix || parsePrefixFromAssetCode(asset.asset_code),
      regenerate_code: false,
      asset_code: asset.asset_code,
      asset_name: asset.asset_name,
      divisi: asset.divisi || 'Mesin Produksi',
      gedung_area: asset.gedung_area || 'LBI 1',
      lokasi: asset.lokasi || 'Mesin LBI 1',
      area_proses: asset.area_proses || '',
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
    setFormDirty(false);
    setDrawerTab(initialTab);
    setDrawerOpen(true);
  };

  const handleSaveAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanPrefix = normalizePrefixToken(formState.equipment_prefix);
    if (!formState.id && !cleanPrefix) {
      alert('Prefix ID Equipment / Kode Mesin wajib diisi (contoh: CH, ABF, BLR).');
      return;
    }
    if (!formState.asset_name.trim()) {
      alert('Nama mesin / aset wajib diisi.');
      return;
    }

    let finalAssetCode = effectiveAssetCode;
    let finalSystemCode = effectiveSystemCode;
    if (!formState.id || formState.regenerate_code) {
      const fresh = await fetchPreviewMasterAutoNumber('asset', cleanPrefix);
      if (fresh) {
        if (typeof fresh.asset_code === 'string' && fresh.asset_code) {
          finalAssetCode = fresh.asset_code;
        }
        if (typeof fresh.system_code === 'string' && fresh.system_code && !formState.id) {
          finalSystemCode = fresh.system_code;
        }
      }
    }

    if (!finalAssetCode.trim()) {
      alert('Kode mesin belum terbentuk. Isi Prefix Equipment terlebih dahulu (mis. ABF, CH, BLR).');
      return;
    }

    try {
      await saveAsset.mutateAsync({
        asset: {
          id: formState.id,
          system_code: finalSystemCode,
          equipment_prefix: cleanPrefix,
          regenerate_code: formState.regenerate_code,
          asset_code: finalAssetCode.trim().toUpperCase(),
          asset_name: formState.asset_name.trim(),
          divisi: formState.divisi,
          gedung_area: formState.gedung_area,
          lokasi: formState.lokasi,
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
          className="rounded accent-[#D4AF37] cursor-pointer"
        />
      ),
    },
    {
      key: 'code',
      header: 'ID Equipment / Sistem',
      width: '148px',
      render: (row) => (
        <div>
          <p className="font-mono font-semibold text-[#E8C670]">{row.asset_code}</p>
          <p className="text-[10px] text-[#71717A] font-mono tabular-nums">
            {row.system_code || '-'}
            {row.id_equipment ? ` · ${row.id_equipment}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'name',
      header: 'Nama Mesin & Spek',
      render: (row) => (
        <div className="min-w-[180px]">
          <p className="font-semibold text-[#F8FAFC]">{row.asset_name}</p>
          <p className="text-[11px] text-[#A1A1AA]">
            {[row.asset_specs?.merk, row.asset_specs?.model, row.asset_specs?.kapasitas]
              .filter(Boolean)
              .join(' • ') || 'Belum ada spek terisi'}
          </p>
        </div>
      ),
    },
    {
      key: 'lokasi',
      header: 'Lokasi & Gedung',
      width: '165px',
      render: (row) => (
        <div>
          <p className="text-xs font-semibold text-[#E4E4E7]">{row.lokasi}</p>
          <p className="text-[11px] text-[#71717A]">{row.gedung_area}</p>
        </div>
      ),
    },
    {
      key: 'divisi',
      header: 'Divisi / Proses',
      width: '150px',
      render: (row) => (
        <div>
          <p className="text-xs text-[#E4E4E7]">{row.divisi}</p>
          <p className="text-[11px] text-[#71717A]">{row.area_proses || '-'}</p>
        </div>
      ),
    },
    {
      key: 'pm',
      header: 'PM',
      width: '90px',
      align: 'center',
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
                  lokasi: row.gedung_area || row.lokasi,
                },
              ])
            }
            className="luxury-tactile px-2 py-1.5 rounded-lg bg-[#141821] border border-white/[0.10] hover:border-[#D4AF37]/45 text-[#E8C670] cursor-pointer"
          >
            <FlaticonIcon name="qrcode" size="sm" />
          </button>
          {canOperate && (
            <button
              type="button"
              title="Lapor Masalah QR"
              onClick={() => setReportMachineCode(row.asset_code)}
              className="luxury-tactile px-2 py-1.5 rounded-lg bg-amber-500/12 border border-amber-500/35 hover:bg-amber-500/20 text-[#FCD34D] cursor-pointer"
            >
              <FlaticonIcon name="shield-exclamation" size="sm" />
            </button>
          )}
          <button
            type="button"
            onClick={() => openAssetDetailDrawer(row, 'info')}
            className="luxury-tactile px-2.5 py-1.5 rounded-lg bg-[#141821] border border-white/[0.10] hover:border-[#D4AF37]/45 text-[#F8FAFC] font-semibold text-[11px] cursor-pointer"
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
      render: (row) => (
        <div>
          <p className="font-mono font-extrabold text-[#E8C670]">{row.report_code}</p>
          <p className="text-[10px] text-[#71717A]">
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
      render: (row) => (
        <div>
          <p className="font-mono font-bold text-[#F8FAFC]">{row.id_mesin}</p>
          <p className="text-[11px] text-[#A1A1AA] truncate max-w-[200px]">{row.nama_mesin}</p>
          <p className="text-[10px] text-[#71717A]">{row.lokasi}</p>
        </div>
      ),
    },
    {
      key: 'reporter',
      header: 'Pelapor',
      width: '150px',
      render: (row) => (
        <div>
          <p className="font-semibold text-[#F8FAFC]">{row.nama_pelapor}</p>
          <p className="text-[11px] text-[#A1A1AA]">{row.departemen}</p>
        </div>
      ),
    },
    {
      key: 'status_mesin',
      header: 'Kondisi Mesin',
      width: '175px',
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
      render: (row) => <p className="text-xs text-[#E4E4E7] line-clamp-2">{row.deskripsi}</p>,
    },
    {
      key: 'status',
      header: 'Status Tindak',
      width: '165px',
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
          {row.no_wo && <p className="text-[10px] font-mono text-[#E8C670] mt-0.5">{row.no_wo}</p>}
        </div>
      ),
    },
  ];

  const logColumns: VirtualColumn<QrPrintLogRow>[] = [
    {
      key: 'printed_at',
      header: 'Waktu Cetak',
      width: '160px',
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
      render: (row) => <span className="font-mono font-bold text-[#E8C670]">{row.item_code}</span>,
    },
    {
      key: 'item_name',
      header: 'Nama Aset / Item',
      render: (row) => <span className="font-semibold text-[#F8FAFC]">{row.item_name}</span>,
    },
    {
      key: 'lokasi',
      header: 'Lokasi / Rak',
      width: '140px',
      render: (row) => <span className="text-[#A1A1AA]">{row.lokasi || '-'}</span>,
    },
    {
      key: 'qty',
      header: 'Qty',
      width: '70px',
      align: 'right',
      render: (row) => <span className="font-bold">{row.jumlah_label}</span>,
    },
    {
      key: 'by',
      header: 'Dicetak Oleh',
      width: '150px',
      render: (row) => <span className="text-[#A1A1AA]">{row.printed_by_name}</span>,
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20">
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <SecondarySidebar
          title="Master Aset"
          subtitle="LBI 1 & LBI 2 + Ekosistem QR"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => setSecView(id as AssetSecView)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          {/* Header Banner */}
          <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 sm:p-5 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-[#E8C670]">
                  Database master · QR 50×50 mm
                </span>
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-[#F8FAFC] mt-1">
                {secView === 'qr_reports'
                  ? 'Laporan Masalah Mesin via QR'
                  : secView === 'qr_logs'
                  ? 'Riwayat Cetak Label QR'
                  : secView === 'all'
                  ? 'Master Aset Mesin & Spek Teknis'
                  : `Daftar Aset — ${secView}`}
              </h2>
              <p className="text-xs text-[#A1A1AA]">
                Kartu mesin lengkap (Plan PM, Disposan, Spek Mesin) serta cetak &amp; scan QR lapor masalah.
              </p>
            </div>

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
              {/* Bar Filter & Seleksi */}
              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-3.5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5 items-center">
                <div className="relative xl:col-span-2">
                  <FlaticonIcon
                    name="search"
                    size="sm"
                    className="text-[#71717A] absolute left-3 top-2.5"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari kode mesin, nama, equipment, atau merk..."
                    className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                  />
                </div>

                <select
                  value={filterArea}
                  onChange={(e) => setFilterArea(e.target.value)}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="all">Semua Gedung/Area</option>
                  <option value="LBI 1">LBI 1</option>
                  <option value="LBI 2 - Mandu">LBI 2 - Mandu</option>
                  <option value="LBI 2 - Seaweed">LBI 2 - Seaweed</option>
                </select>

                <select
                  value={filterDivisi}
                  onChange={(e) => setFilterDivisi(e.target.value)}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="all">Semua Divisi</option>
                  <option value="Mesin Produksi">Mesin Produksi</option>
                  <option value="Facility">Facility</option>
                  <option value="Utility">Utility</option>
                </select>

                <div className="flex items-center gap-2">
                  <select
                    value={filterStatus}
                    onChange={(e) => setFilterStatus(e.target.value)}
                    className="luxury-input flex-1 px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Status</option>
                    <option value="Operasional">Operasional</option>
                    <option value="Maintenance">Maintenance</option>
                    <option value="Breakdown">Breakdown</option>
                    <option value="Standby">Standby</option>
                    <option value="Disposed">Disposed</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleToggleAllFiltered}
                    title="Pilih/batal pilih semua hasil filter untuk cetak QR"
                    className="luxury-tactile px-2.5 py-2 rounded-xl bg-[#141821] border border-white/[0.10] hover:border-[#D4AF37]/40 text-[11px] font-semibold text-[#E8C670] shrink-0 cursor-pointer"
                  >
                    Pilih QR
                  </button>
                </div>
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

      {/* Zona 4 SlideOverLayer — Kartu Mesin + Spek Mesin + Preview QR */}
      <SlideOverLayer
        open={drawerOpen}
        onClose={() => {
          setFormDirty(false);
          setDrawerOpen(false);
        }}
        title={formState.id ? `Kartu Mesin: ${formState.asset_code}` : 'Tambah Mesin Baru'}
        subtitle={
          formState.id
            ? `${formState.asset_name} • ${formState.lokasi}`
            : 'Lengkapi data aset, rencana PM, dan spesifikasi teknis mesin'
        }
        icon="microchip"
        size="xl"
        isDirty={formDirty}
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div>
              {canEdit && formState.id && (
                <TactileButton
                  variant="danger"
                  onClick={handleDeleteCurrentAsset}
                  icon="trash"
                  className="px-3.5 py-2 text-xs"
                >
                  Hapus Mesin
                </TactileButton>
              )}
            </div>
            <div className="flex items-center gap-2">
              <TactileButton
                variant="secondary"
                onClick={() => {
                  if (formDirty && !window.confirm('Buang perubahan pada kartu mesin?')) return;
                  setFormDirty(false);
                  setDrawerOpen(false);
                }}
                className="px-4 py-2 text-xs"
              >
                Tutup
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
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Sub-navigasi Tab Kartu Mesin */}
          <div className="flex flex-wrap gap-1.5 border-b border-white/[0.08] pb-3">
            {[
              { id: 'info' as const, label: 'Info Dasar, PM & Disposan', icon: 'microchip' },
              { id: 'spek' as const, label: 'Spek Mesin & Foto', icon: 'settings-sliders' },
              { id: 'qr' as const, label: 'Label QR 50×50 mm', icon: 'qrcode' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setDrawerTab(t.id)}
                className={`luxury-tactile px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer border ${
                  drawerTab === t.id
                    ? 'bg-[#D4AF37]/16 border-[#D4AF37]/45 text-[#F3DC99]'
                    : 'bg-[#141821] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                }`}
              >
                <FlaticonIcon name={t.icon} variant={drawerTab === t.id ? 'sr' : 'rr'} size="sm" />
                {t.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSaveAsset} className="space-y-4">
            {drawerTab === 'info' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#121620] p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <AutoCodeField
                      label="ID Sistem (Index Global)"
                      value={effectiveSystemCode}
                      leadingIcon="database"
                      badgeText={formState.id ? 'Terkunci' : 'Auto'}
                      helperText="Indeks internal Master Mesin (AST-0001)"
                    />

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-[#E8C670]">
                          Prefix ID Equipment *
                        </label>
                        {formState.id ? (
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => {
                              setFormState((s) => ({
                                ...s,
                                regenerate_code: !s.regenerate_code,
                              }));
                              setFormDirty(true);
                            }}
                            className="text-[10px] font-semibold text-[#E8C670] hover:underline cursor-pointer"
                          >
                            {formState.regenerate_code ? 'Batal ubah prefix' : 'Ubah prefix'}
                          </button>
                        ) : (
                          <span className="text-[10px] text-[#71717A]">Ketik / Pilih</span>
                        )}
                      </div>
                      <input
                        required={!formState.id}
                        disabled={!canEdit || Boolean(formState.id && !formState.regenerate_code)}
                        type="text"
                        list="saved-equipment-prefixes"
                        value={formState.equipment_prefix}
                        onChange={(e) => {
                          const cleaned = e.target.value
                            .toUpperCase()
                            .replace(/\s+/g, '')
                            .replace(/-\d+$/, '');
                          setFormState((s) => ({
                            ...s,
                            equipment_prefix: cleaned,
                          }));
                          setFormDirty(true);
                        }}
                        onBlur={() =>
                          setFormState((s) => ({
                            ...s,
                            equipment_prefix: normalizePrefixToken(s.equipment_prefix),
                          }))
                        }
                        placeholder="Mis. ABF, CH, BLR"
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono font-semibold uppercase disabled:opacity-60"
                      />
                      <datalist id="saved-equipment-prefixes">
                        {savedPrefixes.map((p) => (
                          <option
                            key={p.prefix}
                            value={p.prefix}
                            label={`${p.count} unit · berikutnya ${p.nextCode}`}
                          />
                        ))}
                      </datalist>
                      <p className="text-[10px] text-[#71717A] mt-1">
                        Prefix baru tersimpan otomatis tanpa perlu buat Master Prefix
                      </p>
                    </div>

                    <AutoCodeField
                      label="ID Equipment / Kode Mesin"
                      value={effectiveAssetCode}
                      placeholder="Ketik prefix (mis. ABF)"
                      leadingIcon="qrcode"
                      badgeText={formState.id && !formState.regenerate_code ? 'Terkunci' : 'Auto'}
                      helperText={
                        effectiveAssetCode
                          ? `Urutan otomatis + Gap-Filling (${effectiveAssetCode})`
                          : 'Pilih/ketik prefix di samping -> otomatis jadi ABF-01, ABF-02, dst.'
                      }
                    />
                  </div>

                  {/* Quick-Pick Chips Prefix yang Pernah Tersimpan */}
                  {(!formState.id || formState.regenerate_code) && savedPrefixes.length > 0 && (
                    <div className="pt-1 border-t border-white/[0.06]">
                      <p className="text-[10px] font-medium text-[#A1A1AA] mb-1.5">
                        Klik cepat prefix yang sudah ada (nomor urut otomatis lanjut / isi celah kosong):
                      </p>
                      <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto pr-1">
                        {savedPrefixes.map((p) => {
                          const isSelected =
                            normalizePrefixToken(formState.equipment_prefix) === p.prefix;
                          return (
                            <button
                              key={p.prefix}
                              type="button"
                              onClick={() => {
                                setFormState((s) => ({
                                  ...s,
                                  equipment_prefix: p.prefix,
                                }));
                                setFormDirty(true);
                              }}
                              className={`px-2 py-1 rounded-lg text-[11px] font-mono cursor-pointer border inline-flex items-center gap-1.5 ${
                                isSelected
                                  ? 'bg-[#D4AF37]/20 border-[#D4AF37]/50 text-[#F3DC99] font-semibold'
                                  : 'bg-[#0E1117] border-white/[0.08] hover:border-[#D4AF37]/35 text-[#E4E4E7]'
                              }`}
                            >
                              <span>{p.prefix}</span>
                              <span className="text-[10px] text-[#E8C670]">→ {p.nextCode}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                      Nama Mesin / Equipment *
                    </label>
                    <input
                      required
                      disabled={!canEdit}
                      type="text"
                      value={formState.asset_name}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, asset_name: e.target.value }));
                        setFormDirty(true);
                      }}
                      placeholder="Contoh: Air Blast Freezer 02 / Chiller Line 1"
                      className="luxury-input w-full px-3 py-2 rounded-xl text-sm font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                      No. Tag Nameplate (Opsional)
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
                      placeholder="EQP/0001/..."
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono uppercase"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                      Divisi / Bagian
                    </label>
                    <select
                      disabled={!canEdit}
                      value={formState.divisi}
                      onChange={(e) => {
                        const divisi = e.target.value as AssetDivisi;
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
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                      Gedung / Area
                    </label>
                    <select
                      disabled={!canEdit}
                      value={formState.gedung_area}
                      onChange={(e) => {
                        const gedung_area = e.target.value as AssetGedungArea;
                        setFormState((s) => ({
                          ...s,
                          gedung_area,
                          lokasi: deriveLokasi(gedung_area, s.divisi),
                        }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      <option value="LBI 1">LBI 1</option>
                      <option value="LBI 2 - Mandu">LBI 2 - Mandu</option>
                      <option value="LBI 2 - Seaweed">LBI 2 - Seaweed</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                      Kategori Lokasi Tetap
                    </label>
                    <select
                      disabled={!canEdit}
                      value={formState.lokasi}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, lokasi: e.target.value as AssetLokasi }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      <option value="Mesin LBI 1">Mesin LBI 1</option>
                      <option value="Mesin LBI 2">Mesin LBI 2</option>
                      <option value="Fac & Utl LBI 1">Fac &amp; Utl LBI 1</option>
                      <option value="Fac & Utl LBI 2">Fac &amp; Utl LBI 2</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                      Status Mesin
                    </label>
                    <select
                      disabled={!canEdit}
                      value={formState.status}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, status: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      <option value="Operasional">Operasional</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Breakdown">Breakdown</option>
                      <option value="Standby">Standby</option>
                      <option value="Disposed">Disposed</option>
                    </select>
                  </div>
                </div>

                {/* Pengaturan PM */}
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#E8C670]">
                      Konfigurasi Preventive Maintenance (PM)
                    </span>
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC] cursor-pointer">
                      <input
                        disabled={!canEdit}
                        type="checkbox"
                        checked={formState.ikut_pm}
                        onChange={(e) => {
                          setFormState((s) => ({ ...s, ikut_pm: e.target.checked }));
                          setFormDirty(true);
                        }}
                        className="rounded accent-[#D4AF37]"
                      />
                      Ikut Jadwal PM
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                      <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
              </div>
            )}

            {drawerTab === 'spek' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                      Kritikalitas
                    </label>
                    <select
                      disabled={!canEdit}
                      value={formState.kritikalitas}
                      onChange={(e) => {
                        setFormState((s) => ({
                          ...s,
                          kritikalitas: e.target.value as AssetKritikalitas,
                        }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      <option value="Low">Low</option>
                      <option value="Medium">Medium</option>
                      <option value="High">High</option>
                      <option value="Critical">Critical</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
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
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
                  <div>
                    <p className="text-xs font-bold text-[#F8FAFC]">Foto Fisik Mesin</p>
                    <p className="text-[11px] text-[#A1A1AA]">
                      Unggah foto mesin dari galeri atau file perangkat ke bucket{' '}
                      <code className="text-[#E8C670]">cmms-attachments</code>.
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
              </div>
            )}

            {drawerTab === 'qr' && (
              <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 p-5 flex flex-col items-center text-center space-y-4">
                {effectiveAssetCode.trim() ? (
                  <>
                    <div className="bg-white text-black p-3 rounded-xl border border-slate-300 shadow-lg w-[50mm] h-[50mm] flex flex-col items-center justify-between">
                      <div className="w-full flex justify-between text-[7pt] font-bold border-b border-slate-800 pb-0.5">
                        <span>PT LBI • MTC</span>
                        <span>{formState.gedung_area}</span>
                      </div>
                      {effectiveDrawerQr && (
                        <img
                          src={effectiveDrawerQr}
                          alt={`QR ${effectiveAssetCode}`}
                          className="w-[26mm] h-[26mm] object-contain"
                        />
                      )}
                      <div className="w-full">
                        <p className="font-mono font-extrabold text-[8.5pt] leading-none truncate">
                          {effectiveAssetCode}
                        </p>
                        <p className="text-[6.8pt] font-semibold line-clamp-2 mt-0.5">
                          {formState.asset_name || 'Nama Mesin'}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1 max-w-md">
                      <p className="text-xs font-bold text-[#F8FAFC]">URL Scan QR Lapor Masalah:</p>
                      <p className="text-[11px] font-mono text-[#E8C670] break-all bg-[#0B0D12] px-3 py-1.5 rounded-lg border border-white/[0.08]">
                        {buildMachineIssueQrUrl(effectiveAssetCode)}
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
                  <p className="text-xs text-[#A1A1AA]">
                    Isi Prefix ID Equipment terlebih dahulu untuk melihat pratinjau QR 50×50 mm.
                  </p>
                )}
              </div>
            )}
          </form>
        </div>
      </SlideOverLayer>

      {/* Detail Laporan QR Masuk Drawer */}
      <SlideOverLayer
        open={Boolean(inspectedReport)}
        onClose={() => setInspectedReport(null)}
        title={inspectedReport ? `Laporan QR ${inspectedReport.report_code}` : ''}
        subtitle={
          inspectedReport
            ? `${inspectedReport.id_mesin} — ${inspectedReport.nama_mesin}`
            : ''
        }
        icon="shield-exclamation"
        size="md"
      >
        {inspectedReport && (
          <div className="space-y-4">
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2.5 text-xs">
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
              <p className="text-[#A1A1AA]">
                Pelapor: <strong className="text-[#F8FAFC]">{inspectedReport.nama_pelapor}</strong> (
                {inspectedReport.departemen})
              </p>
              <p className="text-[#A1A1AA]">
                Lokasi: <strong className="text-[#F8FAFC]">{inspectedReport.lokasi}</strong>
              </p>
              <div className="pt-2 border-t border-white/[0.06]">
                <p className="text-[11px] font-semibold text-[#E8C670] mb-1">Deskripsi Masalah:</p>
                <p className="text-[#F8FAFC] leading-relaxed">{inspectedReport.deskripsi}</p>
              </div>
            </div>

            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2">
              <p className="text-xs font-bold text-[#E8C670]">Tanda Tangan Pelapor</p>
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
                  <p className="text-[11px] text-[#71717A]">Tidak ada lampiran tanda tangan.</p>
                );
              })()}
            </div>
          </div>
        )}
      </SlideOverLayer>

      {/* Embedded Form Lapor Masalah QR */}
      <SlideOverLayer
        open={reportMachineCode !== null}
        onClose={() => setReportMachineCode(null)}
        title="Form Lapor Masalah QR"
        subtitle={reportMachineCode ? `Kode Mesin: ${reportMachineCode}` : 'Scan atau pilih mesin'}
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
      </SlideOverLayer>

      {/* Modal Cetak Label QR 50x50 mm */}
      <QrLabelPrintModal
        open={Boolean(qrPrintItems && qrPrintItems.length > 0)}
        onClose={() => setQrPrintItems(null)}
        preset="MESIN_50MM"
        items={qrPrintItems || []}
      />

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
