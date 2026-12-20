import React, { useEffect, useMemo, useState } from 'react';
import {
  useSaveSparepartWithUoms,
  useSpareparts,
  type Sparepart,
} from '../../../hooks/useCmmsQueries';
import {
  fetchPreviewMasterAutoNumber,
  useSparepartCategories,
  useUomUnits,
} from '../../../hooks/useMasterDatabaseQueries';
import {
  useLinkNewItemRegisteredSparepart,
  type NewItemPrItemRecord,
} from '../../../hooks/useNewItemPrQueries';
import { calcNextSparepartCodes } from '../../../lib/masterAutoNumber';
import { DraggableModal } from '../../../components/ui/DraggableModal';
import { AutoCodeField } from '../../../components/ui/AutoCodeField';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { TactileButton } from '../../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../../components/ui/SearchableSelect';
import { StatusBadge } from '../../../components/ui/StatusBadge';

interface RegisterToWarehouseModalProps {
  open: boolean;
  requestCode: string;
  item: NewItemPrItemRecord | null;
  onClose: () => void;
  onRegistered: (partCode: string, partName: string) => void;
}

function mapJenisKebutuhanToGudangJenis(jenisKebutuhan: string): NonNullable<Sparepart['jenis']> {
  const lower = (jenisKebutuhan || '').toLowerCase();
  if (lower.includes('consumable')) return 'Consumable';
  if (lower.includes('proyek') || lower.includes('project')) return 'Project';
  if (lower.includes('tool') || lower.includes('alat')) return 'Tool';
  return 'Sparepart';
}

export const RegisterToWarehouseModal: React.FC<RegisterToWarehouseModalProps> = ({
  open,
  requestCode,
  item,
  onClose,
  onRegistered,
}) => {
  if (!open || !item) return null;
  return (
    <RegisterToWarehouseModalInner
      key={`${item.id}-${item.updated_at}`}
      requestCode={requestCode}
      item={item}
      onClose={onClose}
      onRegistered={onRegistered}
    />
  );
};

