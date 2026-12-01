import React, { useState, useEffect } from 'react';
import { Clock } from 'lucide-react';

interface LiveClockProps {
  format?: 'short' | 'full';
  className?: string;
}

/**
 * Komponen jam terisolasi agar update tiap 1 detik tidak memicu re-render komponen induk.
 */
export const LiveClock: React.FC<LiveClockProps> = React.memo(({ format = 'short', className = '' }) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const text =
    format === 'short'
      ? now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : now.toLocaleTimeString('id-ID');

  return <span className={className}>{text}</span>;
});

LiveClock.displayName = 'LiveClock';

interface ShiftCountdownProps {
  deadlineTime?: string;
  extraMinutes: number;
}

/**
 * Komponen hitung mundur batas waktu shift yang terisolasi dari form input & kamera.
 */
export const ShiftCountdown: React.FC<ShiftCountdownProps> = React.memo(
  ({ deadlineTime, extraMinutes }) => {
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
      const timer = setInterval(() => setNow(new Date()), 1000);
      return () => clearInterval(timer);
    }, []);

    let text = '--:--';
    let deadlineStr = '--:--';
    let expired = false;

    if (deadlineTime) {
      const [hh, mm] = deadlineTime.split(':').map(Number);
      const deadline = new Date(now);
      deadline.setHours(hh, mm + extraMinutes, 0, 0);
      const diffMs = deadline.getTime() - now.getTime();
      deadlineStr = `${String(deadline.getHours()).padStart(2, '0')}:${String(
        deadline.getMinutes()
      ).padStart(2, '0')}`;

      if (diffMs <= 0) {
        text = 'Waktu habis';
        expired = true;
      } else {
        const totalMin = Math.floor(diffMs / 60000);
        const sec = Math.floor((diffMs % 60000) / 1000);
        text = `${String(totalMin).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
      }
    }

    return (
      <p className="text-xs text-slate-500 flex items-center gap-1.5">
        <Clock className="w-3.5 h-3.5 text-sky-600" />
        Batas isi <strong>{deadlineStr}</strong> • sisa{' '}
        <span
          className={`px-2 py-0.5 rounded font-mono font-bold ${
            expired ? 'bg-red-100 text-red-700' : 'bg-slate-200/80 text-slate-800'
          }`}
        >
          {text}
        </span>
      </p>
    );
  }
);

ShiftCountdown.displayName = 'ShiftCountdown';
