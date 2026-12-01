import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Camera,
  CheckCircle2,
  Circle,
  ChevronLeft,
  Save,
  AlertTriangle,
  Clock,
  PlusCircle,
  Lock,
  X,
  Aperture,
  Sliders,
  Thermometer,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { LiveClock, ShiftCountdown } from './ShiftTimer';

interface Props {
  parentTab: WorkspaceTab;
}

interface MonitoringItem {
  id: string;
  code: string;
  name: string;
  group_name: string;
  sub_group: string;
  category: 'suhu' | 'energi';
  unit: string;
  min_val: number | null;
  max_val: number | null;
  margin: number;
  sort_order: number;
  is_active: boolean;
}

interface ShiftSchedule {
  shift: number;
  label: string;
  start_time: string;
  end_time: string;
  deadline_time: string;
  edit_window_minutes: number;
}

const DEFAULT_SCHEDULES: ShiftSchedule[] = [
  { shift: 1, label: 'Shift 1 (Pagi)', start_time: '07:00', end_time: '15:00', deadline_time: '15:40', edit_window_minutes: 15 },
  { shift: 2, label: 'Shift 2 (Sore)', start_time: '15:00', end_time: '23:00', deadline_time: '23:40', edit_window_minutes: 15 },
  { shift: 3, label: 'Shift 3 (Malam + Energi)', start_time: '23:00', end_time: '07:00', deadline_time: '07:40', edit_window_minutes: 15 },
];

