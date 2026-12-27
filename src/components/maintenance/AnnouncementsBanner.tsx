import React, { useState } from 'react';
import { useAnnouncements, useSaveAnnouncement } from '../../hooks/useMaintenanceQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper } from '../../lib/rbac';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { StatusBadge } from '../ui/StatusBadge';
import { DraggableModal } from '../ui/DraggableModal';
import { SearchableSelect } from '../ui/SearchableSelect';

export const AnnouncementsBanner: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canPost = isAdminOrSuper(currentUser?.role);
  const { data: items = [] } = useAnnouncements();
  const saveAnnouncement = useSaveAnnouncement();
  const { wibDate } = useServerTime(60_000);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [judul, setJudul] = useState('');
  const [isi, setIsi] = useState('');
  const [level, setLevel] = useState<'info' | 'waspada' | 'kritis'>('info');
  const [berlakuSampai, setBerlakuSampai] = useState('');

  const activeItems = items.filter(
    (a) => !a.berlaku_sampai || a.berlaku_sampai >= wibDate
  );
  const topItem = activeItems[0];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!judul.trim() || !isi.trim()) return;
    try {
      await saveAnnouncement.mutateAsync({
        judul,
        isi,
        level,
        is_pinned: true,
        berlaku_sampai: berlakuSampai || null,
        created_by: currentUser?.id,
        created_by_name: currentUser?.full_name || 'Admin MTC',
      });
      setJudul('');
      setIsi('');
      setBerlakuSampai('');
      setDrawerOpen(false);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan pengumuman.');
    }
  };

  if (!topItem && !canPost) return null;

  return (
    <>
      <div className="print:hidden no-print bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-luxury-card)]">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
            <FlaticonIcon name="megaphone" variant="sr" size="sm" />
          </div>
          {topItem ? (
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <StatusBadge
                  tone={topItem.level === 'kritis' ? 'kritis' : topItem.level === 'waspada' ? 'waspada' : 'gold'}
                  dot
                  label={topItem.level === 'kritis' ? 'Peringatan Kritis' : topItem.level === 'waspada' ? 'Perhatian Shift' : 'Papan Info MTC'}
                />
                <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">{topItem.judul}</span>
                {activeItems.length > 1 && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    +{activeItems.length - 1} info lainnya
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate mt-0.5">{topItem.isi}</p>
            </div>
          ) : (
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Belum ada pengumuman shift atau safety aktif.
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {activeItems.length > 0 && (
            <TactileButton
              variant="secondary"
              onClick={() => setDrawerOpen(true)}
              icon="list"
              className="px-3 py-1.5 text-xs"
            >
              Lihat Papan Info
            </TactileButton>
          )}
          {canPost && (
            <TactileButton
              variant="obsidian"
              onClick={() => setDrawerOpen(true)}
              icon="plus"
              className="px-3 py-1.5 text-xs"
            >
              Pasang Info
            </TactileButton>
          )}
        </div>
      </div>

      <DraggableModal
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Papan Info Shift & Safety MTC"
        icon="megaphone"
        size="md"
        footer={
          <TactileButton variant="secondary" onClick={() => setDrawerOpen(false)} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        }
      >
        <div className="space-y-5">
          {canPost && (
            <form
              onSubmit={handleSave}
              className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3"
            >
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Terbitkan Pengumuman Baru</p>
              <input
                type="text"
                required
                value={judul}
                onChange={(e) => setJudul(e.target.value)}
                placeholder="Judul pengumuman / instruksi safety"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-medium"
              />
              <textarea
                required
                rows={3}
                value={isi}
                onChange={(e) => setIsi(e.target.value)}
                placeholder="Detail instruksi untuk seluruh teknisi shift..."
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Level Prioritas</label>
                  <SearchableSelect
                    value={level}
                    onChange={(val) => setLevel(val as 'info' | 'waspada' | 'kritis')}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="info">Info Operasional</option>
                    <option value="waspada">Waspada / Perhatian</option>
                    <option value="kritis">Kritis / Safety Stop</option>
                  </SearchableSelect>
                </div>
                <div>
                  <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Berlaku Sampai</label>
                  <input
                    type="date"
                    value={berlakuSampai}
                    onChange={(e) => setBerlakuSampai(e.target.value)}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <TactileButton
                  type="submit"
                  variant="gold"
                  disabled={saveAnnouncement.isPending}
                  icon="disk"
                  iconVariant="sr"
                  className="px-4 py-2 text-xs"
                >
                  {saveAnnouncement.isPending ? 'Menerbitkan...' : 'Terbitkan Info'}
                </TactileButton>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {activeItems.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-4">Tidak ada pengumuman aktif.</p>
            ) : (
              activeItems.map((item) => (
                <div
                  key={item.id}
                  className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge
                      tone={item.level === 'kritis' ? 'kritis' : item.level === 'waspada' ? 'waspada' : 'gold'}
                      dot
                      label={item.announcement_code}
                    />
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {new Date(item.created_at).toLocaleDateString('id-ID')}
                    </span>
                  </div>
                  <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">{item.judul}</h4>
                  <p className="text-xs text-[#475569] dark:text-slate-400 leading-relaxed">{item.isi}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Oleh {item.created_by_name}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </DraggableModal>
    </>
  );
};
