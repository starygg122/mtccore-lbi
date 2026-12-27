import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import {
  AreaMesinMultiSelect,
  AreaMesinSelectionValue,
  buildAreaMesinSummary,
  hydrateAreaMesinSelection,
} from '../../components/ui/AreaMesinMultiSelect';
import {
  useSpareparts,
  useSaveSparepartWithUoms,
  useRebaseSparepartUom,
  useDeleteSparepart,
  Sparepart,
} from '../../hooks/useCmmsQueries';
import {
  fetchPreviewMasterAutoNumber,
  useMasterAssetsWithSpecs,
  useSparepartCategories,
  useUomUnits,
} from '../../hooks/useMasterDatabaseQueries';
import { useMasterBuildings, useMasterRooms } from '../../hooks/useActivityFr43Queries';
import {
  calcNextSparepartCodes,
  getBuildingShortCode,
  normalizeUppercaseCode,
} from '../../lib/masterAutoNumber';
import { QrLabelPrintModal, QrPrintableItem } from '../../components/qr/QrLabelPrintModal';
import {
  MAX_EXTRA_UOM_CONVERSIONS,
  MAX_SPAREPART_UOMS,
  formatNumberId,
  formatStockWithConversions,
} from '../../lib/uomUtils';
import { exportRowsToExcel } from '../../lib/accurateParser';

interface Props {
  parentTab: WorkspaceTab;
}

const JENIS_OPTIONS: Array<'Sparepart' | 'Consumable' | 'Tool' | 'Jasa' | 'Project'> = [
  'Sparepart',
  'Consumable',
  'Tool',
  'Jasa',
  'Project',
];

