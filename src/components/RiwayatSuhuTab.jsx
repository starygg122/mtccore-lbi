import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { useBackHandler } from '../hooks/useBackState';
import * as XLSX from 'xlsx';
import { Trash2, Eye, X, FileSpreadsheet, ArrowLeft } from 'lucide-react';

export default function RiwayatSuhuTab({ user }) {
  const [logs, setLogs] = useState([]);
  const [filterDate, setFilterDate] = useState('');
  const [selectedLogDetails, setSelectedLogDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Ikat modal Detail & Foto ke tombol Back browser/HP
  useBackHandler(Boolean(selectedLogDetails), () => setSelectedLogDetails(null), 'riwayat-detail');

  useEffect(() => {
    fetchLogs();
  }, [filterDate]);

  const fetchLogs = async () => {
    setLoading(true);
    let query = supabase
      .from('monitoring_logs')
      .select('*')
      .order('log_date', { ascending: false })
      .order('shift', { ascending: true });

    if (filterDate) {
      query = query.eq('log_date', filterDate);
    }

    const { data } = await query;
    setLogs(data || []);
    setLoading(false);
  };

  const viewDetails = async (log) => {
    const { data } = await supabase
      .from('monitoring_log_details')
      .select('*, monitoring_items(sort_order, code, name, unit, min_val, max_val)')
      .eq('log_id', log.id);
    const sorted = (data || []).sort(
      (a, b) => (a.monitoring_items?.sort_order || 0) - (b.monitoring_items?.sort_order || 0)
    );
    setSelectedLogDetails({ log, items: sorted });
  };

  const deleteLog = async (id) => {
    if (!confirm('Hapus seluruh riwayat shift ini?')) return;
    await supabase.from('monitoring_logs').delete().eq('id', id);
    fetchLogs();
  };

  const handleExportExcel = async () => {
    if (logs.length === 0) return alert('Tidak ada data riwayat untuk diexport.');
    setExporting(true);
    try {
      const logIds = logs.map((l) => l.id);
      const { data: allDetails } = await supabase
        .from('monitoring_log_details')
        .select('*, monitoring_logs(log_date, shift, submitted_by), monitoring_items(code, name, unit, min_val, max_val)')
        .in('log_id', logIds);

      const rows = (allDetails || []).map((d) => ({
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
    } catch (err) {
      alert('Gagal export Excel: ' + err.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Riwayat Monitoring Suhu & Energi</h2>
          <p className="text-xs text-slate-500">Rekap data historis seluruh shift beserta bukti foto lapangan</p>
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
              onClick={() => setFilterDate('')}
              className="px-2.5 py-2 rounded-xl bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Reset
            </button>
          )}
          <button
            onClick={handleExportExcel}
            disabled={exporting}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-semibold shadow-xs transition cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            {exporting ? 'Menyiapkan...' : 'Export Excel'}
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <th className="py-3.5 px-4">Tanggal</th>
              <th className="py-3.5 px-4">Shift</th>
              <th className="py-3.5 px-4">Diinput Oleh</th>
              <th className="py-3.5 px-4">Waktu Simpan</th>
              <th className="py-3.5 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan="5" className="p-6 text-center text-slate-400">Memuat riwayat...</td></tr>
            ) : logs.length === 0 ? (
              <tr><td colSpan="5" className="p-6 text-center text-slate-400">Belum ada riwayat input suhu.</td></tr>
            ) : (
              logs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/80 transition">
                  <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">{log.log_date}</td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700">
                      Shift {log.shift}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-600">{log.submitted_by}</td>
                  <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                    {new Date(log.submitted_at).toLocaleString('id-ID')}
                  </td>
                  <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                    <button
                      onClick={() => viewDetails(log)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 active:scale-95 text-xs font-semibold text-slate-700 transition cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Detail & Foto
                    </button>
                    {(user.role === 'super_admin' || user.role === 'admin') && (
                      <button
                        onClick={() => deleteLog(log.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 hover:bg-red-50 active:scale-95 text-xs font-semibold text-red-600 transition cursor-pointer"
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

      {/* Modal Detail Nilai + Preview Foto (Bisa ditutup via Back HP/Browser, klik luar, X, atau tombol Kembali) */}
      {selectedLogDetails && (
        <div
          onClick={() => setSelectedLogDetails(null)}
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200"
          >
            <div className="p-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                  Detail Shift {selectedLogDetails.log.shift} ({selectedLogDetails.log.log_date})
                </h3>
                <p className="text-xs text-slate-500">Oleh: {selectedLogDetails.log.submitted_by}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLogDetails(null)}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto divide-y divide-slate-100 text-sm flex-1">
              {selectedLogDetails.items.map((d) => (
                <div key={d.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-semibold text-slate-800">{d.monitoring_items?.name}</p>
                    <p className="text-xs text-slate-400">
                      Standar: {d.monitoring_items?.min_val} s/d {d.monitoring_items?.max_val} {d.monitoring_items?.unit}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    {d.photo_url && (
                      <a
                        href={d.photo_url}
                        target="_blank"
                        rel="noreferrer"
                        className="group relative w-12 h-12 rounded-xl overflow-hidden border border-slate-200 shrink-0 block"
                        title="Klik untuk memperbesar foto"
                      >
                        <img
                          src={d.photo_url}
                          alt={d.monitoring_items?.name}
                          className="w-full h-full object-cover group-hover:scale-110 transition-transform"
                        />
                      </a>
                    )}

                    <div className="text-right min-w-[85px]">
                      {d.is_off ? (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 text-xs font-semibold">MATI / OFF</span>
                      ) : (
                        <span className={`font-bold text-base ${d.is_out_of_range ? 'text-red-600' : 'text-emerald-700'}`}>
                          {d.value ?? '-'} {d.monitoring_items?.unit}
                        </span>
                      )}
                      {!d.photo_url && (
                        <span className="block text-[10px] text-slate-400">Tanpa foto</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Footer Modal dengan Tombol Kembali Jelas */}
            <div className="p-3.5 border-t border-slate-200 bg-slate-50 rounded-b-2xl flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setSelectedLogDetails(null)}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 active:scale-95 text-white text-xs font-semibold transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" /> Kembali ke Riwayat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}