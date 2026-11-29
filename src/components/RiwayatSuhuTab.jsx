import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { Trash2, Eye, X } from 'lucide-react';

export default function RiwayatSuhuTab({ user }) {
  const [logs, setLogs] = useState([]);
  const [selectedLogDetails, setSelectedLogDetails] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchLogs();
  }, []);

  const fetchLogs = async () => {
    setLoading(true);
    const { data } = await supabase
      .from('monitoring_logs')
      .select('*')
      .order('log_date', { ascending: false })
      .order('shift', { ascending: true });
    setLogs(data || []);
    setLoading(false);
  };

  const viewDetails = async (log) => {
    const { data } = await supabase
      .from('monitoring_log_details')
      .select('*, monitoring_items(code, name, unit, min_val, max_val)')
      .eq('log_id', log.id);
    setSelectedLogDetails({ log, items: data || [] });
  };

  const deleteLog = async (id) => {
    if (!confirm('Hapus seluruh riwayat shift ini?')) return;
    await supabase.from('monitoring_logs').delete().eq('id', id);
    fetchLogs();
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Riwayat Monitoring Suhu & Energi</h2>
        <p className="text-xs text-slate-500">Rekap data historis seluruh shift yang telah tersimpan</p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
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
                <tr key={log.id} className="hover:bg-slate-50/80">
                  <td className="py-3 px-4 font-semibold text-slate-800">{log.log_date}</td>
                  <td className="py-3 px-4">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700">
                      Shift {log.shift}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-600">{log.submitted_by}</td>
                  <td className="py-3 px-4 text-xs text-slate-500">
                    {new Date(log.submitted_at).toLocaleString('id-ID')}
                  </td>
                  <td className="py-3 px-4 text-right space-x-2">
                    <button
                      onClick={() => viewDetails(log)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Detail
                    </button>
                    {(user.role === 'super_admin' || user.role === 'admin') && (
                      <button
                        onClick={() => deleteLog(log.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 hover:bg-red-50 text-xs font-semibold text-red-600 cursor-pointer"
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

      {/* Modal Detail Nilai */}
      {selectedLogDetails && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-xl border border-slate-200">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900">
                  Detail Shift {selectedLogDetails.log.shift} ({selectedLogDetails.log.log_date})
                </h3>
                <p className="text-xs text-slate-500">Oleh: {selectedLogDetails.log.submitted_by}</p>
              </div>
              <button onClick={() => setSelectedLogDetails(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto divide-y divide-slate-100 text-sm">
              {selectedLogDetails.items.map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-slate-800">{d.monitoring_items?.name}</p>
                    <p className="text-xs text-slate-400">
                      Standar: {d.monitoring_items?.min_val} s/d {d.monitoring_items?.max_val} {d.monitoring_items?.unit}
                    </p>
                  </div>
                  <div className="text-right">
                    {d.is_off ? (
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 text-xs font-semibold">MATI / OFF</span>
                    ) : (
                      <span className={`font-bold ${d.is_out_of_range ? 'text-red-600' : 'text-emerald-700'}`}>
                        {d.value ?? '-'} {d.monitoring_items?.unit}
                      </span>
                    )}
                    {d.photo_url && (
                      <a href={d.photo_url} target="_blank" rel="noreferrer" className="block text-xs text-blue-600 underline">
                        Bukti Foto
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}