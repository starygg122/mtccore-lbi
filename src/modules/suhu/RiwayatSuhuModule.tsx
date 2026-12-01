import React, { useState } from 'react';
import { Trash2, Eye, X, FileSpreadsheet, ArrowLeft } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import { useMonitoringLogs, MonitoringLogRow } from '../../hooks/useCmmsQueries';

interface MonitoringItemSummary {
  sort_order?: number;
  code: string;
  name: string;
  unit: string;
  min_val: number | null;
  max_val: number | null;
}

interface MonitoringLogDetail {
  id: string;
  log_id: string;
  item_id: string;
  value: number | null;
  is_off: boolean;
  is_out_of_range: boolean;
  photo_url: string | null;
  monitoring_items?: MonitoringItemSummary | null;
  monitoring_logs?: {
    log_date: string;
    shift: number;
    submitted_by: string;
  } | null;
}

export const RiwayatSuhuModule: React.FC = () => {
  const { currentUser } = useTabStore();
  const queryClient = useQueryClient();
  const [filterDate, setFilterDate] = useState('');
  const { data: logs = [], isLoading: loading } = useMonitoringLogs(filterDate);
  const [selectedLogDetails, setSelectedLogDetails] = useState<{
    log: MonitoringLogRow;
    items: MonitoringLogDetail[];
  } | null>(null);
  const [exporting, setExporting] = useState(false);

  const viewDetails = async (log: MonitoringLogRow) => {
    const { data } = await supabase
      .from('monitoring_log_details')
      .select('id, log_id, item_id, value, is_off, is_out_of_range, photo_url, monitoring_items(sort_order, code, name, unit, min_val, max_val)')
      .eq('log_id', log.id);
    const sorted = ((data || []) as MonitoringLogDetail[]).sort(
      (a, b) => (a.monitoring_items?.sort_order || 0) - (b.monitoring_items?.sort_order || 0)
    );
    setSelectedLogDetails({ log, items: sorted });
  };

  const deleteLog = async (id: string) => {
    if (!window.confirm('Hapus seluruh riwayat shift ini?')) return;
    await supabase.from('monitoring_logs').delete().eq('id', id);
    queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
  };

  const handleExportExcel = async () => {
    if (logs.length === 0) return alert('Tidak ada data riwayat untuk diexport.');
    setExporting(true);
    try {
      const logIds = logs.map((l) => l.id);
      const [{ data: allDetails }, XLSX] = await Promise.all([
        supabase
          .from('monitoring_log_details')
          .select('value, is_off, is_out_of_range, photo_url, monitoring_logs(log_date, shift, submitted_by), monitoring_items(code, name, unit, min_val, max_val)')
          .in('log_id', logIds),
        import('xlsx'),
      ]);

      const rows = ((allDetails || []) as MonitoringLogDetail[]).map((d) => ({
        Tanggal: d.monitoring_logs?.log_date,
        Shift: `Shift ${d.monitoring_logs?.shift}`,
        Operator: d.monitoring_logs?.submitted_by,
        Kode: d.monitoring_items?.code,
        'Titik / Mesin': d.monitoring_items?.name,
        Nilai: d.is_off ? 'MATI / OFF' : d.value,
        Satuan: d.monitoring_items?.unit,
        'Batas Min': d.monitoring_items?.min_val,
        'Batas Max': d.monitoring_items?.max_val,
        Status: d.is_off ? 'OFF' : d.is_out_of_range ? 'OUT OF RANGE' : 'NORMAL',
        'Link Foto': d.photo_url || '-',
      }));

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Riwayat Suhu');
      XLSX.writeFile(wb, `Rekap_Monitoring_Suhu_${filterDate || 'Semua'}.xlsx`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error tidak diketahui';
      alert('Gagal export Excel: ' + msg);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Riwayat Monitoring Suhu &amp; Energi</h2>
          <p className="text-xs text-slate-500">Rekap historis seluruh shift beserta bukti foto kamera</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700"
          />
          {filterDate && (
            <button
              type="button"
              onClick={() => setFilterDate('')}
              className="px-2.5 py-2 rounded-xl bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            {exporting ? 'Menyiapkan...' : 'Export Excel'}
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-500">
              <th className="py-3.5 px-4">Tanggal</th>
              <th className="py-3.5 px-4">Shift</th>
              <th className="py-3.5 px-4">Diinput Oleh</th>
              <th className="py-3.5 px-4">Waktu Simpan</th>
              <th className="py-3.5 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={5} className="p-6 text-center text-slate-400">Memuat riwayat...</td></tr>
            ) : logs.length === 0 ? (
              <tr><td colSpan={5} className="p-6 text-center text-slate-400">Belum ada riwayat input suhu.</td></tr>
            ) : (
              logs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-semibold text-slate-800">{log.log_date}</td>
                  <td className="py-3 px-4">
                    <span className="px-2.5 py-0.5 rounded-full font-semibold bg-blue-50 text-blue-700">
                      Shift {log.shift}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-600">{log.submitted_by}</td>
                  <td className="py-3 px-4 text-slate-500">
                    {new Date(log.submitted_at).toLocaleString('id-ID')}
                  </td>
                  <td className="py-3 px-4 text-right space-x-2">
                    <button
                      type="button"
                      onClick={() => viewDetails(log)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-blue-50 hover:text-blue-700 font-semibold text-slate-700 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Detail &amp; Foto
                    </button>
                    {(currentUser?.role === 'super_admin' || currentUser?.role === 'admin') && (
                      <button
                        type="button"
                        onClick={() => deleteLog(log.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 hover:bg-red-50 font-semibold text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Detail Nilai + Preview Foto */}
      {selectedLogDetails && (
        <div
          onClick={() => setSelectedLogDetails(null)}
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[86vh] flex flex-col shadow-2xl border border-slate-200"
          >
            <div className="p-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  Detail Shift {selectedLogDetails.log.shift} ({selectedLogDetails.log.log_date})
                </h3>
                <p className="text-xs text-slate-500">Oleh: {selectedLogDetails.log.submitted_by}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLogDetails(null)}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto divide-y divide-slate-100 text-xs flex-1">
              {selectedLogDetails.items.map((d) => (
                <div key={d.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-bold text-slate-800">{d.monitoring_items?.name}</p>
                    <p className="text-[11px] text-slate-400">
                      Standar: {d.monitoring_items?.min_val ?? '-'} s/d {d.monitoring_items?.max_val ?? '-'}{' '}
                      {d.monitoring_items?.unit}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    {d.photo_url && (
                      <a
                        href={d.photo_url}
                        target="_blank"
                        rel="noreferrer"
                        className="w-12 h-12 rounded-xl overflow-hidden border border-slate-200 shrink-0 block"
                      >
                        <img
                          src={d.photo_url}
                          alt={d.monitoring_items?.name}
                          className="w-full h-full object-cover"
                        />
                      </a>
                    )}
                    <div className="text-right min-w-[85px]">
                      {d.is_off ? (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold">
                          MATI / OFF
                        </span>
                      ) : (
                        <span
                          className={`font-bold text-sm ${
                            d.is_out_of_range ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {d.value ?? '-'} {d.monitoring_items?.unit}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3.5 border-t border-slate-200 bg-slate-50 rounded-b-2xl flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setSelectedLogDetails(null)}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" /> Kembali ke Riwayat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};