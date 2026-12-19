import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { useSpareparts } from '../../hooks/useCmmsQueries';
import {
  useMasterAssetsWithSpecs,
  useMasterTechnicians,
  useToolsMaster,
  useVendors,
} from '../../hooks/useMasterDatabaseQueries';
import { WorkspaceTab } from '../../stores/useTabStore';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';

interface Props {
  parentTab: WorkspaceTab;
}

interface ParsedSheetEntry {
  id: string;
  fileName: string;
  sheetName: string;
  headers: string[];
  rows: Record<string, string>[];
  included: boolean;
}

export const GabungExcelModule: React.FC<Props> = ({ parentTab: _parentTab }) => {
  const { data: assets = [] } = useMasterAssetsWithSpecs();
  const { data: spareparts = [] } = useSpareparts();
  const { data: vendors = [] } = useVendors();
  const { data: technicians = [] } = useMasterTechnicians();
  const { data: tools = [] } = useToolsMaster();

  const [sheets, setSheets] = useState<ParsedSheetEntry[]>([]);
  const [parsing, setParsing] = useState(false);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setParsing(true);
    try {
      const nextEntries: ParsedSheetEntry[] = [];
      for (const file of Array.from(fileList)) {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        wb.SheetNames.forEach((sheetName) => {
          const ws = wb.Sheets[sheetName];
          const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {
            defval: '',
            raw: false,
          });
          if (jsonRows.length === 0) return;
          const headers = Array.from(
            jsonRows.reduce((set, r) => {
              Object.keys(r).forEach((k) => set.add(k));
              return set;
            }, new Set<string>())
          );
          const cleanRows = jsonRows.map((r) => {
            const obj: Record<string, string> = {};
            headers.forEach((h) => {
              obj[h] = String(r[h] ?? '');
            });
            return obj;
          });
          nextEntries.push({
            id: `${file.name}::${sheetName}::${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            fileName: file.name,
            sheetName,
            headers,
            rows: cleanRows,
            included: true,
          });
        });
      }
      setSheets((prev) => [...prev, ...nextEntries]);
    } catch (err: unknown) {
      alert('Gagal membaca file Excel: ' + (err instanceof Error ? err.message : 'Error'));
    } finally {
      setParsing(false);
      e.target.value = '';
    }
  };

  const mergedData = useMemo(() => {
    const activeSheets = sheets.filter((s) => s.included);
    const headerSet = new Set<string>(['__Sumber_File', '__Sumber_Sheet']);
    activeSheets.forEach((s) => s.headers.forEach((h) => headerSet.add(h)));
    const headers = Array.from(headerSet);

    const rows: Array<{ __idx: number; values: Record<string, string> }> = [];
    let idx = 0;
    activeSheets.forEach((s) => {
      s.rows.forEach((r) => {
        const values: Record<string, string> = {
          __Sumber_File: s.fileName,
          __Sumber_Sheet: s.sheetName,
        };
        s.headers.forEach((h) => {
          values[h] = r[h] ?? '';
        });
        rows.push({ __idx: idx++, values });
      });
    });

    return { headers, rows };
  }, [sheets]);

  const previewColumns: VirtualColumn<{ __idx: number; values: Record<string, string> }>[] =
    useMemo(() => {
      return mergedData.headers.slice(0, 8).map((h) => ({
        key: h,
        header: h,
        sortValue: (r) => r.values[h] || '',
        filterValue: (r) => r.values[h] || '',
        render: (r) => <span className="text-xs text-slate-700 dark:text-slate-200">{r.values[h] || '-'}</span>,
      }));
    }, [mergedData.headers]);

  const handleExportMerged = () => {
    if (mergedData.rows.length === 0) return;
    const cleanRows = mergedData.rows.map((r) => r.values);
    const ws = XLSX.utils.json_to_sheet(cleanRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Gabungan_Excel');
    XLSX.writeFile(wb, `MTCCore_Gabung_Excel_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportMasterSnapshot = (
    kind: 'assets' | 'spareparts' | 'vendors' | 'technicians' | 'tools'
  ) => {
    let rows: Record<string, unknown>[] = [];
    let sheetName = 'Master';
    if (kind === 'assets') {
      sheetName = 'Master_Mesin';
      rows = assets.map((a) => ({
        ID_Mesin: a.asset_code,
        Nama_Mesin: a.asset_name,
        Divisi: a.divisi,
        Gedung_Area: a.gedung_area,
        Lokasi: a.lokasi,
        Area_Proses: a.area_proses,
        Status: a.status,
        Ikut_PM: a.ikut_pm ? 'Ya' : 'Tidak',
        No_Urut_PM: a.no_urut_pm ?? '',
        Merk: a.asset_specs?.merk ?? '',
        Model: a.asset_specs?.model ?? '',
        Kapasitas: a.asset_specs?.kapasitas ?? '',
      }));
    } else if (kind === 'spareparts') {
      sheetName = 'Master_Sparepart';
      rows = spareparts.map((p) => ({
        ID_Item: p.id_item ?? '',
        Kode_Barang: p.part_code,
        SKU_Accurate: p.kode_sku_accurate ?? '',
        Nama_Sparepart: p.part_name,
        Kategori: p.category,
        Jenis: p.jenis ?? 'Sparepart',
        Satuan: p.unit,
        Rak: p.rack_location,
        Stok_Fisik: p.current_stock,
        Min_Stok: p.min_stock,
        Harga_Standar: p.unit_price,
      }));
    } else if (kind === 'vendors') {
      sheetName = 'Master_Vendor';
      rows = vendors.map((v) => ({
        ID_Vendor: v.vendor_code,
        Nama_Vendor: v.nama_vendor,
        Kontak: v.kontak,
        Telepon: v.telepon,
        Email: v.email,
        Alamat: v.alamat,
        Status: v.status,
      }));
    } else if (kind === 'technicians') {
      sheetName = 'Master_Teknisi';
      rows = technicians.map((t) => ({
        Nama: t.nama,
        Inisial: t.inisial,
        Jabatan: t.jabatan,
        NIK: t.nik,
        No_HP: t.no_hp,
        Divisi: t.divisi,
        Shift_Default: t.shift_default ?? '',
        Status: t.is_active ? 'Aktif' : 'Nonaktif',
      }));
    } else {
      sheetName = 'Master_Alat';
      rows = tools.map((t) => ({
        Kode_Alat: t.kode_alat,
        Nama_Alat: t.nama_alat,
        Kategori: t.kategori,
        Lokasi_Simpan: t.lokasi_simpan,
        Jumlah_Total: t.jumlah_total,
        Jumlah_Tersedia: t.jumlah_tersedia,
        Kondisi: t.kondisi,
      }));
    }

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, `MTCCore_${sheetName}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            Utilitas spreadsheet · Client-side XLSX
          </span>
          <h2 className="text-lg sm:text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Gabung Excel &amp; Ekspor Master Data
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Gabungkan beberapa file atau sheet `.xlsx`/`.csv` menjadi satu workbook rapi, atau ekspor master aktif.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="luxury-tactile px-4 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs font-bold text-amber-800 dark:text-amber-300 cursor-pointer inline-flex items-center gap-1.5">
            <FlaticonIcon name="upload" size="sm" />
            <span>{parsing ? 'Membaca File...' : 'Pilih File Excel (.xlsx)'}</span>
            <input
              type="file"
              multiple
              accept=".xlsx,.xls,.csv"
              onChange={handleFilesSelected}
              className="hidden"
            />
          </label>
          <TactileButton
            variant="gold"
            disabled={mergedData.rows.length === 0}
            onClick={handleExportMerged}
            icon="file-excel"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Ekspor Gabungan ({mergedData.rows.length})
          </TactileButton>
        </div>
      </div>

      {/* Ekspor Snapshot Master Data */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
        <p className="text-xs font-bold text-amber-700 dark:text-amber-300">Ekspor Master Data Aktif ke Excel (.xlsx)</p>
        <div className="flex flex-wrap gap-2">
          <TactileButton
            variant="secondary"
            icon="download"
            onClick={() => handleExportMasterSnapshot('assets')}
            className="px-3 py-1.5 text-xs"
          >
            Master Mesin ({assets.length})
          </TactileButton>
          <TactileButton
            variant="secondary"
            icon="download"
            onClick={() => handleExportMasterSnapshot('spareparts')}
            className="px-3 py-1.5 text-xs"
          >
            Master Sparepart ({spareparts.length})
          </TactileButton>
          <TactileButton
            variant="secondary"
            icon="download"
            onClick={() => handleExportMasterSnapshot('vendors')}
            className="px-3 py-1.5 text-xs"
          >
            Master Vendor ({vendors.length})
          </TactileButton>
          <TactileButton
            variant="secondary"
            icon="download"
            onClick={() => handleExportMasterSnapshot('technicians')}
            className="px-3 py-1.5 text-xs"
          >
            Master Teknisi ({technicians.length})
          </TactileButton>
          <TactileButton
            variant="secondary"
            icon="download"
            onClick={() => handleExportMasterSnapshot('tools')}
            className="px-3 py-1.5 text-xs"
          >
            Master Alat ({tools.length})
          </TactileButton>
        </div>
      </div>

      {/* Daftar Sheet Terpilih */}
      {sheets.length > 0 && (
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc]">
              Sheet Terbaca ({sheets.length} sheet • Total {mergedData.rows.length} baris)
            </p>
            <button
              type="button"
              onClick={() => setSheets([])}
              className="text-xs text-red-700 dark:text-red-300 hover:underline cursor-pointer font-semibold"
            >
              Bersihkan Semua
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {sheets.map((s) => (
              <label
                key={s.id}
                className={`p-3 rounded-xl border flex items-center justify-between gap-2 cursor-pointer ${
                  s.included
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 opacity-60'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={s.included}
                    onChange={(e) =>
                      setSheets((prev) =>
                        prev.map((item) =>
                          item.id === s.id ? { ...item, included: e.target.checked } : item
                        )
                      )
                    }
                    className="rounded accent-amber-600 dark:accent-[#f59e0b]"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc] truncate">{s.sheetName}</p>
                    <p className="text-[10px] text-[#475569] dark:text-slate-400 truncate">{s.fileName}</p>
                  </div>
                </div>
                <StatusBadge tone="gold" icon={false} label={`${s.rows.length} brs`} />
              </label>
            ))}
          </div>
        </div>
      )}

      <VirtualTable
        data={mergedData.rows}
        columns={
          previewColumns.length > 0
            ? previewColumns
            : [{ key: 'empty', header: 'Pratinjau Data Gabungan', render: () => null }]
        }
        getRowKey={(r) => r.__idx}
        emptyIcon="file-excel"
        emptyTitle="Belum ada file Excel yang dimuat"
        emptyDescription="Unggah satu atau beberapa file .xlsx/.csv untuk melihat pratinjau dan menggabungkannya."
      />
    </div>
  );
};