export const MonitoringSuhuModule: React.FC<Props> = ({ parentTab }) => {
  const { currentUser, setTabDirty } = useTabStore();
  const isSuperAdmin = currentUser?.role === 'super_admin';

  const [subView, setSubView] = useState<'input' | 'shift' | 'limits'>('input');
  const [items, setItems] = useState<MonitoringItem[]>([]);
  const [schedules, setSchedules] = useState<ShiftSchedule[]>(DEFAULT_SCHEDULES);

  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [selectedShift, setSelectedShift] = useState(1);
  const [isFilling, setIsFilling] = useState(false);
  const [practiceMode, setPracticeMode] = useState(false);
  const [todayLogs, setTodayLogs] = useState<Record<number, any>>({});
  const [extraMinutes, setExtraMinutes] = useState(0);
  const [formValues, setFormValues] = useState<
    Record<string, { value: string; is_off: boolean; photo_url: string }>
  >({});
  const [saving, setSaving] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  // Live Camera Modal (100% Anti-Galeri)
  const [cameraItem, setCameraItem] = useState<MonitoringItem | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const loadMasterData = useCallback(async () => {
    const [{ data: itemData }, { data: shiftData }] = await Promise.all([
      supabase
        .from('monitoring_items')
        .select('id, code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active')
        .order('sort_order', { ascending: true }),
      supabase
        .from('shift_schedules')
        .select('shift, label, start_time, end_time, deadline_time, edit_window_minutes')
        .order('shift', { ascending: true }),
    ]);
    if (itemData) setItems(itemData as MonitoringItem[]);
    if (shiftData && shiftData.length > 0) setSchedules(shiftData as ShiftSchedule[]);
  }, []);

  const fetchTodayStatus = useCallback(async () => {
    const { data } = await supabase
      .from('monitoring_logs')
      .select('id, log_date, shift, submitted_by, submitted_at')
      .eq('log_date', selectedDate);
    const map: Record<number, any> = {};
    (data || []).forEach((log) => {
      map[log.shift] = log;
    });
    setTodayLogs(map);
  }, [selectedDate]);

  useEffect(() => {
    loadMasterData();
    return () => {
      stopCameraStream();
    };
  }, [loadMasterData, stopCameraStream]);

  useEffect(() => {
    fetchTodayStatus();
  }, [fetchTodayStatus]);

  const activeItems = items.filter((item) => {
    if (!item.is_active) return false;
    if (selectedShift === 3) return true;
    return item.category === 'suhu';
  });

  const scheduleMap = schedules.reduce((acc, sc) => {
    acc[sc.shift] = sc;
    return acc;
  }, {} as Record<number, ShiftSchedule>);

  const openLiveCamera = async (item: MonitoringItem) => {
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
    } catch {
      stopCameraStream();
      setCameraItem(null);
      alert('Izin kamera ditolak atau browser tidak mendukung kamera langsung. Aktifkan izin kamera pada browser HP.');
    }
  };

  const closeLiveCamera = () => {
    stopCameraStream();
    setCameraItem(null);
  };

  const captureAndUploadPhoto = () => {
    if (!videoRef.current || !cameraItem || !currentUser) return;
    const targetItem = cameraItem;
    const video = videoRef.current;

    const canvas = document.createElement('canvas');
    const maxWidth = 1024;
    const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
    canvas.width = (video.videoWidth || 800) * scale;
    canvas.height = (video.videoHeight || 600) * scale;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Watermark Bukti Lapangan Real-Time
    const barHeight = Math.max(46, canvas.height * 0.09);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight);

    const nowStr = new Date().toLocaleString('id-ID', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const fontSize = Math.max(13, Math.round(canvas.width * 0.022));
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`CMMS LBI • ${targetItem.name}`, 14, canvas.height - barHeight + fontSize + 4);

    ctx.fillStyle = '#f8fafc';
    ctx.font = `${Math.max(11, fontSize - 2)}px monospace`;
    ctx.fillText(`LIVE CAM: ${nowStr} WIB | Oleh: ${currentUser.full_name}`, 14, canvas.height - 10);

    closeLiveCamera();
    setUploadingId(targetItem.id);

    canvas.toBlob(
      async (blob) => {
        try {
          if (!blob) throw new Error('Gagal menangkap gambar.');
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
          setTabDirty(parentTab.id, true);
        } catch (err: any) {
          alert('Gagal upload foto: ' + err.message);
        } finally {
          setUploadingId(null);
        }
      },
      'image/jpeg',
      0.85
    );
  };

  const checkEditPermission = (existingLog: any) => {
    if (!existingLog) return { allowed: true };
    if (currentUser?.role === 'super_admin' || currentUser?.role === 'admin') return { allowed: true };
    const sc = scheduleMap[selectedShift];
    const windowMin = sc?.edit_window_minutes || 15;
    const submittedAt = new Date(existingLog.submitted_at);
    const diffMin = (Date.now() - submittedAt.getTime()) / 60000;
    if (diffMin <= windowMin) {
      return { allowed: true, remainingMin: Math.ceil(windowMin - diffMin) };
    }
    return { allowed: false };
  };

  const handleStartInput = async () => {
    const existingLog = todayLogs[selectedShift];
    const perm = checkEditPermission(existingLog);
    if (!perm.allowed && !practiceMode) {
      alert('Batas waktu edit sudah habis. Hubungi Admin/Super Admin jika perlu koreksi.');
      return;
    }

    const initial: Record<string, { value: string; is_off: boolean; photo_url: string }> = {};
    activeItems.forEach((it) => {
      initial[it.id] = { value: '', is_off: false, photo_url: '' };
    });

    if (existingLog) {
      const { data: details } = await supabase
        .from('monitoring_log_details')
        .select('item_id, value, is_off, photo_url')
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

  const handleSaveAll = async () => {
    if (!currentUser) return;
    if (practiceMode) {
      alert('Mode latihan aktif: Data simulasi valid, tidak disimpan ke database.');
      setTabDirty(parentTab.id, false);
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
            submitted_by: currentUser.full_name,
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
          (numVal < Number(it.min_val) - Number(it.margin) ||
            numVal > Number(it.max_val) + Number(it.margin));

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

      alert(`Data Monitoring Shift ${selectedShift} berhasil disimpan!`);
      setTabDirty(parentTab.id, false);
      setIsFilling(false);
      fetchTodayStatus();
    } catch (err: any) {
      alert('Error menyimpan data: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveShiftSchedule = async (sc: ShiftSchedule) => {
    const { error } = await supabase.from('shift_schedules').upsert(
      {
        shift: sc.shift,
        label: sc.label,
        start_time: sc.start_time,
        end_time: sc.end_time,
        deadline_time: sc.deadline_time,
        edit_window_minutes: Number(sc.edit_window_minutes) || 15,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'shift' }
    );
    if (error) alert('Gagal menyimpan shift: ' + error.message);
    else {
      alert(`Pengaturan ${sc.label} disimpan.`);
      loadMasterData();
    }
  };

  const handleSaveItemLimit = async (item: MonitoringItem) => {
    const { error } = await supabase
      .from('monitoring_items')
      .update({
        min_val: item.min_val,
        max_val: item.max_val,
        margin: item.margin,
        is_active: item.is_active,
      })
      .eq('id', item.id);
    if (error) alert('Gagal memperbarui batas titik: ' + error.message);
    else alert(`Standar ${item.name} diperbarui.`);
  };

  const filledCount = activeItems.filter((it) => {
    const entry = formValues[it.id];
    return entry && (entry.is_off || entry.value !== '');
  }).length;

  const groupedItems = activeItems.reduce((acc, item) => {
    const key = `${item.group_name}__${item.sub_group}`;
    if (!acc[key]) acc[key] = { group: item.group_name, sub: item.sub_group, list: [] };
    acc[key].list.push(item);
    return acc;
  }, {} as Record<string, { group: string; sub: string; list: MonitoringItem[] }>);

  const existingCurrent = todayLogs[selectedShift];
  const editPerm = checkEditPermission(existingCurrent);

  return (
    <div className="flex flex-col h-full">
      {/* Sub-Menu Bar Internal Monitoring Suhu */}
      <div className="bg-white border-b border-slate-200 px-4 pt-2 flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setSubView('input')}
          className={`px-3 py-1.5 rounded-t-lg text-xs font-semibold border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
            subView === 'input'
              ? 'border-blue-600 text-blue-700 bg-blue-50/60'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Thermometer className="w-3.5 h-3.5" /> Input Suhu &amp; Energi
        </button>

        {isSuperAdmin && (
          <>
            <button
              type="button"
              onClick={() => setSubView('shift')}
              className={`px-3 py-1.5 rounded-t-lg text-xs font-semibold border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                subView === 'shift'
                  ? 'border-blue-600 text-blue-700 bg-blue-50/60'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Clock className="w-3.5 h-3.5" /> Atur Shift MTC
            </button>
            <button
              type="button"
              onClick={() => setSubView('limits')}
              className={`px-3 py-1.5 rounded-t-lg text-xs font-semibold border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                subView === 'limits'
                  ? 'border-blue-600 text-blue-700 bg-blue-50/60'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" /> Setting Batas Min &amp; Max
            </button>
          </>
        )}
      </div>

      <div className="flex-1 p-4 sm:p-6 overflow-y-auto">
        {/* VIEW 1: ATUR SHIFT MTC (Super Admin) */}
        {subView === 'shift' && isSuperAdmin && (
          <div className="max-w-4xl mx-auto space-y-5">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Atur Shift MTC &amp; Batas Waktu Input</h2>
              <p className="text-xs text-slate-500">
                Konfigurasi jam operasional, deadline pengisian, dan durasi izin edit teknisi.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {schedules.map((sc) => (
                <div key={sc.shift} className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-3">
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 inline-block">
                    SHIFT {sc.shift}
                  </span>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-500 block mb-1">Label Shift</label>
                    <input
                      type="text"
                      value={sc.label}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((item) =>
                            item.shift === sc.shift ? { ...item, label: e.target.value } : item
                          )
                        )
                      }
                      className="w-full p-2 rounded-xl border border-slate-300 text-xs font-semibold"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-500 block mb-1">Deadline</label>
                      <input
                        type="time"
                        value={sc.deadline_time}
                        onChange={(e) =>
                          setSchedules((prev) =>
                            prev.map((item) =>
                              item.shift === sc.shift
                                ? { ...item, deadline_time: e.target.value }
                                : item
                            )
                          )
                        }
                        className="w-full p-2 rounded-xl border border-amber-300 bg-amber-50/40 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-500 block mb-1">Edit (Mnt)</label>
                      <input
                        type="number"
                        value={sc.edit_window_minutes}
                        onChange={(e) =>
                          setSchedules((prev) =>
                            prev.map((item) =>
                              item.shift === sc.shift
                                ? { ...item, edit_window_minutes: Number(e.target.value) }
                                : item
                            )
                          )
                        }
                        className="w-full p-2 rounded-xl border border-slate-300 text-xs font-semibold"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSaveShiftSchedule(sc)}
                    className="w-full py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" /> Simpan Shift {sc.shift}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* VIEW 2: SETTING BATAS MIN & MAX (Super Admin) */}
        {subView === 'limits' && isSuperAdmin && (
          <div className="max-w-5xl mx-auto space-y-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Setting Batas Min, Max &amp; Margin Waspada</h2>
              <p className="text-xs text-slate-500">
                Ubah standar toleransi titik ukur suhu dan utilitas.
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Titik / Mesin</th>
                    <th className="py-3 px-4">Area</th>
                    <th className="py-3 px-4">Min</th>
                    <th className="py-3 px-4">Max</th>
                    <th className="py-3 px-4">Margin (±)</th>
                    <th className="py-3 px-4">Aktif</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((it) => (
                    <tr key={it.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-bold text-slate-800">{it.name}</td>
                      <td className="py-2.5 px-4 text-slate-500">{it.group_name}</td>
                      <td className="py-2.5 px-4">
                        <input
                          type="number"
                          step="0.1"
                          value={it.min_val ?? ''}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.id === it.id
                                  ? { ...x, min_val: e.target.value === '' ? null : Number(e.target.value) }
                                  : x
                              )
                            )
                          }
                          className="w-16 p-1.5 rounded-lg border border-slate-300 text-right font-semibold"
                        />
                      </td>
                      <td className="py-2.5 px-4">
                        <input
                          type="number"
                          step="0.1"
                          value={it.max_val ?? ''}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.id === it.id
                                  ? { ...x, max_val: e.target.value === '' ? null : Number(e.target.value) }
                                  : x
                              )
                            )
                          }
                          className="w-16 p-1.5 rounded-lg border border-slate-300 text-right font-semibold"
                        />
                      </td>
                      <td className="py-2.5 px-4">
                        <input
                          type="number"
                          step="0.1"
                          value={it.margin}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.id === it.id ? { ...x, margin: Number(e.target.value) } : x
                              )
                            )
                          }
                          className="w-16 p-1.5 rounded-lg border border-slate-300 text-right"
                        />
                      </td>
                      <td className="py-2.5 px-4">
                        <input
                          type="checkbox"
                          checked={it.is_active}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.id === it.id ? { ...x, is_active: e.target.checked } : x
                              )
                            )
                          }
                        />
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleSaveItemLimit(it)}
                          className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          Simpan
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* VIEW 3: INPUT MONITORING SUHU & ENERGI */}
        {subView === 'input' && !isFilling && (
          <div className="max-w-3xl mx-auto space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs text-slate-500">Input Monitoring Suhu • Selamat bertugas,</p>
                <h2 className="text-2xl font-bold text-slate-900">{currentUser?.full_name}</h2>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600 bg-white px-3.5 py-2 rounded-xl border border-slate-200 cursor-pointer">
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
                  className="text-sm font-bold text-slate-900 bg-transparent outline-none w-full"
                />
              </div>
              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                <span className="text-xs text-slate-400 block mb-1">Jam Sekarang</span>
                <LiveClock format="short" className="text-xl font-bold text-blue-600 font-mono" />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {[1, 2, 3].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setSelectedShift(s);
                    setExtraMinutes(0);
                  }}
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

            <div className="bg-gradient-to-br from-sky-50 to-white p-6 rounded-2xl border border-sky-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-700">
                  {activeItems.length} Titik Pengukuran
                </span>
                <h3 className="text-lg font-bold text-slate-900">Monitoring Shift {selectedShift}</h3>
                <ShiftCountdown
                  deadlineTime={scheduleMap[selectedShift]?.deadline_time}
                  extraMinutes={extraMinutes}
                />
                {existingCurrent && (
                  <p className="text-xs text-emerald-700 font-medium">
                    Sudah diisi oleh {existingCurrent.submitted_by}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleStartInput}
                  disabled={!editPerm.allowed && !practiceMode}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white font-semibold text-sm shadow-sm transition cursor-pointer flex items-center gap-1.5"
                >
                  {!editPerm.allowed && !practiceMode ? (
                    <>
                      <Lock className="w-4 h-4" /> Terkunci
                    </>
                  ) : existingCurrent ? (
                    'Edit Data'
                  ) : (
                    'Mulai Isi'
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setExtraMinutes((prev) => prev + 10)}
                  className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-xs cursor-pointer flex items-center gap-1"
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
                    className="flex items-center justify-between p-3.5 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-sky-50/50 cursor-pointer transition"
                  >
                    <div className="flex items-center gap-3">
                      {log ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                      ) : (
                        <Circle className="w-5 h-5 text-sky-400" />
                      )}
                      <div>
                        <p className="text-sm font-bold text-slate-800">Shift {s}</p>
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
        )}

        {/* FORM PENGISIAN TITIK SUHU + LIVE CAMERA ANTI-GALERI */}
        {subView === 'input' && isFilling && (
          <div className="max-w-3xl mx-auto space-y-5 pb-20">
            <div className="flex items-center justify-between bg-white p-4 rounded-2xl border border-slate-200 sticky top-0 z-20 shadow-sm">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsFilling(false)}
                  className="w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5 text-slate-700" />
                </button>
                <div>
                  <h2 className="font-bold text-slate-900 text-base">
                    Monitoring Shift {selectedShift}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {selectedDate} • <strong className="text-blue-600">{filledCount} / {activeItems.length} terisi</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSaveAll}
                disabled={saving}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>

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
                    (num < Number(item.min_val) - Number(item.margin) ||
                      num > Number(item.max_val) + Number(item.margin));

                  return (
                    <div
                      key={item.id}
                      className={`bg-white p-4 rounded-2xl border transition ${
                        isOutOfSpec ? 'border-red-300 bg-red-50/40' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <h4 className="font-bold text-slate-900 text-sm">{item.name}</h4>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {item.min_val !== null
                              ? `Standar ${item.min_val} ... ${item.max_val} ${item.unit}`
                              : `Catat angka meter (${item.unit})`}
                          </p>
                          {isOutOfSpec && (
                            <p className="text-xs font-semibold text-red-600 flex items-center gap-1 mt-1">
                              <AlertTriangle className="w-3.5 h-3.5" /> Melewati batas toleransi!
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
                            onChange={(e) => {
                              setTabDirty(parentTab.id, true);
                              setFormValues((prev) => ({
                                ...prev,
                                [item.id]: { ...prev[item.id], value: e.target.value },
                              }));
                            }}
                            placeholder={valObj.is_off ? 'OFF' : '—'}
                            className="w-24 text-right font-bold text-base px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-600 outline-none disabled:bg-slate-100"
                          />
                          <span className="text-xs font-semibold text-slate-500 w-8">{item.unit}</span>
                        </div>
                      </div>

                      <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between">
                        <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={valObj.is_off}
                            onChange={(e) => {
                              setTabDirty(parentTab.id, true);
                              setFormValues((prev) => ({
                                ...prev,
                                [item.id]: {
                                  ...prev[item.id],
                                  is_off: e.target.checked,
                                  value: '',
                                },
                              }));
                            }}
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
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 hover:bg-blue-100 text-xs font-semibold text-blue-700 cursor-pointer"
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
          </div>
        )}
      </div>

      {/* Modal Live Camera Viewfinder (100% Anti-Galeri) */}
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
            <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
            <div className="absolute bottom-3 inset-x-3 bg-slate-900/75 px-3 py-1.5 rounded-lg text-[11px] text-slate-200 font-mono flex justify-between">
              <span>{cameraItem.name}</span>
              <LiveClock format="full" />
            </div>
          </div>

          <div className="pb-4 flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={captureAndUploadPhoto}
              className="w-16 h-16 rounded-full bg-white border-4 border-blue-500 flex items-center justify-center shadow-lg active:scale-90 transition cursor-pointer"
            >
              <Aperture className="w-8 h-8 text-blue-600" />
            </button>
            <span className="text-xs text-slate-300">Jepret &amp; stempel waktu otomatis</span>
          </div>
        </div>
      )}
    </div>
  );
};