import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { Clock, Save, CheckCircle2 } from 'lucide-react';

const DEFAULT_SHIFTS = [
  { shift: 1, label: 'Shift 1 (Pagi)', start_time: '07:00', end_time: '15:00', deadline_time: '15:40', edit_window_minutes: 15 },
  { shift: 2, label: 'Shift 2 (Sore)', start_time: '15:00', end_time: '23:00', deadline_time: '23:40', edit_window_minutes: 15 },
  { shift: 3, label: 'Shift 3 (Malam + Energi)', start_time: '23:00', end_time: '07:00', deadline_time: '07:40', edit_window_minutes: 15 },
];

export default function AturShiftTab({ user }) {
  const [schedules, setSchedules] = useState(DEFAULT_SHIFTS);
  const [savingShift, setSavingShift] = useState(null);
  const [savedSuccess, setSavedSuccess] = useState(null);

  const canEdit = user.role === 'super_admin' || user.role === 'admin';

  useEffect(() => {
    fetchSchedules();
  }, []);

  const fetchSchedules = async () => {
    const { data, error } = await supabase
      .from('shift_schedules')
      .select('*')
      .order('shift', { ascending: true });
    if (!error && data && data.length > 0) {
      setSchedules(data);
    }
  };

  const handleChange = (shiftNum, field, val) => {
    setSchedules((prev) =>
      prev.map((s) => (s.shift === shiftNum ? { ...s, [field]: val } : s))
    );
  };

  const handleSave = async (item) => {
    setSavingShift(item.shift);
    const { error } = await supabase
      .from('shift_schedules')
      .upsert(
        {
          shift: item.shift,
          label: item.label,
          start_time: item.start_time,
          end_time: item.end_time,
          deadline_time: item.deadline_time,
          edit_window_minutes: parseInt(item.edit_window_minutes) || 15,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'shift' }
      );

    setSavingShift(null);
    if (error) {
      alert('Gagal menyimpan jadwal shift: ' + error.message);
    } else {
      setSavedSuccess(item.shift);
      fetchSchedules();
      setTimeout(() => setSavedSuccess(null), 2500);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Atur Shift MTC & Batas Waktu Input</h2>
        <p className="text-xs text-slate-500">
          Konfigurasi jam mulai, batas akhir pengisian, serta durasi izin edit setelah laporan disimpan.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {schedules.map((sc) => (
          <div
            key={sc.shift}
            className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4 hover:shadow-md transition-shadow"
          >
            <div className="flex items-center justify-between">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700">
                SHIFT {sc.shift}
              </span>
              <Clock className="w-4 h-4 text-slate-400" />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">Nama Shift</label>
              <input
                type="text"
                disabled={!canEdit}
                value={sc.label}
                onChange={(e) => handleChange(sc.shift, 'label', e.target.value)}
                className="w-full p-2 rounded-xl border border-slate-300 text-sm font-semibold disabled:bg-slate-50"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-semibold text-slate-500 block mb-1">Jam Mulai</label>
                <input
                  type="time"
                  disabled={!canEdit}
                  value={sc.start_time?.slice(0, 5)}
                  onChange={(e) => handleChange(sc.shift, 'start_time', e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-300 text-xs font-semibold disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-500 block mb-1">Jam Selesai</label>
                <input
                  type="time"
                  disabled={!canEdit}
                  value={sc.end_time?.slice(0, 5)}
                  onChange={(e) => handleChange(sc.shift, 'end_time', e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-300 text-xs font-semibold disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-semibold text-slate-500 block mb-1">Batas Isi (Deadline)</label>
                <input
                  type="time"
                  disabled={!canEdit}
                  value={sc.deadline_time?.slice(0, 5)}
                  onChange={(e) => handleChange(sc.shift, 'deadline_time', e.target.value)}
                  className="w-full p-2 rounded-xl border border-amber-300 bg-amber-50/40 text-xs font-bold text-amber-900 disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-500 block mb-1">Timer Edit (Menit)</label>
                <input
                  type="number"
                  min="1"
                  max="120"
                  disabled={!canEdit}
                  value={sc.edit_window_minutes}
                  onChange={(e) => handleChange(sc.shift, 'edit_window_minutes', e.target.value)}
                  className="w-full p-2 rounded-xl border border-slate-300 text-xs font-semibold disabled:bg-slate-50"
                />
              </div>
            </div>

            {canEdit && (
              <button
                onClick={() => handleSave(sc)}
                disabled={savingShift === sc.shift}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {savedSuccess === sc.shift ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" /> Tersimpan!
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" /> {savingShift === sc.shift ? 'Menyimpan...' : 'Simpan Shift ' + sc.shift}
                  </>
                )}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}