export const MasterSparepartModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const spPerm = useModulePermission('gdk_sparepart');
  const canCreate = isOperationalRole(currentUser?.role) && spPerm.create;
  const canMutate = isOperationalRole(currentUser?.role) && spPerm.edit;
  const canDeletePart = isAdminOrSuper(currentUser?.role) && spPerm.delete;
  const { data: spareparts = [], isLoading } = useSpareparts();
  const { data: categories = [] } = useSparepartCategories();

  const [search, setSearch] = useState('');
  const [filterJenis, setFilterJenis] = useState<string>('all');
  const [filterKategori, setFilterKategori] = useState<string>('all');
  const [filterAlert, setFilterAlert] = useState<'all' | 'low' | 'unverified'>('all');

  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [qrPrintItems, setQrPrintItems] = useState<QrPrintableItem[] | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Sparepart | undefined>(undefined);
  const [formDirty, setFormDirty] = useState(false);

  const handleNewForm = () => {
    if (!canMutate) return;
    setEditingItem(undefined);
    setFormDirty(false);
    setTabDirty(parentTab.id, false);
    setModalOpen(true);
  };

  const handleEditForm = useCallback(
    (item: Sparepart) => {
      if (!canMutate) return;
      setEditingItem(item);
      setFormDirty(false);
      setTabDirty(parentTab.id, false);
      setModalOpen(true);
    },
    [canMutate, parentTab.id, setTabDirty]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return spareparts.filter((p) => {
      if (filterJenis !== 'all' && (p.jenis || 'Sparepart') !== filterJenis) return false;
      if (filterKategori !== 'all' && p.category !== filterKategori) return false;
      if (filterAlert === 'low' && p.current_stock > p.min_stock) return false;
      if (filterAlert === 'unverified' && p.verifikasi === 'Terverifikasi') return false;
      if (!q) return true;
      return (
        p.part_code.toLowerCase().includes(q) ||
        p.part_name.toLowerCase().includes(q) ||
        (p.id_item || '').toLowerCase().includes(q) ||
        (p.kode_sku_accurate || '').toLowerCase().includes(q) ||
        (p.merk_spek || '').toLowerCase().includes(q) ||
        (p.rack_location || '').toLowerCase().includes(q)
      );
    });
  }, [spareparts, filterJenis, filterKategori, filterAlert, search]);

  const selectedPrintableParts: QrPrintableItem[] = useMemo(() => {
    return filtered
      .filter((p) => selectedIds[p.id])
      .map((p) => ({
        id: p.id,
        sparepart_id: p.id,
        code: p.part_code,
        name: p.part_name,
        subLabel: p.id_item || p.category,
        lokasi: p.rack_location,
      }));
  }, [filtered, selectedIds]);

  const handleToggleAllFiltered = () => {
    const allSelected = filtered.length > 0 && filtered.every((p) => selectedIds[p.id]);
    if (allSelected) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      filtered.forEach((p) => {
        next[p.id] = true;
      });
      setSelectedIds(next);
    }
  };

  const handleExportExcel = () => {
    exportRowsToExcel(
      filtered.map((row) => {
        const stockDisp = formatStockWithConversions(row);
        return {
          'ID Item': row.id_item || '',
          'Kode Item': row.part_code,
          'Kode SKU': row.kode_sku_accurate || '',
          'Nama Barang': row.part_name,
          Kategori: row.category,
          Jenis: row.jenis || 'Sparepart',
          'Satuan Dasar': row.unit,
          'Stok Fisik': row.current_stock,
          'Konversi Satuan': stockDisp.secondaryText || '-',
          'Stok Min': row.min_stock,
          'Stok Max': row.stok_maksimal ?? 0,
          Rak: row.rack_location || '',
          'Harga Satuan': Number(row.harga_valid || row.unit_price || 0),
          Verifikasi: row.verifikasi || 'Draft',
          Status: row.status || 'Aktif',
        };
      }),
      'Master_Sparepart',
      `Master_Sparepart_MTCCore_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  const columns: VirtualColumn<Sparepart>[] = useMemo(
    () => [
    {
      key: 'select',
      header: 'QR',
      width: '44px',
      align: 'center',
      render: (row) => (
        <input
          type="checkbox"
          checked={Boolean(selectedIds[row.id])}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) =>
            setSelectedIds((prev) => ({ ...prev, [row.id]: e.target.checked }))
          }
          aria-label={`Pilih ${row.part_code} untuk cetak QR`}
          className="rounded accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
        />
      ),
    },
    {
      key: 'part_code',
      header: 'Kode Item',
      width: '132px',
      sortValue: (row) => row.part_code,
      filterValue: (row) => `${row.part_code} ${row.id_item || ''}`,
      render: (row) => (
        <div>
          <p className="font-mono font-semibold text-amber-700 dark:text-amber-300">{row.part_code}</p>
          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {row.id_item || '-'}
          </p>
        </div>
      ),
    },
    {
      key: 'kode_sku_accurate',
      header: 'Kode SKU',
      width: '132px',
      sortValue: (row) => row.kode_sku_accurate || '',
      filterValue: (row) => row.kode_sku_accurate || '',
      render: (row) => (
        <span className="font-mono text-xs text-slate-700 dark:text-slate-200 tabular-nums">
          {row.kode_sku_accurate || '-'}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Nama Sparepart & Spek',
      sortValue: (row) => row.part_name || '',
      filterValue: (row) => `${row.part_name} ${row.jenis || ''} ${row.category || ''} ${row.merk_spek || ''}`,
      render: (row) => {
        const uomCount = 1 + (row.uom_conversions?.length || 0);
        const stockDisp = formatStockWithConversions(row);
        return (
          <div className="min-w-[180px]">
            <div className="flex items-center gap-1.5 flex-wrap">
              <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{row.part_name}</p>
              {uomCount > 1 && (
                <span
                  title={stockDisp.tooltip}
                  className="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-[10px] font-medium text-amber-700 dark:text-amber-300 tabular-nums"
                >
                  {uomCount} Satuan
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              {[row.jenis || 'Sparepart', row.category, row.merk_spek].filter(Boolean).join(' • ')}
            </p>
          </div>
        );
      },
    },
    {
      key: 'rack',
      header: 'Rak & Area',
      width: '150px',
      sortValue: (row) => row.rack_location || row.area_mesin || '',
      filterValue: (row) => `${row.rack_location || ''} ${row.area_mesin || ''}`,
      render: (row) => (
        <div>
          <p className="text-xs text-slate-700 dark:text-slate-200">{row.rack_location || '-'}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{row.area_mesin || '-'}</p>
        </div>
      ),
    },
    {
      key: 'stock',
      header: 'Stok / Min',
      width: '185px',
      align: 'right',
      sortValue: (row) => Number(row.current_stock ?? 0),
      filterValue: (row) => `${row.current_stock} ${row.unit || ''} ${row.min_stock}`,
      render: (row) => {
        const isLow = row.current_stock <= row.min_stock;
        const stockDisp = formatStockWithConversions(row);
        return (
          <div className="flex flex-col items-end gap-0.5 tabular-nums" title={stockDisp.tooltip}>
            <span
              className={`px-2.5 py-0.5 rounded-full font-semibold text-[11px] ${
                isLow ? 'mieruka-pill-kritis' : 'mieruka-pill-normal'
              }`}
            >
              {stockDisp.primary}
            </span>
            {stockDisp.secondaryText && (
              <span className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                ({stockDisp.secondaryText})
              </span>
            )}
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Min {formatNumberId(row.min_stock, 2)} / Max {formatNumberId(row.stok_maksimal ?? 0, 2)}
            </span>
          </div>
        );
      },
    },
    {
      key: 'verify',
      header: 'Verifikasi',
      width: '125px',
      align: 'center',
      sortValue: (row) => (row.verifikasi === 'Terverifikasi' ? 'Terverifikasi' : 'Belum'),
      filterValue: (row) => (row.verifikasi === 'Terverifikasi' ? 'Terverifikasi' : 'Belum'),
      render: (row) => (
        <StatusBadge
          tone={row.verifikasi === 'Terverifikasi' ? 'normal' : 'waspada'}
          icon={false}
          label={row.verifikasi === 'Terverifikasi' ? 'Terverifikasi' : 'Belum'}
        />
      ),
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '125px',
      align: 'right',
      sortable: false,
      filterable: false,
      render: (row) => (
        <div
          className="flex items-center justify-end gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            title="Cetak QR 35×35 mm"
            onClick={() =>
              setQrPrintItems([
                {
                  id: row.id,
                  sparepart_id: row.id,
                  code: row.part_code,
                  name: row.part_name,
                  subLabel: row.id_item || row.category,
                  lokasi: row.rack_location,
                },
              ])
            }
            className="luxury-tactile px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-amber-700 dark:text-amber-300 cursor-pointer"
          >
            <FlaticonIcon name="qrcode" size="sm" />
          </button>
          {canMutate && (
            <button
              type="button"
              onClick={() => handleEditForm(row)}
              className="luxury-tactile px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:text-amber-900 dark:hover:text-amber-200 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
            >
              Edit
            </button>
          )}
        </div>
      ),
    },
  ],
    [selectedIds, canMutate, handleEditForm]
  );

  return (
    <div className="flex flex-col h-full w-full">
      <div className="flex-1 px-4 sm:px-5 py-4 pb-10 space-y-4 w-full">
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            Master Sparepart
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            {selectedPrintableParts.length > 0 && (
              <TactileButton
                variant="emerald"
                onClick={() => setQrPrintItems(selectedPrintableParts)}
                icon="qrcode"
                iconVariant="sr"
                className="px-3.5 py-2 text-xs"
              >
                Cetak QR 35×35 mm ({selectedPrintableParts.length})
              </TactileButton>
            )}
            <TactileButton
              variant="secondary"
              icon="file-excel"
              onClick={handleExportExcel}
              className="px-3 py-2 text-xs"
            >
              Ekspor Excel
            </TactileButton>
            <button
              type="button"
              onClick={handleToggleAllFiltered}
              className="luxury-tactile px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs font-semibold text-amber-700 dark:text-amber-300 cursor-pointer"
            >
              Pilih Semua QR
            </button>
            {canCreate && (
              <TactileButton
                variant="gold"
                onClick={handleNewForm}
                icon="plus"
                iconSize="xs"
                className="px-3.5 py-2 rounded-xl text-xs"
              >
                Sparepart Baru
              </TactileButton>
            )}
          </div>
        </div>

        {/* Bar Filter */}
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
          <div className="relative xl:col-span-2">
            <FlaticonIcon
              name="search"
              size="sm"
              className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode part, SKU Accurate, atau nama"
              className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
            />
          </div>

          <SearchableSelect
            value={filterJenis}
            onChange={(val) => setFilterJenis(val)}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">Semua Jenis</option>
            {JENIS_OPTIONS.map((j) => (
              <option key={j} value={j}>
                {j}
              </option>
            ))}
          </SearchableSelect>

          <SearchableSelect
            value={filterKategori}
            onChange={(val) => setFilterKategori(val)}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">Semua Kategori</option>
            {categories.map((c) => (
              <option key={c.id} value={c.kategori}>
                {c.kategori} ({c.kode_prefix})
              </option>
            ))}
          </SearchableSelect>

          <SearchableSelect
            value={filterAlert}
            onChange={(val) =>
              setFilterAlert(val as 'all' | 'low' | 'unverified')
            }
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">Semua Status ({spareparts.length})</option>
            <option value="low">Stok Menipis (&le; Min)</option>
            <option value="unverified">Belum Verifikasi</option>
          </SearchableSelect>
        </div>

        <VirtualTable
          data={filtered}
          columns={columns}
          getRowKey={(r) => r.id}
          isLoading={isLoading}
          emptyIcon="package"
          emptyTitle="Tidak ada sparepart yang cocok"
          emptyDescription="Tambahkan item baru atau sesuaikan pencarian dan filter kategori."
          onRowClick={canMutate ? handleEditForm : undefined}
        />
      </div>

      {modalOpen && (
        <SparepartFormModal
          key={editingItem?.id || 'new'}
          open={modalOpen}
          initialData={editingItem}
          allSpareparts={spareparts}
          canDelete={canDeletePart}
          isDirty={formDirty}
          onDirtyChange={(dirty) => {
            setFormDirty(dirty);
            setTabDirty(parentTab.id, dirty);
          }}
          onClose={() => {
            setFormDirty(false);
            setTabDirty(parentTab.id, false);
            setModalOpen(false);
          }}
          onSaved={() => {
            setFormDirty(false);
            setTabDirty(parentTab.id, false);
            setModalOpen(false);
          }}
        />
      )}

      <QrLabelPrintModal
        open={Boolean(qrPrintItems && qrPrintItems.length > 0)}
        onClose={() => setQrPrintItems(null)}
        preset="SPAREPART_35MM"
        items={qrPrintItems || []}
      />
    </div>
  );
};

interface ConversionDraftRow {
  localKey: string;
  uom_id: string;
  conversion_factor: string;
}

const SparepartFormModal: React.FC<{
  open: boolean;
  initialData?: Sparepart;
  allSpareparts: Sparepart[];
  canDelete: boolean;
  isDirty: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onClose: () => void;
  onSaved: () => void;
}> = ({ open, initialData, allSpareparts, canDelete, isDirty, onDirtyChange, onClose, onSaved }) => {
  const [activeTabId, setActiveTabId] = useState<'rincian' | 'stok' | 'info'>('rincian');
  const saveMutation = useSaveSparepartWithUoms();
  const rebaseMutation = useRebaseSparepartUom();
  const deleteMutation = useDeleteSparepart();
  const { data: categories = [] } = useSparepartCategories();
  const { data: uoms = [] } = useUomUnits();
  const { data: masterAssets = [] } = useMasterAssetsWithSpecs();
  const { data: masterBuildings = [] } = useMasterBuildings();
  const { data: masterRooms = [] } = useMasterRooms();

  const defaultCategory = initialData?.category || categories[0]?.kategori || 'Sparepart';

  const [category, setCategory] = useState(defaultCategory);
  const localAutoCodes = useMemo(
    () => calcNextSparepartCodes(allSpareparts, categories, category),
    [allSpareparts, categories, category]
  );

  const [serverPreview, setServerPreview] = useState<{
    scope: string;
    id_item?: string;
    part_code?: string;
  } | null>(null);

  useEffect(() => {
    if (initialData?.id) return;
    let active = true;
    void fetchPreviewMasterAutoNumber('sparepart', category).then((res) => {
      if (!active || !res) return;
      setServerPreview({
        scope: category,
        id_item: typeof res.id_item === 'string' ? res.id_item : undefined,
        part_code: typeof res.part_code === 'string' ? res.part_code : undefined,
      });
    });
    return () => {
      active = false;
    };
  }, [initialData?.id, category, allSpareparts.length]);

  const scopedPreview = serverPreview?.scope === category ? serverPreview : null;

  const effectiveIdItem = initialData?.id
    ? initialData.id_item || localAutoCodes.idItem
    : scopedPreview?.id_item || localAutoCodes.idItem;

  const effectivePartCode = initialData?.id
    ? initialData.part_code
    : scopedPreview?.part_code || localAutoCodes.partCode;

  const [skuAccurate, setSkuAccurate] = useState(
    normalizeUppercaseCode(initialData?.kode_sku_accurate || '')
  );
  const [partName, setPartName] = useState(initialData?.part_name || '');
  const [jenis, setJenis] = useState<Sparepart['jenis']>(initialData?.jenis || 'Sparepart');
  const [selectedBaseUomId, setSelectedBaseUomId] = useState<string>(initialData?.base_uom_id || '');
  const [conversions, setConversions] = useState<ConversionDraftRow[]>(() =>
    (initialData?.uom_conversions || [])
      .slice(0, MAX_EXTRA_UOM_CONVERSIONS)
      .map((c, idx) => ({
        localKey: c.id || `init-${idx}-${c.uom_id}`,
        uom_id: c.uom_id,
        conversion_factor: String(c.conversion_factor),
      }))
  );
  const [merkSpek, setMerkSpek] = useState(initialData?.merk_spek || '');
  const [currentStock, setCurrentStock] = useState(String(initialData?.current_stock ?? 0));
  const [minStock, setMinStock] = useState(String(initialData?.min_stock ?? 2));
  const [maxStock, setMaxStock] = useState(String(initialData?.stok_maksimal ?? 10));
  const [unitPrice, setUnitPrice] = useState(String(initialData?.unit_price ?? 0));
  const [rackLocation, setRackLocation] = useState(initialData?.rack_location || 'Rak A-01');
  const [areaMesin, setAreaMesin] = useState(initialData?.area_mesin || '');
  const [lacakStok, setLacakStok] = useState(initialData?.lacak_stok ?? true);

  const assetOptions = useMemo(
    () =>
      masterAssets.map((a) => ({
        id: a.id,
        code: a.asset_code,
        name: a.asset_name,
        gedung: a.gedung_area || a.lokasi,
      })),
    [masterAssets]
  );

  const buildingOptions = useMemo(() => {
    const selectedIds = new Set(initialData?.compatible_building_ids || []);
    return masterBuildings
      .filter((b) => b.is_active !== false || selectedIds.has(b.id))
      .map((b) => ({
        id: b.id,
        code: `${getBuildingShortCode(b)} · ${b.building_code}`,
        name: b.building_name,
      }));
  }, [masterBuildings, initialData?.compatible_building_ids]);

  const roomOptions = useMemo(() => {
    const selectedIds = new Set(initialData?.compatible_room_ids || []);
    const bldgMap = new Map(masterBuildings.map((b) => [b.id, b]));
    return masterRooms
      .filter((r) => r.is_active !== false || selectedIds.has(r.id))
      .map((r) => {
        const bObj = r.parent_building_id ? bldgMap.get(r.parent_building_id) : null;
        return {
          id: r.id,
          code: r.room_code,
          name: r.room_name,
          locationType: r.location_type || ('Ruangan' as const),
          buildingName:
            bObj?.building_name ||
            r.master_buildings?.building_name ||
            r.master_areas?.gedung ||
            '-',
        };
      });
  }, [masterRooms, masterBuildings, initialData?.compatible_room_ids]);

  const [compatOverride, setCompatOverride] = useState<AreaMesinSelectionValue | null>(null);

  const effectiveCompatSelection = useMemo(
    () =>
      compatOverride ??
      hydrateAreaMesinSelection(
        initialData?.area_mesin,
        initialData?.compatible_asset_ids,
        initialData?.compatible_building_ids,
        initialData?.compatible_room_ids,
        assetOptions,
        buildingOptions,
        roomOptions
      ),
    [
      compatOverride,
      initialData?.area_mesin,
      initialData?.compatible_asset_ids,
      initialData?.compatible_building_ids,
      initialData?.compatible_room_ids,
      assetOptions,
      buildingOptions,
      roomOptions,
    ]
  );

  const duplicateSkuMatch = useMemo(() => {
    const cleanSku = normalizeUppercaseCode(skuAccurate);
    if (!cleanSku) return null;
    const origSku = normalizeUppercaseCode(initialData?.kode_sku_accurate || '');
    // Abaikan jika sedang mengedit row histori lama tanpa mengubah SKU-nya
    if (initialData?.id && cleanSku === origSku) return null;
    return (
      allSpareparts.find(
        (sp) =>
          sp.id !== initialData?.id &&
          normalizeUppercaseCode(sp.kode_sku_accurate) === cleanSku
      ) || null
    );
  }, [skuAccurate, initialData?.id, initialData?.kode_sku_accurate, allSpareparts]);
  const [status, setStatus] = useState<'Aktif' | 'Nonaktif'>(initialData?.status || 'Aktif');
  const [verifikasi, setVerifikasi] = useState<'Belum' | 'Terverifikasi'>(
    initialData?.verifikasi || 'Belum'
  );
  const [catatan, setCatatan] = useState(initialData?.catatan || '');

  const sparepartDraftData = useMemo(
    () => ({
      skuAccurate,
      partName,
      jenis,
      selectedBaseUomId,
      conversions,
      merkSpek,
      currentStock,
      minStock,
      maxStock,
      unitPrice,
      rackLocation,
      areaMesin,
      lacakStok,
      status,
      verifikasi,
      catatan,
    }),
    [
      skuAccurate,
      partName,
      jenis,
      selectedBaseUomId,
      conversions,
      merkSpek,
      currentStock,
      minStock,
      maxStock,
      unitPrice,
      rackLocation,
      areaMesin,
      lacakStok,
      status,
      verifikasi,
      catatan,
    ]
  );

  const sparepartDraft = useLocalDraftSync({
    formKey: 'master_sparepart',
    contextId: initialData?.id || 'new',
    data: sparepartDraftData,
    enabled: open,
    isDirty: (d) =>
      Boolean(
        d.partName.trim() ||
          d.skuAccurate.trim() ||
          d.merkSpek.trim() ||
          d.catatan.trim() ||
          d.conversions.length > 0
      ),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.skuAccurate === 'string') setSkuAccurate(d.skuAccurate);
      if (typeof d.partName === 'string') setPartName(d.partName);
      if (d.jenis) setJenis(d.jenis);
      if (typeof d.selectedBaseUomId === 'string') setSelectedBaseUomId(d.selectedBaseUomId);
      if (Array.isArray(d.conversions)) setConversions(d.conversions);
      if (typeof d.merkSpek === 'string') setMerkSpek(d.merkSpek);
      if (typeof d.currentStock === 'string') setCurrentStock(d.currentStock);
      if (typeof d.minStock === 'string') setMinStock(d.minStock);
      if (typeof d.maxStock === 'string') setMaxStock(d.maxStock);
      if (typeof d.unitPrice === 'string') setUnitPrice(d.unitPrice);
      if (typeof d.rackLocation === 'string') setRackLocation(d.rackLocation);
      if (typeof d.areaMesin === 'string') setAreaMesin(d.areaMesin);
      if (typeof d.lacakStok === 'boolean') setLacakStok(d.lacakStok);
      if (d.status === 'Aktif' || d.status === 'Nonaktif') setStatus(d.status);
      if (d.verifikasi === 'Belum' || d.verifikasi === 'Terverifikasi') setVerifikasi(d.verifikasi);
      if (typeof d.catatan === 'string') setCatatan(d.catatan);
      onDirtyChange(true);
    },
  });

  // Panel Re-base ke Satuan Lebih Kecil (khusus SKU yang sudah tersimpan)
  const [showRebasePanel, setShowRebasePanel] = useState(false);
  const [rebaseTargetUomId, setRebaseTargetUomId] = useState('');
  const [rebaseMultiplier, setRebaseMultiplier] = useState('1000');
  const [formNotice, setFormNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const defaultBaseUomId = useMemo(() => {
    if (initialData?.base_uom_id) return initialData.base_uom_id;
    const targetCode = (initialData?.unit || 'pcs').trim().toLowerCase();
    const matched = uoms.find((u) => u.kode_satuan.trim().toLowerCase() === targetCode);
    return matched?.id || uoms[0]?.id || '';
  }, [initialData?.base_uom_id, initialData?.unit, uoms]);

  const effectiveBaseUomId = selectedBaseUomId || defaultBaseUomId;

  const baseUomObj = useMemo(
    () => uoms.find((u) => u.id === effectiveBaseUomId) || null,
    [uoms, effectiveBaseUomId]
  );
  const baseUomCode = baseUomObj?.kode_satuan || initialData?.unit || 'pcs';

  const totalUnitsCount = 1 + conversions.length;
  const canAddUnit = totalUnitsCount < MAX_SPAREPART_UOMS;
  const isBaseUomLockedByStock = Boolean(
    initialData?.id &&
      (Number(initialData.current_stock || 0) > 0 || Number(initialData.stok_reservasi || 0) > 0)
  );

  const usedUomIds = useMemo(() => {
    const s = new Set<string>();
    if (effectiveBaseUomId) s.add(effectiveBaseUomId);
    conversions.forEach((c) => {
      if (c.uom_id) s.add(c.uom_id);
    });
    return s;
  }, [effectiveBaseUomId, conversions]);

  const subUnitWarningRow = useMemo(() => {
    return conversions.find((c) => {
      const f = Number(c.conversion_factor);
      return c.uom_id && Number.isFinite(f) && f > 0 && f < 1;
    });
  }, [conversions]);

  const markDirty = () => onDirtyChange(true);

  const handleBaseUomChange = (nextUomId: string) => {
    setSelectedBaseUomId(nextUomId);
    // Hapus otomatis jika satuan baru bentrok dengan baris konversi
    setConversions((prev) =>
      prev.map((row) => (row.uom_id === nextUomId ? { ...row, uom_id: '' } : row))
    );
    markDirty();
  };

  const handleAddConversionRow = () => {
    if (!canAddUnit) return;
    const firstAvailable = uoms.find((u) => !usedUomIds.has(u.id));
    setConversions((prev) => [
      ...prev,
      {
        localKey: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        uom_id: firstAvailable?.id || '',
        conversion_factor: '',
      },
    ]);
    markDirty();
  };

  const handleUpdateConversionRow = (
    localKey: string,
    patch: Partial<Pick<ConversionDraftRow, 'uom_id' | 'conversion_factor'>>
  ) => {
    setConversions((prev) =>
      prev.map((row) => (row.localKey === localKey ? { ...row, ...patch } : row))
    );
    markDirty();
  };

  const handleRemoveConversionRow = (localKey: string) => {
    setConversions((prev) => prev.filter((row) => row.localKey !== localKey));
    markDirty();
  };

  const handleOpenRebaseFromWarning = () => {
    if (!subUnitWarningRow) return;
    const rawFactor = Number(subUnitWarningRow.conversion_factor);
    const suggestedMult =
      Number.isFinite(rawFactor) && rawFactor > 0 ? Math.round((1 / rawFactor) * 10000) / 10000 : 1000;
    setRebaseTargetUomId(subUnitWarningRow.uom_id);
    setRebaseMultiplier(String(suggestedMult));
    setShowRebasePanel(true);
  };

  const handleExecuteRebase = async () => {
    if (!initialData?.id) return;
    setFormNotice(null);
    const mult = Number(rebaseMultiplier);
    if (!rebaseTargetUomId) {
      setFormNotice({ type: 'err', text: 'Pilih Satuan Dasar baru yang lebih kecil terlebih dahulu.' });
      return;
    }
    if (rebaseTargetUomId === effectiveBaseUomId) {
      setFormNotice({ type: 'err', text: 'Satuan Dasar baru harus berbeda dari Satuan Dasar saat ini.' });
      return;
    }
    if (!Number.isFinite(mult) || mult <= 1) {
      setFormNotice({
        type: 'err',
        text: 'Faktor pengali re-base harus angka lebih besar dari 1 (contoh: 1000 untuk 1 KG = 1000 GR).',
      });
      return;
    }
    if ((initialData.uom_conversions?.length || 0) >= MAX_EXTRA_UOM_CONVERSIONS) {
      setFormNotice({
        type: 'err',
        text: 'SKU sudah memiliki 3 satuan. Hapus 1 satuan konversi terlebih dahulu dan simpan sebelum melakukan re-base.',
      });
      return;
    }

    const targetUom = uoms.find((u) => u.id === rebaseTargetUomId);
    const confirmed = window.confirm(
      `Konfirmasi Re-base Satuan Dasar:\n` +
        `1 ${baseUomCode} = ${formatNumberId(mult, 4)} ${targetUom?.kode_satuan || 'satuan baru'}.\n\n` +
        `Seluruh saldo stok saat ini, min/max stok, reservasi, harga dasar, dan histori qty dasar akan disesuaikan secara otomatis di database. Lanjutkan?`
    );
    if (!confirmed) return;

    try {
      const res = await rebaseMutation.mutateAsync({
        sparepart_id: initialData.id,
        new_base_uom_id: rebaseTargetUomId,
        multiplier: mult,
      });

      const oldBaseId = effectiveBaseUomId;
      const nextStock = Math.round(Number(currentStock || 0) * mult * 10000) / 10000;
      const nextMin = Math.round(Number(minStock || 0) * mult * 10000) / 10000;
      const nextMax = Math.round(Number(maxStock || 0) * mult * 10000) / 10000;
      const nextPrice = Math.round((Number(unitPrice || 0) / mult) * 10000) / 10000;

      setSelectedBaseUomId(rebaseTargetUomId);
      setCurrentStock(String(nextStock));
      setMinStock(String(nextMin));
      setMaxStock(String(nextMax));
      setUnitPrice(String(nextPrice));
      setConversions((prev) => {
        const shifted = prev
          .filter((c) => c.uom_id && c.uom_id !== rebaseTargetUomId && c.uom_id !== oldBaseId)
          .map((c) => ({
            ...c,
            conversion_factor: String(
              Math.round(Number(c.conversion_factor || 1) * mult * 10000) / 10000
            ),
          }));
        return [
          {
            localKey: `rebased-${Date.now()}`,
            uom_id: oldBaseId,
            conversion_factor: String(mult),
          },
          ...shifted,
        ].slice(0, MAX_EXTRA_UOM_CONVERSIONS);
      });

      setShowRebasePanel(false);
      onDirtyChange(false);
      setFormNotice({
        type: 'ok',
        text: `Re-base selesai: Satuan Dasar kini ${res.new_base_unit} (1 ${res.old_base_unit} = ${formatNumberId(res.multiplier, 4)} ${res.new_base_unit}). Stok baru: ${formatNumberId(res.new_stock, 2)} ${res.new_base_unit}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menjalankan re-base satuan.';
      setFormNotice({ type: 'err', text: msg });
    }
  };

  const submitSparepart = async () => {
    setFormNotice(null);

    if (!partName.trim()) {
      setActiveTabId('rincian');
      setFormNotice({
        type: 'err',
        text: 'Nama Sparepart wajib diisi.',
      });
      return;
    }

    const parsedStock = Number(currentStock);
    const parsedMinStock = Number(minStock);
    const parsedMaxStock = Number(maxStock);
    const parsedPrice = Number(unitPrice);
    if (
      !Number.isFinite(parsedStock) ||
      parsedStock < 0 ||
      !Number.isFinite(parsedMinStock) ||
      parsedMinStock < 0
    ) {
      setFormNotice({
        type: 'err',
        text: 'Stok saat ini dan minimum stok harus berupa angka >= 0.',
      });
      setActiveTabId('stok');
      return;
    }

    if (!effectiveBaseUomId) {
      setFormNotice({
        type: 'err',
        text: 'Satuan Dasar (satuan terkecil) wajib dipilih dari daftar UOM.',
      });
      setActiveTabId('rincian');
      return;
    }

    if (conversions.length > MAX_EXTRA_UOM_CONVERSIONS) {
      setFormNotice({
        type: 'err',
        text: 'Maksimal 3 satuan per SKU (1 Satuan Dasar + 2 Satuan Konversi).',
      });
      setActiveTabId('rincian');
      return;
    }

    const seen = new Set<string>([effectiveBaseUomId]);
    const validatedConversions: { uom_id: string; conversion_factor: number }[] = [];

    for (let i = 0; i < conversions.length; i++) {
      const row = conversions[i];
      if (!row.uom_id) {
        setFormNotice({
          type: 'err',
          text: `Baris Satuan Konversi #${i + 2} belum memilih satuan.`,
        });
        setActiveTabId('rincian');
        return;
      }
      if (seen.has(row.uom_id)) {
        setFormNotice({
          type: 'err',
          text: 'Terdapat duplikasi satuan dalam 1 SKU. Pilih satuan berbeda untuk setiap baris.',
        });
        setActiveTabId('rincian');
        return;
      }
      const factor = Number(row.conversion_factor);
      if (!Number.isFinite(factor) || factor <= 0) {
        setFormNotice({
          type: 'err',
          text: `Nilai konversi pada Satuan #${i + 2} harus angka lebih besar dari 0.`,
        });
        setActiveTabId('rincian');
        return;
      }
      seen.add(row.uom_id);
      validatedConversions.push({ uom_id: row.uom_id, conversion_factor: factor });
    }

    const normalizedSku = normalizeUppercaseCode(skuAccurate);
    if (duplicateSkuMatch) {
      setFormNotice({
        type: 'err',
        text: `Kode SKU Accurate "${normalizedSku}" sudah dipakai pada Sparepart ${duplicateSkuMatch.part_code} (${duplicateSkuMatch.part_name}).`,
      });
      setActiveTabId('rincian');
      return;
    }

    // Re-check kode terbaru dari database tepat sebelum simpan untuk mencegah bentrok paralel
    let finalIdItem = effectiveIdItem;
    let finalPartCode = effectivePartCode;
    if (!initialData?.id) {
      const fresh = await fetchPreviewMasterAutoNumber('sparepart', category);
      if (fresh) {
        if (typeof fresh.id_item === 'string' && fresh.id_item) finalIdItem = fresh.id_item;
        if (typeof fresh.part_code === 'string' && fresh.part_code) finalPartCode = fresh.part_code;
      }
    }

    const formattedCompatSummary =
      compatOverride !== null
        ? buildAreaMesinSummary(effectiveCompatSelection, assetOptions, buildingOptions, roomOptions)
        : areaMesin.trim() ||
          buildAreaMesinSummary(effectiveCompatSelection, assetOptions, buildingOptions, roomOptions);

    try {
      await saveMutation.mutateAsync({
        sparepart: {
          id: initialData?.id,
          id_item: finalIdItem.trim(),
          part_code: finalPartCode.trim().toUpperCase(),
          kode_sku_accurate: normalizedSku,
          part_name: partName.trim(),
          category: category.trim() || 'Sparepart',
          jenis: jenis || 'Sparepart',
          unit: baseUomCode,
          merk_spek: merkSpek.trim(),
          current_stock: parsedStock,
          min_stock: parsedMinStock,
          stok_maksimal: Number.isFinite(parsedMaxStock) ? parsedMaxStock : 0,
          unit_price: Number.isFinite(parsedPrice) ? parsedPrice : 0,
          rack_location: rackLocation.trim(),
          area_mesin: formattedCompatSummary,
          compatible_asset_ids: effectiveCompatSelection.assetIds.filter((x) => !x.startsWith('fallback-')),
          compatible_building_ids: effectiveCompatSelection.buildingIds.filter((x) => !x.startsWith('fallback-')),
          compatible_room_ids: effectiveCompatSelection.roomIds.filter((x) => !x.startsWith('fallback-')),
          lacak_stok: lacakStok,
          status,
          verifikasi,
          tgl_verifikasi:
            verifikasi === 'Terverifikasi'
              ? initialData?.tgl_verifikasi || new Date().toISOString().slice(0, 10)
              : null,
          catatan: catatan.trim(),
        },
        base_uom_id: effectiveBaseUomId,
        conversions: validatedConversions,
      });
      sparepartDraft.clearDraft();
      onSaved();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan data sparepart.';
      setFormNotice({ type: 'err', text: `Gagal menyimpan sparepart: ${msg}` });
    }
  };

  const rebaseTargetObj = uoms.find((u) => u.id === rebaseTargetUomId);
  const parsedRebaseMult = Number(rebaseMultiplier);
  const isRebasePreviewValid =
    Boolean(rebaseTargetObj && rebaseTargetUomId !== effectiveBaseUomId) &&
    Number.isFinite(parsedRebaseMult) &&
    parsedRebaseMult > 1;

  const noticeBanner = formNotice ? (
    <div
      className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center gap-2 ${
        formNotice.type === 'ok'
          ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
          : 'bg-red-50 dark:bg-red-500/15 border-red-500/30 text-red-700 dark:text-red-300'
      }`}
    >
      <FlaticonIcon
        name={formNotice.type === 'ok' ? 'check-circle' : 'exclamation'}
        size="sm"
      />
      <span>{formNotice.text}</span>
    </div>
  ) : null;

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={
        initialData
          ? `Edit Sparepart · ${initialData.part_code}`
          : 'Tambah Master Sparepart Baru'
      }
      icon="package"
      size="xl"
      isDirty={isDirty}
      activeTabId={activeTabId}
      onTabChange={(id) => setActiveTabId(id as 'rincian' | 'stok' | 'info')}
      badge={
        <div className="flex flex-wrap items-center gap-2">
          <LocalDraftBadge
            hasDraft={sparepartDraft.hasDraft}
            lastSavedAt={sparepartDraft.lastSavedAt}
            onResetDraft={() => {
              sparepartDraft.clearDraft();
              setSkuAccurate(normalizeUppercaseCode(initialData?.kode_sku_accurate || ''));
              setPartName(initialData?.part_name || '');
              setMerkSpek(initialData?.merk_spek || '');
              setCatatan(initialData?.catatan || '');
              onDirtyChange(false);
            }}
            compact
          />
          <StatusBadge
            tone={verifikasi === 'Terverifikasi' ? 'normal' : 'waspada'}
            label={verifikasi}
          />
        </div>
      }
      footerLeft={
        canDelete && initialData?.id && Number(initialData.current_stock || 0) <= 0 ? (
          <TactileButton
            type="button"
            variant="danger"
            disabled={deleteMutation.isPending}
            onClick={async () => {
              if (
                !window.confirm(
                  `Hapus sparepart ${initialData.part_code} (${initialData.part_name})?`
                )
              ) {
                return;
              }
              try {
                await deleteMutation.mutateAsync(initialData.id);
                sparepartDraft.clearDraft();
      onSaved();
              } catch (err: unknown) {
                setFormNotice({
                  type: 'err',
                  text:
                    err instanceof Error
                      ? `Tidak dapat menghapus sparepart: ${err.message}`
                      : 'Gagal menghapus sparepart.',
                });
              }
            }}
            icon="trash"
            iconSize="sm"
            className="px-4 py-2 text-xs"
          >
            {deleteMutation.isPending ? 'Menghapus' : 'Hapus'}
          </TactileButton>
        ) : undefined
      }
      footer={
        <>
          <TactileButton
            type="button"
            variant="secondary"
            onClick={() => {
              if (isDirty && !window.confirm('Ada perubahan yang belum disimpan. Tutup modal ini?')) {
                return;
              }
              onClose();
            }}
            className="px-4 py-2 text-xs"
          >
            Batal
          </TactileButton>
          <TactileButton
            type="button"
            variant="gold"
            disabled={saveMutation.isPending || Boolean(duplicateSkuMatch)}
            onClick={() => void submitSparepart()}
            icon="disk"
            iconVariant="sr"
            iconSize="sm"
            className="px-5 py-2 text-xs"
          >
            {saveMutation.isPending ? 'Menyimpan...' : 'Simpan & Sinkronkan'}
          </TactileButton>
        </>
      }
      tabs={[
        {
          id: 'rincian',
          label: 'Rincian Barang',
          icon: 'package',
          content: (
            <div className="space-y-4">
              {noticeBanner}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <AutoCodeField
                  label="ID Item (Global Index)"
                  value={effectiveIdItem}
                  leadingIcon="database"
                  badgeText={initialData?.id ? 'Terkunci' : 'Auto'}
                />
                <AutoCodeField
                  label="Kode Item (QR Rak)"
                  value={effectivePartCode}
                  leadingIcon="qrcode"
                  badgeText={initialData?.id ? 'Terkunci' : 'Auto'}
                />
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                      Kode SKU (ID Accurate)
                    </label>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">Manual · Opsional</span>
                  </div>
                  <div className="relative flex items-center">
                    <FlaticonIcon
                      name="document"
                      size="xs"
                      className="text-slate-500 dark:text-slate-400 absolute left-3 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={skuAccurate}
                      onChange={(e) => {
                        setSkuAccurate(e.target.value.toUpperCase());
                        markDirty();
                      }}
                      onBlur={() => setSkuAccurate((prev) => normalizeUppercaseCode(prev))}
                      placeholder="Contoh: 14047100-SEE-201"
                      className={`luxury-input w-full pl-8 pr-3 py-2 rounded-xl text-xs font-mono uppercase ${
                        duplicateSkuMatch ? 'border-red-500/60 ring-1 ring-red-500/30' : ''
                      }`}
                    />
                  </div>
                  {duplicateSkuMatch && (
                    <p className="text-[10px] text-red-700 dark:text-red-300 mt-1">
                      SKU sudah dipakai pada {duplicateSkuMatch.part_code} ({duplicateSkuMatch.part_name}).
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1">
                    Nama Sparepart *
                  </label>
                  <input
                    required
                    type="text"
                    value={partName}
                    onChange={(e) => {
                      setPartName(e.target.value);
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1">
                    Merk / Spesifikasi
                  </label>
                  <input
                    type="text"
                    value={merkSpek}
                    onChange={(e) => {
                      setMerkSpek(e.target.value);
                      markDirty();
                    }}
                    placeholder="SKF 6204-2RS / Omron 24VDC"
                    className="luxury-input w-full p-2.5 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1">Kategori</label>
                  <SearchableSelect
                    value={category}
                    onChange={(val) => {
                      setCategory(val);
                      const catObj = categories.find((c) => c.kategori === val);
                      if (catObj) setLacakStok(catObj.lacak_stok);
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-xs"
                  >
                    {categories.length === 0 && <option value="Sparepart Mesin">Sparepart Mesin</option>}
                    {categories.map((c) => (
                      <option key={c.id} value={c.kategori}>
                        {c.kategori} ({c.kode_prefix})
                      </option>
                    ))}
                  </SearchableSelect>
                </div>
                <div>
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1">Jenis</label>
                  <SearchableSelect
                    value={jenis}
                    onChange={(val) => {
                      setJenis(val as Sparepart['jenis']);
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-xs"
                  >
                    {JENIS_OPTIONS.map((j) => (
                      <option key={j} value={j}>
                        {j}
                      </option>
                    ))}
                  </SearchableSelect>
                </div>
              </div>

              {/* Bagian Multi-Satuan & Konversi Bertingkat (Maks. 3 Satuan per SKU ala Accurate) */}
              <div className="rounded-xl border border-amber-400/60 dark:border-[#f59e0b]/40 bg-slate-50 dark:bg-[#182336] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <FlaticonIcon name="scale" size="sm" className="text-amber-700 dark:text-amber-300" />
                      <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        Satuan &amp; Konversi Bertingkat
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 text-[10px] font-medium text-amber-800 dark:text-amber-300 tabular-nums">
                        {totalUnitsCount} / {MAX_SPAREPART_UOMS} Satuan
                      </span>
                    </div>
                    <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5">
                      Saldo stok gudang selalu disimpan dalam Satuan Dasar (satuan terkecil). Maksimal 2 satuan konversi tambahan.
                    </p>
                  </div>

                  {initialData?.id && (initialData.uom_conversions?.length || 0) < MAX_EXTRA_UOM_CONVERSIONS && (
                    <button
                      type="button"
                      onClick={() => setShowRebasePanel((v) => !v)}
                      className="luxury-tactile px-2.5 py-1.5 rounded-lg border border-amber-400/60 dark:border-[#f59e0b]/40 bg-amber-50 dark:bg-[#f59e0b]/15 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 text-[11px] font-medium text-amber-800 dark:text-amber-300 cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <FlaticonIcon name="refresh" size="xs" />
                      {showRebasePanel ? 'Tutup Re-base' : 'Ubah ke Satuan Lebih Kecil (Re-base)'}
                    </button>
                  )}
                </div>

                {/* Baris 1: Satuan Dasar / Terkecil */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center bg-white dark:bg-[#152033] p-3 rounded-xl border border-slate-200 dark:border-slate-700/60">
                  <div className="sm:col-span-4">
                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 block">
                      Satuan 1 · Satuan Dasar *
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">Patokan terkecil stok gudang</span>
                  </div>
                  <div className="sm:col-span-5">
                    <SearchableSelect
                      required
                      disabled={isBaseUomLockedByStock}
                      value={effectiveBaseUomId}
                      onChange={(val) => handleBaseUomChange(val)}
                      title={
                        isBaseUomLockedByStock
                          ? 'Gunakan tombol Re-base untuk mengubah Satuan Dasar pada SKU yang sudah memiliki stok'
                          : undefined
                      }
                      className="luxury-input w-full px-3 py-2 rounded-lg text-xs font-medium disabled:opacity-65 disabled:cursor-not-allowed"
                    >
                      {uoms.length === 0 && <option value="">Belum ada Master Satuan</option>}
                      {uoms.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.kode_satuan} — {u.nama_satuan}
                        </option>
                      ))}
                    </SearchableSelect>
                    {isBaseUomLockedByStock && (
                      <p className="text-[10px] text-[#475569] dark:text-slate-400 mt-1">
                        Terkunci karena stok aktif &gt; 0. Gunakan tombol Re-base untuk menurunkan ke satuan lebih kecil.
                      </p>
                    )}
                  </div>
                  <div className="sm:col-span-3 text-right">
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/25 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 tabular-nums">
                      1 {baseUomCode} = 1 {baseUomCode}
                    </span>
                  </div>
                </div>

                {/* Panel Re-base Otomatis ke Satuan Lebih Kecil */}
                {showRebasePanel && initialData?.id && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-3.5 space-y-3">
                    <div className="flex items-start gap-2">
                      <FlaticonIcon name="info" size="sm" className="text-amber-800 dark:text-amber-300 mt-0.5 shrink-0" />
                      <div className="text-[11px] text-slate-700 dark:text-slate-200 space-y-0.5">
                        <p className="font-semibold text-amber-800 dark:text-amber-300">
                          Re-base Satuan Dasar ke Satuan Lebih Kecil
                        </p>
                        <p className="text-[#475569] dark:text-slate-400">
                          Sistem akan mengalikan stok aktual, min/max, reservasi, dan histori dasar secara atomik, membagi harga satuan dasar, serta menyimpan <strong className="text-[#0f172a] dark:text-[#f8fafc]">{baseUomCode}</strong> sebagai Satuan Konversi.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <div className="sm:col-span-3 px-2.5 py-2 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] text-center">
                        1 {baseUomCode} =
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          type="number"
                          step="any"
                          min="1.0001"
                          value={rebaseMultiplier}
                          onChange={(e) => setRebaseMultiplier(e.target.value)}
                          placeholder="1000"
                          className="luxury-input w-full px-2.5 py-2 rounded-lg text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <SearchableSelect
                          value={rebaseTargetUomId}
                          onChange={(val) => setRebaseTargetUomId(val)}
                          className="luxury-input w-full px-2.5 py-2 rounded-lg text-xs"
                        >
                          <option value="">Pilih Satuan Dasar Baru (lebih kecil)</option>
                          {uoms
                            .filter((u) => u.id !== effectiveBaseUomId)
                            .map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.kode_satuan} — {u.nama_satuan}
                              </option>
                            ))}
                        </SearchableSelect>
                      </div>
                      <div className="sm:col-span-2">
                        <TactileButton
                          type="button"
                          variant="gold"
                          disabled={!isRebasePreviewValid || rebaseMutation.isPending}
                          onClick={handleExecuteRebase}
                          className="w-full px-2.5 py-2 text-[11px] justify-center"
                        >
                          {rebaseMutation.isPending ? 'Proses' : 'Terapkan'}
                        </TactileButton>
                      </div>
                    </div>

                    {isRebasePreviewValid && rebaseTargetObj && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-white dark:bg-[#152033] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700/60 tabular-nums">
                        <div className="text-[#475569] dark:text-slate-400">
                          Saldo Stok:{' '}
                          <span className="text-slate-700 dark:text-slate-200">
                            {formatNumberId(Number(currentStock || 0), 2)} {baseUomCode}
                          </span>{' '}
                          →{' '}
                          <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                            {formatNumberId(Number(currentStock || 0) * parsedRebaseMult, 2)}{' '}
                            {rebaseTargetObj.kode_satuan}
                          </span>
                        </div>
                        <div className="text-[#475569] dark:text-slate-400">
                          Harga Dasar:{' '}
                          <span className="text-slate-700 dark:text-slate-200">
                            Rp {formatNumberId(Number(unitPrice || 0), 0)}/{baseUomCode}
                          </span>{' '}
                          →{' '}
                          <span className="text-amber-800 dark:text-amber-300 font-semibold">
                            Rp {formatNumberId(Number(unitPrice || 0) / parsedRebaseMult, 2)}/
                            {rebaseTargetObj.kode_satuan}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Baris Satuan Konversi Tambahan (Level 2 & 3) */}
                {conversions.length > 0 && (
                  <div className="space-y-2">
                    {conversions.map((row, idx) => {
                      const otherSelectedIds = new Set<string>();
                      if (effectiveBaseUomId) otherSelectedIds.add(effectiveBaseUomId);
                      conversions.forEach((other) => {
                        if (other.localKey !== row.localKey && other.uom_id) {
                          otherSelectedIds.add(other.uom_id);
                        }
                      });

                      return (
                        <div
                          key={row.localKey}
                          className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white dark:bg-[#152033] p-2.5 rounded-xl border border-slate-200 dark:border-slate-700/60"
                        >
                          <div className="sm:col-span-5 flex items-center gap-2">
                            <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400 shrink-0">
                              Satuan {idx + 2} · 1
                            </span>
                            <SearchableSelect
                              required
                              value={row.uom_id}
                              onChange={(val) =>
                                handleUpdateConversionRow(row.localKey, { uom_id: val })
                              }
                              className="luxury-input flex-1 px-2.5 py-1.5 rounded-lg text-xs"
                            >
                              <option value="">Pilih Satuan</option>
                              {uoms
                                .filter((u) => !otherSelectedIds.has(u.id))
                                .map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.kode_satuan} — {u.nama_satuan}
                                  </option>
                                ))}
                            </SearchableSelect>
                          </div>

                          <div className="sm:col-span-6 flex items-center gap-2">
                            <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">=</span>
                            <input
                              required
                              type="number"
                              step="any"
                              min="0.0001"
                              value={row.conversion_factor}
                              onChange={(e) =>
                                handleUpdateConversionRow(row.localKey, {
                                  conversion_factor: e.target.value,
                                })
                              }
                              placeholder="1000"
                              className="luxury-input w-28 sm:w-32 px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums"
                            />
                            <span className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                              {baseUomCode}
                            </span>
                          </div>

                          <div className="sm:col-span-1 flex justify-end">
                            <button
                              type="button"
                              title="Hapus baris satuan"
                              onClick={() => handleRemoveConversionRow(row.localKey)}
                              className="luxury-tactile p-1.5 rounded-lg bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-700/60 hover:border-red-500/40 hover:text-red-600 dark:hover:text-red-300 text-[#475569] dark:text-slate-400 cursor-pointer"
                            >
                              <FlaticonIcon name="trash" size="xs" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Deteksi Cerdas apabila konversi < 1 (satuan baru lebih kecil dari satuan dasar) */}
                {subUnitWarningRow && (
                  <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Nilai konversi &lt; 1 menandakan satuan tambahan lebih kecil dari Satuan Dasar ({baseUomCode}). Disarankan menjadikan satuan terkecil sebagai Satuan Dasar agar stok bebas pembulatan.
                    </span>
                    {initialData?.id && (
                      <button
                        type="button"
                        onClick={handleOpenRebaseFromWarning}
                        className="px-2.5 py-1 rounded-md bg-amber-400/20 border border-amber-400/40 text-amber-800 dark:text-amber-300 font-medium cursor-pointer"
                      >
                        Gunakan Re-base Otomatis
                      </button>
                    )}
                  </div>
                )}

                {/* Tombol + Tambah Satuan (Otomatis disable saat mencapai 3 satuan) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!canAddUnit}
                      onClick={handleAddConversionRow}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition ${
                        canAddUnit
                          ? 'luxury-tactile bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 cursor-pointer'
                          : 'bg-slate-100 dark:bg-[#151922] border-slate-200 dark:border-slate-700/60 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      <FlaticonIcon name="plus" size="xs" />
                      <span>+ Tambah Satuan</span>
                    </button>
                    {!canAddUnit && (
                      <span className="text-[11px] text-[#475569] dark:text-slate-400">(Maks. {MAX_SPAREPART_UOMS} satuan)</span>
                    )}
                  </div>

                  {conversions.length > 0 && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Contoh stok 1 {uoms.find((u) => u.id === conversions[0]?.uom_id)?.kode_satuan || 'Satuan 2'} ={' '}
                      {formatNumberId(Number(conversions[0]?.conversion_factor || 0), 4)} {baseUomCode}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ),
        },
        {
          id: 'stok',
          label: 'Stok & Min/Max',
          icon: 'chart-histogram',
          content: (
            <div className="space-y-4">
              {noticeBanner}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1.5">
                    Stok Saat Ini ({baseUomCode})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={currentStock}
                    onChange={(e) => {
                      setCurrentStock(e.target.value);
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-sm font-semibold tabular-nums"
                  />
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                    Saldo stok aktual tersimpan dalam Satuan Dasar ({baseUomCode}).
                  </p>
                </div>

                <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1.5">
                    Harga Standar (Rp / {baseUomCode})
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={unitPrice}
                    onChange={(e) => {
                      setUnitPrice(e.target.value);
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-sm font-semibold tabular-nums"
                  />
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                    Referensi nilai persediaan gudang per satuan dasar.
                  </p>
                </div>

                <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1.5">
                    Minimum Stok ({baseUomCode})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={minStock}
                    onChange={(e) => {
                      setMinStock(e.target.value);
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-sm tabular-nums"
                  />
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                    Memicu status &ldquo;Stok Menipis&rdquo; bila saldo &le; minimum.
                  </p>
                </div>

                <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1.5">
                    Maksimal Stok ({baseUomCode})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={maxStock}
                    onChange={(e) => {
                      setMaxStock(e.target.value);
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-sm tabular-nums"
                  />
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                    Batas kapasitas simpan rak / buffer maksimum gudang.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-3.5">
                <label className="flex items-center gap-2.5 text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lacakStok}
                    onChange={(e) => {
                      setLacakStok(e.target.checked);
                      markDirty();
                    }}
                    className="rounded accent-amber-600 dark:accent-[#f59e0b]"
                  />
                  <span>Lacak Pergerakan Stok (RO / WO / Activity)</span>
                </label>
              </div>
            </div>
          ),
        },
        {
          id: 'info',
          label: 'Info Lainnya',
          icon: 'layers',
          content: (
            <div className="space-y-4">
              {noticeBanner}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400">
                    Kompatibilitas Area / Mesin (Master Equipment &amp; Gedung/Ruangan)
                  </label>
                  <span className="text-[10px] text-amber-700 dark:text-amber-300">
                    Terhubung ke pilihan part di WO &amp; Activity Log
                  </span>
                </div>
                <AreaMesinMultiSelect
                  assets={assetOptions}
                  buildings={buildingOptions}
                  rooms={roomOptions}
                  value={effectiveCompatSelection}
                  onChange={(next, summary) => {
                    setCompatOverride(next);
                    setAreaMesin(summary);
                    markDirty();
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1">Lokasi / Rak</label>
                  <input
                    type="text"
                    value={rackLocation}
                    onChange={(e) => {
                      setRackLocation(e.target.value);
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1">Status</label>
                  <SearchableSelect
                    value={status}
                    onChange={(val) => {
                      setStatus(val as 'Aktif' | 'Nonaktif');
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-xs"
                  >
                    <option value="Aktif">Aktif</option>
                    <option value="Nonaktif">Nonaktif</option>
                  </SearchableSelect>
                </div>
                <div>
                  <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1">Verifikasi</label>
                  <SearchableSelect
                    value={verifikasi}
                    onChange={(val) => {
                      setVerifikasi(val as 'Belum' | 'Terverifikasi');
                      markDirty();
                    }}
                    className="luxury-input w-full p-2.5 rounded-xl text-xs"
                  >
                    <option value="Belum">Belum</option>
                    <option value="Terverifikasi">Terverifikasi</option>
                  </SearchableSelect>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-[#475569] dark:text-slate-400 block mb-1">Catatan</label>
                <textarea
                  rows={3}
                  value={catatan}
                  onChange={(e) => {
                    setCatatan(e.target.value);
                    markDirty();
                  }}
                  placeholder="Catatan tambahan spesifikasi, alternatif substitusi, dll."
                  className="luxury-input w-full p-2.5 rounded-xl text-xs"
                />
              </div>
            </div>
          ),
        },
      ]}
    />
  );
};
