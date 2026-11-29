import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { Camera, CheckCircle2, Circle, ChevronLeft, Save, AlertTriangle } from 'lucide-react';

export default function InputSuhuTab({ user, items }) {
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [selectedShift, setSelectedShift] = useState(1);
  const [isFilling, setIsFilling] = useState(false);
  const [practiceMode, setPracticeMode] = useState(false);
  const [todayLogs, setTodayLogs] = useState({});
  const [formValues, setFormValues] = useState({});
  const [saving, setSaving] = useState(false);
  const [uploadingId, setUploadingId] = useState(null);

  // Filter item berdasarkan shift: Shift 1 & 2 hanya 'suhu' (18), Shift 3 'suhu' + 'energi' (22)
  const activeItems = items.filter((item) => {
    if (!item.is_active) return false;
    if (selectedShift === 3) return true;
    return item.category === 'suhu';
  });

  useEffect(() => {
    fetchTodayStatus();
  }, [selectedDate]);

  const fetchTodayStatus = async () => {
    const { data } = await supabase
      .from('monitoring_logs')
      .select('*')
      .eq('log_date', selectedDate);
    const map = {};
    (data || []).forEach((log) => {
      map[log.shift] = log;
    });
    setTodayLogs(map);
  };

  const handleStartInput = async () => {
    // Jika shift sudah pernah diisi pada tanggal tersebut, muat data sebelumnya untuk diedit
    const existingLog = todayLogs[selectedShift];
    const initial = {};
    activeItems.forEach((it) => {
      initial[it.id] = { value: '', is_off: false, photo_url: '' };
    });

    if (existingLog) {
      const { data: details } = await supabase
        .from('monitoring_log_details')
        .select('*')
        .eq('log_id', existingLog.id);
      (details || []).forEach((d) => {
        initial[d.item_id] = {
          value: d.value !== null ? String(d.value) : '',
          is_off: d.is_off,
          photo_url: d.photo_url || '',
        };
      });
    }
    setFormValues(initial);
    setIsFilling(true);
  };

  const handlePhotoUpload = async (itemId, file) => {
    if (!file) return;
    setUploadingId(itemId);
    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `${selectedDate}_S${selectedShift}_${itemId}_${Date.now()}.${fileExt}`;
      const { error: uploadError } = await supabase.storage
        .from('monitoring-photos')
        .upload(fileName, file);
      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage
        .from('monitoring-photos')
        .getPublicUrl(fileName);

      setFormValues((prev) => ({
        ...prev,
        [itemId]: { ...prev[itemId], photo_url: urlData.publicUrl },
      }));
    } catch (err) {
      alert('Gagal upload foto: ' + err.message);
    } finally {
      setUploadingId(null);
    }
  };

  const filledCount = activeItems.filter((it) => {
    const entry = formValues[it.id];
    return entry && (entry.is_off || entry.value !== '');
  }).length;

  const handleSaveAll = async () => {
    if (practiceMode) {
      alert('Mode latihan aktif: Data simulasi valid, tidak disimpan ke database.');
      setIsFilling(false);
      return;
    }

    setSaving(true);
    try {
      // 1. Upsert Header Log
      const { data: logData, error: logErr } = await supabase
        .from('monitoring_logs')
        .upsert(
          {
            log_date: selectedDate,
            shift: selectedShift,
            submitted_by: user.full_name,
            submitted_at: new Date().toISOString(),
          },
          { onConflict: 'log_date,shift' }
        )
        .select()
        .single();
      if (logErr) throw logErr;

      // 2. Hapus detail lama jika update, lalu insert baru
      await supabase.from('monitoring_log_details').delete().eq('log_id', logData.id);

      const detailsPayload = activeItems.map((it) => {
        const entry = formValues[it.id] || { value: '', is_off: false, photo_url: '' };
        const numVal = entry.is_off || entry.value === '' ? null : parseFloat(entry.value);
        const isOut =
          numVal !== null &&
          it.min_val !== null &&
          it.max_val !== null &&
          (numVal < it.min_val - it.margin || numVal > it.max_val + it.margin);

        return {
          log_id: logData.id,
          item_id: it.id,
          value: numVal,
          is_off: entry.is_off,
          photo_url: entry.photo_url || null,
          is_out_of_range: isOut,
        };
      });

      const { error: detErr } = await supabase
        .from('monitoring_log_details')
        .insert(detailsPayload);
      if (detErr) throw detErr;

      alert(`Data Shift ${selectedShift} berhasil disimpan!`);
      setIsFilling(false);
      fetchTodayStatus();
    } catch (err) {
      alert('Error menyimpan data: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // Kelompokkan item berdasarkan group_name & sub_group
  const groupedItems = activeItems.reduce((acc, item) => {
    const key = `${item.group_name}__${item.sub_group}`;
    if (!acc[key]) acc[key] = { group: item.group_name, sub: item.sub_group, list: [] };
    acc[key].list.push(item);
    return acc;
  }, {});

  // TAMPILAN 1: RINGKASAN & PILIH SHIFT
  if (!isFilling) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500">Input Monitoring Suhu • Selamat bertugas,</p>
            <h2 className="text-2xl font-bold text-slate-900">{user.full_name}</h2>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600 bg-white px-3 py-2 rounded-xl border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={practiceMode}
              onChange={(e) => setPracticeMode(e.target.checked)}
              className="rounded text-blue-600"
            />
            Mode latihan (tidak disimpan)
          </label>
        </div>

        {/* Kartu Info Shift, Tanggal, Jam */}
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs text-slate-400 block mb-1">Shift Dipilih</span>
            <span className="text-xl font-bold text-slate-900">{selectedShift}</span>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs text-slate-400 block mb-1">Tanggal</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-sm sm:text-base font-bold text-slate-900 bg-transparent outline-none w-full"
            />
          </div>
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs text-slate-400 block mb-1">Total Isian</span>
            <span className="text-xl font-bold text-blue-600">{activeItems.length} Item</span>
          </div>
        </div>

        {/* Tab Pilih Shift 1 / 2 / 3 */}
        <div className="flex gap-2">
          {[1, 2, 3].map((s) => (
            <button
              key={s}
              onClick={() => setSelectedShift(s)}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
                selectedShift === s
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              Shift {s} {s === 3 ? '(+ Energi)' : ''}
            </button>
          ))}
        </div>

        {/* Kartu Mulai Isi */}
        <div className="bg-gradient-to-br from-sky-50 to-white p-6 rounded-2xl border border-sky-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-700 mb-2">
              {selectedShift === 3 ? 'Pendingin + Energy Rutin (22 Isian)' : 'Pendingin Rutin (18 Isian)'}
            </span>
            <h3 className="text-lg font-bold text-slate-900">
              Monitoring Shift {selectedShift}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {todayLogs[selectedShift]
                ? `Sudah diisi oleh ${todayLogs[selectedShift].submitted_by}. Klik tombol untuk melihat/ubah.`
                : 'Belum ada data masuk untuk shift ini.'}
            </p>
          </div>
          <button
            onClick={handleStartInput}
            className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm shadow-sm transition cursor-pointer shrink-0"
          >
            {todayLogs[selectedShift] ? 'Edit Data Shift ' + selectedShift : 'Mulai Isi'}
          </button>
        </div>

        {/* Status Hari Ini */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
          <h4 className="font-bold text-slate-800 text-sm">Status Tanggal {selectedDate}</h4>
          {[1, 2, 3].map((s) => {
            const log = todayLogs[s];
            return (
              <div
                key={s}
                onClick={() => setSelectedShift(s)}
                className="flex items-center justify-between p-3.5 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-slate-100/70 cursor-pointer transition"
              >
                <div className="flex items-center gap-3">
                  {log ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  ) : (
                    <Circle className="w-5 h-5 text-sky-400" />
                  )}
                  <div>
                    <p className="text-sm font-bold text-slate-800">
                      Shift {s} <span className="text-xs font-normal text-slate-400">({s === 3 ? '22 item' : '18 item'})</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {log ? `Terisi • oleh ${log.submitted_by}` : 'Belum diisi'}
                    </p>
                  </div>
                </div>
                <span
                  className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                    log ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {log ? 'Selesai' : 'Kosong'}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // TAMPILAN 2: FORM INPUT MONITORING
  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-24">
      {/* Header Form */}
      <div className="flex items-center justify-between bg-white p-4 rounded-2xl border border-slate-200 sticky top-2 z-20 shadow-xs">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsFilling(false)}
            className="w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5 text-slate-700" />
          </button>
          <div>
            <h2 className="font-bold text-slate-900 text-base sm:text-lg">
              Input Monitoring Shift {selectedShift}
            </h2>
            <p className="text-xs text-slate-500">
              {selectedDate} • Progress: <strong className="text-blue-600">{filledCount} / {activeItems.length}</strong> terisi
            </p>
          </div>
        </div>
        <button
          onClick={handleSaveAll}
          disabled={saving}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm cursor-pointer disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Menyimpan...' : 'Simpan'}
        </button>
      </div>

      {/* Daftar Card per Sub-Grup */}
      {Object.values(groupedItems).map((grp) => (
        <div key={`${grp.group}-${grp.sub}`} className="space-y-3">
          <div className="flex items-center justify-between px-1 pt-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              ● {grp.group} — {grp.sub}
            </span>
            <span className="text-xs font-semibold text-slate-400">{grp.list.length} titik</span>
          </div>

          {grp.list.map((item) => {
            const valObj = formValues[item.id] || { value: '', is_off: false, photo_url: '' };
            const num = parseFloat(valObj.value);
            const isOutOfSpec =
              !valObj.is_off &&
              valObj.value !== '' &&
              !isNaN(num) &&
              item.min_val !== null &&
              item.max_val !== null &&
              (num < item.min_val - item.margin || num > item.max_val + item.margin);

            return (
              <div
                key={item.id}
                className={`bg-white p-4 rounded-2xl border transition ${
                  isOutOfSpec ? 'border-red-300 bg-red-50/30' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h4 className="font-bold text-slate-900 text-sm sm:text-base">{item.name}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Batas: {item.min_val} ... {item.max_val} {item.unit} (margin ±{item.margin})
                    </p>
                    {isOutOfSpec && (
                      <p className="text-xs font-semibold text-red-600 flex items-center gap-1 mt-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> Melewati batas toleransi!
                      </p>
                    )}
                  </div>

                  {/* Kotak Input Angka */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="number"
                      step="0.1"
                      disabled={valObj.is_off}
                      value={valObj.is_off ? '' : valObj.value}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          [item.id]: { ...prev[item.id], value: e.target.value },
                        }))
                      }
                      placeholder={valObj.is_off ? 'OFF' : '—'}
                      className="w-24 sm:w-28 text-right font-bold text-base px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-600 outline-none disabled:bg-slate-100 disabled:text-slate-400"
                    />
                    <span className="text-xs font-semibold text-slate-500 w-7">{item.unit}</span>
                  </div>
                </div>

                {/* Baris Bawah Card: Checkbox Mati & Tombol Foto */}
                <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={valObj.is_off}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          [item.id]: { ...prev[item.id], is_off: e.target.checked, value: '' },
                        }))
                      }
                      className="rounded text-blue-600"
                    />
                    Tidak digunakan / mati
                  </label>

                  <div className="flex items-center gap-2">
                    {valObj.photo_url && (
                      <a
                        href={valObj.photo_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-blue-600 underline font-medium"
                      >
                        Lihat Foto
                      </a>
                    )}
                    <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                      <Camera className="w-3.5 h-3.5" />
                      {uploadingId === item.id ? 'Uploading...' : 'Foto'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handlePhotoUpload(item.id, e.target.files[0])}
                      />
                    </label>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}