const RegisterToWarehouseModalInner: React.FC<{
  requestCode: string;
  item: NewItemPrItemRecord;
  onClose: () => void;
  onRegistered: (partCode: string, partName: string) => void;
}> = ({ requestCode, item, onClose, onRegistered }) => {
  const { data: spareparts = [] } = useSpareparts();
  const { data: categories = [] } = useSparepartCategories();
  const { data: uoms = [] } = useUomUnits();
  const saveSparepartMut = useSaveSparepartWithUoms();
  const linkMut = useLinkNewItemRegisteredSparepart();

  const initialCategory = useMemo(() => {
    const target = (item.jenis_kebutuhan || '').trim().toLowerCase();
    const matched = categories.find((c) => c.kategori.trim().toLowerCase() === target);
    return matched?.kategori || categories[0]?.kategori || 'Sparepart';
  }, [categories, item.jenis_kebutuhan]);

  const initialUomId = useMemo(() => {
    const target = (item.satuan || 'pcs').trim().toLowerCase();
    const matched = uoms.find(
      (u) =>
        u.is_active &&
        (u.kode_satuan.trim().toLowerCase() === target ||
          u.nama_satuan.trim().toLowerCase() === target)
    );
    return matched?.id || uoms.find((u) => u.is_active)?.id || uoms[0]?.id || '';
  }, [uoms, item.satuan]);

  const [category, setCategory] = useState(initialCategory);
  const [jenis, setJenis] = useState<NonNullable<Sparepart['jenis']>>(() =>
    mapJenisKebutuhanToGudangJenis(item.jenis_kebutuhan)
  );
  const [partName, setPartName] = useState(item.nama_spek);
  const [merkSpek, setMerkSpek] = useState(item.part_no_merk || item.nama_spek);
  const [baseUomId, setBaseUomId] = useState(initialUomId);
  const [rackLocation, setRackLocation] = useState('Rak Baru');
  const [minStock, setMinStock] = useState('1');
  const [maxStock, setMaxStock] = useState('10');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const localCodes = useMemo(
    () => calcNextSparepartCodes(spareparts, categories, category),
    [spareparts, categories, category]
  );

  const [serverPreview, setServerPreview] = useState<{
    scope: string;
    id_item?: string;
    part_code?: string;
  } | null>(null);

  useEffect(() => {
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
  }, [category, spareparts.length]);

  const scopedPreview = serverPreview?.scope === category ? serverPreview : null;
  const effectiveIdItem = scopedPreview?.id_item || localCodes.idItem;
  const effectivePartCode = scopedPreview?.part_code || localCodes.partCode;
  const selectedUom = uoms.find((u) => u.id === baseUomId) || uoms[0];
  const isSaving = saveSparepartMut.isPending || linkMut.isPending;

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!partName.trim()) {
      setErrorMsg('Nama Barang wajib diisi.');
      return;
    }
    if (!baseUomId) {
      setErrorMsg('Satuan Dasar wajib dipilih dari Master Satuan (UOM).');
      return;
    }

    try {
      const fresh = await fetchPreviewMasterAutoNumber('sparepart', category);
      const finalIdItem =
        fresh && typeof fresh.id_item === 'string' && fresh.id_item ? fresh.id_item : effectiveIdItem;
      const finalPartCode =
        fresh && typeof fresh.part_code === 'string' && fresh.part_code
          ? fresh.part_code
          : effectivePartCode;

      const createdId = await saveSparepartMut.mutateAsync({
        sparepart: {
          id_item: finalIdItem.trim(),
          part_code: finalPartCode.trim().toUpperCase(),
          kode_sku_accurate: '',
          part_name: partName.trim(),
          category: category.trim() || 'Sparepart',
          jenis,
          unit: selectedUom?.kode_satuan || item.satuan || 'Pcs',
          merk_spek: merkSpek.trim(),
          current_stock: 0,
          min_stock: Math.max(0, Number(minStock) || 0),
          stok_maksimal: Math.max(0, Number(maxStock) || 0),
          unit_price: 0,
          rack_location: rackLocation.trim() || 'Rak Baru',
          area_mesin: item.mesin_unit || '',
          compatible_asset_ids: item.asset_id ? [item.asset_id] : [],
          compatible_building_ids: [],
          compatible_room_ids: [],
          lacak_stok: true,
          status: 'Aktif',
          verifikasi: 'Terverifikasi',
          tgl_verifikasi: new Date().toISOString().slice(0, 10),
          catatan: `Didaftarkan dari Form Permintaan Barang Baru ${requestCode}${
            item.admin_pr_status ? ` (PR: ${item.admin_pr_status})` : ''
          }`,
        },
        base_uom_id: baseUomId,
        conversions: [],
      });

      const linked = await linkMut.mutateAsync({
        item_id: item.id,
        sparepart_id: createdId,
      });

      onRegistered(linked.part_code || finalPartCode, linked.part_name || partName.trim());
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mendaftarkan item ke Master Gudang.');
    }
  };

  return (
    <DraggableModal
      open
      onClose={onClose}
      title={`Daftarkan ke Master Gudang — ${requestCode} (#${item.line_no})`}
      icon="package"
      size="lg"
      badge={<StatusBadge tone="gold" label="Auto-Numbering ITM & Kode Barang" />}
      footer={
        <>
          <TactileButton variant="secondary" onClick={onClose} className="px-4 py-2 text-xs">
            Batal
          </TactileButton>
          <TactileButton
            type="submit"
            form="register-to-warehouse-form"
            variant="gold"
            disabled={isSaving}
            icon="plus"
            iconVariant="sr"
            className="px-4 py-2 text-xs font-semibold"
          >
            {isSaving ? 'Mendaftarkan...' : 'Simpan ke Master Gudang'}
          </TactileButton>
        </>
      }
    >
      <form id="register-to-warehouse-form" onSubmit={handleRegister} className="space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <AutoCodeField label="ID Item (Auto)" value={effectiveIdItem} />
          <AutoCodeField label="Kode Barang (Auto)" value={effectivePartCode} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Kategori Master Sparepart
            </label>
            <SearchableSelect
              value={category}
              onChange={(val) => setCategory(val)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.kategori}>
                  {c.kategori} ({c.kode_prefix})
                </option>
              ))}
              {!categories.some((c) => c.kategori === category) && (
                <option value={category}>{category}</option>
              )}
            </SearchableSelect>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Jenis Item Gudang
            </label>
            <SearchableSelect
              value={jenis}
              onChange={(val) => setJenis(val as NonNullable<Sparepart['jenis']>)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              {(['Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project'] as const).map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </SearchableSelect>
          </div>
        </div>

        <div>
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
            Nama Barang (Master Sparepart) <span className="text-red-600 dark:text-red-400">*</span>
          </label>
          <input
            type="text"
            value={partName}
            onChange={(e) => setPartName(e.target.value)}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>

        <div>
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
            Spesifikasi / Merek &amp; Part No.
          </label>
          <input
            type="text"
            value={merkSpek}
            onChange={(e) => setMerkSpek(e.target.value)}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Satuan Dasar (dari form: {item.satuan})
            </label>
            <SearchableSelect
              value={baseUomId}
              onChange={(val) => setBaseUomId(val)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              {uoms
                .filter((u) => u.is_active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.kode_satuan} — {u.nama_satuan}
                  </option>
                ))}
            </SearchableSelect>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Lokasi Rak
            </label>
            <input
              type="text"
              value={rackLocation}
              onChange={(e) => setRackLocation(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Min Stok</label>
              <input
                type="number"
                min="0"
                value={minStock}
                onChange={(e) => setMinStock(e.target.value)}
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs font-mono text-center"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Max Stok</label>
              <input
                type="number"
                min="0"
                value={maxStock}
                onChange={(e) => setMaxStock(e.target.value)}
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs font-mono text-center"
              />
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl mieruka-pill-kritis text-xs font-medium flex items-center gap-2">
            <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
            <span>{errorMsg}</span>
          </div>
        )}
      </form>
    </DraggableModal>
  );
};
