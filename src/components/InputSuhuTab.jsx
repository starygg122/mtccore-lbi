import React, { useState, useEffect, useRef } from 'react';
import { useBackHandler } from '../hooks/useBackState';
import { supabase } from '../supabaseClient';
import { Camera, CheckCircle2, Circle, ChevronLeft, Save, AlertTriangle, Clock, PlusCircle, Lock, X, Aperture } from 'lucide-react';

const DEFAULT_SCHEDULES = {
  1: { shift: 1, label: 'Shift 1 (Pagi)', deadline_time: '15:40', edit_window_minutes: 15 },
  2: { shift: 2, label: 'Shift 2 (Sore)', deadline_time: '23:40', edit_window_minutes: 15 },
  3: { shift: 3, label: 'Shift 3 (Malam + Energi)', deadline_time: '07:40', edit_window_minutes: 15 },
};

export default function InputSuhuTab({ user, items }) {
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [selectedShift, setSelectedShift] = useState(1);
  const [isFilling, setIsFilling] = useState(false);
  const [practiceMode, setPracticeMode] = useState(false);
  const [todayLogs, setTodayLogs] = useState({});
  const [schedules, setSchedules] = useState(DEFAULT_SCHEDULES);
  const [extraMinutes, setExtraMinutes] = useState(0);
  const [nowTime, setNowTime] = useState(new Date());
  const [formValues, setFormValues] = useState({});
  const [saving, setSaving] = useState(false);
  const [uploadingId, setUploadingId] = useState(null);

  // State khusus Live Camera Modal (100% anti-galeri)
  const [cameraItem, setCameraItem] = useState(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  
  useBackHandler(isFilling && !cameraItem, () => setIsFilling(false), 'input-form');
  useBackHandler(Boolean(cameraItem), () => closeLiveCamera(), 'live-camera');

  const activeItems = items.filter((item) => {
    if (!item.is_active) return false;
    if (selectedShift === 3) return true;
    return item.category === 'suhu';
  });

  useEffect(() => {
    fetchSchedules();
    const timer = setInterval(() => setNowTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    fetchTodayStatus();
  }, [selectedDate]);

  // Matikan stream kamera saat modal ditutup
  useEffect(() => {
    return () => stopCameraStream();
  }, []);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const openLiveCamera = async (item) => {
    setCameraItem(item);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      stopCameraStream();
      setCameraItem(null);
      alert('Izin kamera ditolak atau browser tidak mendukung kamera langsung. Pastikan izin kamera diaktifkan di pengaturan browser HP.');
    }
  };

  const closeLiveCamera = () => {
    stopCameraStream();
    setCameraItem(null);
  };

  const captureAndUploadPhoto = async () => {
    if (!videoRef.current || !cameraItem) return;
    const targetItem = cameraItem;
    const video = videoRef.current;

    const canvas = document.createElement('canvas');
    const maxWidth = 1024;
    const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
    canvas.width = (video.videoWidth || 800) * scale;
    canvas.height = (video.videoHeight || 600) * scale;

    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Cetak Watermark Bukti Lapangan Real-Time
    const barHeight = Math.max(46, canvas.height * 0.09);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight);

    const nowStr = new Date().toLocaleString('id-ID', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    const fontSize = Math.max(13, Math.round(canvas.width * 0.022));
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`CMMS LBI • ${targetItem.name}`, 14, canvas.height - barHeight + fontSize + 4);

    ctx.fillStyle = '#f8fafc';
    ctx.font = `${Math.max(11, fontSize - 2)}px monospace`;
    ctx.fillText(`LIVE CAM: ${nowStr} WIB | Oleh: ${user.full_name}`, 14, canvas.height - 10);

    closeLiveCamera();
    setUploadingId(targetItem.id);

    canvas.toBlob(
      async (blob) => {
        try {
          if (!blob) throw new Error('Gagal menangkap gambar kamera.');
          const fileName = `${selectedDate}_S${selectedShift}_${targetItem.id}_${Date.now()}.jpg`;
          const { error: uploadError } = await supabase.storage
            .from('monitoring-photos')
            .upload(fileName, blob, { contentType: 'image/jpeg' });
          if (uploadError) throw uploadError;

          const { data: urlData } = supabase.storage
            .from('monitoring-photos')
            .getPublicUrl(fileName);

          setFormValues((prev) => ({
            ...prev,
            [targetItem.id]: { ...prev[targetItem.id], photo_url: urlData.publicUrl },
          }));
        } catch (err) {
          alert('Gagal upload foto: ' + err.message);
        } finally {
          setUploadingId(null);
        }
      },
      'image/jpeg',
      0.85
    );
  };

  const fetchSchedules = async () => {
    const { data, error } = await supabase.from('shift_schedules').select('*');
    if (!error && data && data.length > 0) {
      const map = { ...DEFAULT_SCHEDULES };
      data.forEach((s) => { map[s.shift] = s; });
      setSchedules(map);
    }
  };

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

  const getCountdownInfo = () => {
    const sc = schedules[selectedShift];
    if (!sc || !sc.deadline_time) return { text: '--:--', deadlineStr: '--:--' };
    const [hh, mm] = sc.deadline_time.split(':').map(Number);
    const deadline = new Date(nowTime);
    deadline.setHours(hh, mm + extraMinutes, 0, 0);
    const diffMs = deadline - nowTime;
    const deadlineFormatted = `${String(deadline.getHours()).padStart(2, '0')}:${String(deadline.getMinutes()).padStart(2, '0')}`;
    if (diffMs <= 0) return { text: 'Waktu habis', deadlineStr: deadlineFormatted, expired: true };
    const totalMin = Math.floor(diffMs / 60000);
    const sec = Math.floor((diffMs % 60000) / 1000);
    return {
      text: `${String(totalMin).padStart(2, '0')}:${String(sec).padStart(2, '0')}`,
      deadlineStr: deadlineFormatted,
      expired: false,
    };
  };

  const checkEditPermission = (existingLog) => {
    if (!existingLog) return { allowed: true };
    if (user.role === 'super_admin' || user.role === 'admin') return { allowed: true };
    const sc = schedules[selectedShift];
    const windowMin = sc?.edit_window_minutes || 15;
    const submittedAt = new Date(existingLog.submitted_at);
    const diffMin = (nowTime - submittedAt) / 60000;
    if (diffMin <= windowMin) {
      return { allowed: true, remainingMin: Math.ceil(windowMin - diffMin) };
    }
    return { allowed: false };
  };

  const handleStartInput = async () => {
    const existingLog = todayLogs[selectedShift];
    const perm = checkEditPermission(existingLog);
    if (!perm.allowed && !practiceMode) {
      alert('Batas waktu edit (15 menit setelah simpan) sudah habis. Hubungi Admin/Super Admin jika perlu koreksi.');
      return;
    }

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

  const filledCount = activeItems.filter((it) => {
    const entry = formValues[it.id];
    return entry && (entry.is_off || entry.value !== '');
  }).length;

  const outOfRangeItems = activeItems.filter((it) => {
    const entry = formValues[it.id];
    if (!entry || entry.is_off || entry.value === '') return false;
    const num = parseFloat(entry.value);
    return !isNaN(num) && it.min_val !== null && it.max_val !== null && (num < it.min_val - it.margin || num > it.max_val + it.margin);
  });

  const handleSaveAll = async () => {
    if (practiceMode) {
      alert('Mode latihan aktif: Data simulasi valid, tidak disimpan ke database.');
      setIsFilling(false);
      return;
    }

    setSaving(true);
    try {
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

  const groupedItems = activeItems.reduce((acc, item) => {
    const key = `${item.group_name}__${item.sub_group}`;
    if (!acc[key]) acc[key] = { group: item.group_name, sub: item.sub_group, list: [] };
    acc[key].list.push(item);
    return acc;
  }, {});

  const countdown = getCountdownInfo();
  const existingCurrent = todayLogs[selectedShift];
  const editPerm = checkEditPermission(existingCurrent);

  if (!isFilling) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500">Input Monitoring Suhu • Selamat bertugas,</p>
            <h2 className="text-2xl font-bold text-slate-900">{user.full_name}</h2>
            <span className="inline-flex items-center gap-1.5 mt-1.5 px-3 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
              Shift {selectedShift} • {schedules[selectedShift]?.label || 'Aktif'}
            </span>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600 bg-white px-3.5 py-2 rounded-xl border border-slate-200 cursor-pointer hover:border-blue-300 transition">
            <input
              type="checkbox"
              checked={practiceMode}
              onChange={(e) => setPracticeMode(e.target.checked)}
              className="rounded text-blue-600"
            />
            Mode latihan (tidak disimpan)
          </label>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <span className="text-xs text-slate-400 block mb-1">Shift</span>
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
            <span className="text-xs text-slate-400 block mb-1">Jam Sekarang</span>
            <span className="text-xl font-bold text-blue-600 font-mono">
              {nowTime.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {[1, 2, 3].map((s) => (
            <button
              key={s}
              onClick={() => { setSelectedShift(s); setExtraMinutes(0); }}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all active:scale-95 cursor-pointer ${
                selectedShift === s
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              Shift {s} {s === 3 ? '(+ Energi)' : ''}
            </button>
          ))}
        </div>

        <div className="bg-gradient-to-br from-sky-50 to-white p-6 rounded-2xl border border-sky-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-700">
              {selectedShift === 3 ? 'Pendingin + Energy Rutin • 22 Isian' : 'Pendingin Rutin • 18 Isian'}
            </span>
            <h3 className="text-lg font-bold text-slate-900">
              Monitoring Shift {selectedShift}
            </h3>
            <p className="text-xs text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-sky-600" />
              Isi sampai <strong>{countdown.deadlineStr}</strong> • sisa{' '}
              <span className={`px-2 py-0.5 rounded font-mono font-bold ${countdown.expired ? 'bg-red-100 text-red-700' : 'bg-slate-200/80 text-slate-800'}`}>
                {countdown.text}
              </span>
            </p>
            {existingCurrent && (
              <p className="text-xs text-emerald-700 font-medium">
                Sudah diisi oleh {existingCurrent.submitted_by}
                {editPerm.remainingMin ? ` (sisa waktu edit: ${editPerm.remainingMin} mnt)` : ''}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={handleStartInput}
              disabled={!editPerm.allowed && !practiceMode}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 disabled:bg-slate-400 text-white font-semibold text-sm shadow-sm transition cursor-pointer flex items-center gap-1.5"
            >
              {!editPerm.allowed && !practiceMode ? (
                <><Lock className="w-4 h-4" /> Terkunci</>
              ) : existingCurrent ? (
                'Edit Data'
              ) : (
                'Mulai isi'
              )}
            </button>
            <button
              type="button"
              onClick={() => setExtraMinutes((prev) => prev + 10)}
              className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 active:scale-95 text-slate-700 font-semibold text-xs transition cursor-pointer flex items-center gap-1"
            >
              <PlusCircle className="w-3.5 h-3.5 text-blue-600" /> Extend (10 mnt)
            </button>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
          <h4 className="font-bold text-slate-800 text-sm">Status hari ini ({selectedDate})</h4>
          {[1, 2, 3].map((s) => {
            const log = todayLogs[s];
            return (
              <div
                key={s}
                onClick={() => setSelectedShift(s)}
                className="flex items-center justify-between p-3.5 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-sky-50/50 hover:border-sky-200 cursor-pointer transition-all"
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

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-24">
      <div className="flex items-center justify-between bg-white p-4 rounded-2xl border border-slate-200 sticky top-2 z-20 shadow-sm">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsFilling(false)}
            className="w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center hover:bg-slate-50 active:scale-90 transition cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5 text-slate-700" />
          </button>
          <div>
            <h2 className="font-bold text-slate-900 text-base sm:text-lg">
              Monitoring Shift {selectedShift}
            </h2>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>{selectedDate}</span>
              <span>•</span>
              <strong className="text-blue-600">{filledCount} / {activeItems.length} terisi</strong>
            </div>
          </div>
        </div>
        <button
          onClick={handleSaveAll}
          disabled={saving}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-sm font-semibold shadow-sm transition cursor-pointer disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Menyimpan...' : 'Simpan'}
        </button>
      </div>

      <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
        <div
          className="bg-blue-600 h-full transition-all duration-300"
          style={{ width: `${(filledCount / activeItems.length) * 100}%` }}
        />
      </div>

      {outOfRangeItems.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5 animate-bounce" />
          <div className="text-xs text-red-800">
            <p className="font-bold">Perhatian: {outOfRangeItems.length} titik melewati batas standar!</p>
            <p className="mt-0.5">
              {outOfRangeItems.map((i) => i.name).join(', ')} — Pastikan unit diperiksa atau ambil bukti foto kamera.
            </p>
          </div>
        </div>
      )}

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
                className={`bg-white p-4 rounded-2xl border transition-all ${
                  isOutOfSpec ? 'border-red-300 bg-red-50/40 shadow-xs' : 'border-slate-200 hover:border-blue-200'
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h4 className="font-bold text-slate-900 text-sm sm:text-base">{item.name}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      batas {item.min_val} ... {item.max_val} {item.unit}
                    </p>
                    {isOutOfSpec && (
                      <p className="text-xs font-semibold text-red-600 flex items-center gap-1 mt-1 animate-pulse">
                        <AlertTriangle className="w-3.5 h-3.5" /> Melewati batas toleransi (±{item.margin})!
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="number"
                      inputMode="decimal"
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
                      className="w-24 sm:w-28 text-right font-bold text-base px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-100 outline-none disabled:bg-slate-100 disabled:text-slate-400 transition"
                    />
                    <span className="text-xs font-semibold text-slate-500 w-7">{item.unit}</span>
                  </div>
                </div>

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
                    <button
                      type="button"
                      onClick={() => openLiveCamera(item)}
                      disabled={uploadingId === item.id}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 hover:bg-blue-100 active:scale-95 text-xs font-semibold text-blue-700 transition cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {uploadingId === item.id ? 'Uploading...' : 'Foto Kamera'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}

      {/* Modal Live Camera Viewfinder (100% Tanpa Galeri) */}
      {cameraItem && (
        <div className="fixed inset-0 bg-slate-950/90 z-50 flex flex-col items-center justify-between p-4">
          <div className="w-full max-w-md flex items-center justify-between text-white pt-2">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-sky-400 font-bold block">
                Kamera Langsung (Anti-Galeri)
              </span>
              <h3 className="font-bold text-base">{cameraItem.name}</h3>
            </div>
            <button
              type="button"
              onClick={closeLiveCamera}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="relative w-full max-w-md aspect-[3/4] bg-black rounded-2xl overflow-hidden border-2 border-sky-500/50 shadow-2xl">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            <div className="absolute bottom-3 inset-x-3 bg-slate-900/75 backdrop-blur-xs px-3 py-1.5 rounded-lg text-[11px] text-slate-200 font-mono flex justify-between">
              <span>{cameraItem.name}</span>
              <span>{nowTime.toLocaleTimeString('id-ID')}</span>
            </div>
          </div>

          <div className="pb-4 flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={captureAndUploadPhoto}
              className="w-16 h-16 rounded-full bg-white border-4 border-blue-500 flex items-center justify-center shadow-lg active:scale-90 transition cursor-pointer"
              title="Ambil Foto"
            >
              <Aperture className="w-8 h-8 text-blue-600" />
            </button>
            <span className="text-xs text-slate-300">Tekan tombol untuk jepret & unggah otomatis</span>
          </div>
        </div>
      )}
    </div>
  );
}