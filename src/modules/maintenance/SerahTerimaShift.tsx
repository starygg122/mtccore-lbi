import React, { useMemo, useState } from 'react';
import { useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTechnicians } from '../../hooks/useCmmsQueries';
import {
  useActiveShiftHandoverBanners,
  useActivityLogsFr43,
  useActivityOutstandings,
  useOverrideOutstandingShift,
} from '../../hooks/useActivityFr43Queries';
import { useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import {
  formatTargetShiftLabel,
  isItemVisibleInShift,
  resolveCurrentOperationalShift,
} from '../../utils/outstandingShiftHelpers';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { guardOfflineSubmit, handleSubmitNetworkError } from '../../hooks/useNetworkStatus';

interface SerahTerimaShiftProps {
  onOpenOutstanding?: () => void;
}

export const SerahTerimaShift: React.FC<SerahTerimaShiftProps> = ({ onOpenOutstanding }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const setPendingActivitySection = useTabStore((s) => s.setPendingActivitySection);
  const isAdmin = isAdminOrSuper(currentUser?.role);
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);

  const { data: rules = [] } = useShiftRulesConfig();
  const { wibTimeShort } = useServerTime(30_000);
  const { data: banners = [] } = useActiveShiftHandoverBanners();
  const { data: outstandings = [] } = useActivityOutstandings();
  const { data: activities = [] } = useActivityLogsFr43();
  const { data: technicians = [] } = useTechnicians();
  const overrideShift = useOverrideOutstandingShift();

  const activeShiftNo = useMemo(
    () => resolveCurrentOperationalShift(rules, wibTimeShort, sessionShiftCode, isAdmin),
    [rules, wibTimeShort, sessionShiftCode, isAdmin]
  );

  const [selectedOutId, setSelectedOutId] = useState('');
  const [targetShift, setTargetShift] = useState<number>(2);
  const [mentionUserIds, setMentionUserIds] = useState<string[]>([]);
  const [catatan, setCatatan] = useState('');

  const handoverDraftData = useMemo(
    () => ({ selectedOutId, targetShift, mentionUserIds, catatan }),
    [selectedOutId, targetShift, mentionUserIds, catatan]
  );

  const handoverDraft = useLocalDraftSync({
    formKey: 'serah_terima_shift',
    contextId: 'new',
    data: handoverDraftData,
    enabled: isAdmin,
    isDirty: (d) => Boolean(d.selectedOutId || d.catatan.trim() || d.mentionUserIds.length > 0),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.selectedOutId === 'string') setSelectedOutId(d.selectedOutId);
      if (typeof d.targetShift === 'number') setTargetShift(d.targetShift);
      if (Array.isArray(d.mentionUserIds)) setMentionUserIds(d.mentionUserIds);
      if (typeof d.catatan === 'string') setCatatan(d.catatan);
    },
  });

  const openOutstandings = useMemo(
    () =>
      outstandings.filter(
        (o) =>
          o.status === 'Open' &&
          isItemVisibleInShift(o.target_shift, activeShiftNo, isAdmin)
      ),
    [outstandings, activeShiftNo, isAdmin]
  );

  const actById = useMemo(() => {
    const map = new Map<string, (typeof activities)[number]>();
    activities.forEach((a) => map.set(a.id, a));
    return map;
  }, [activities]);

  const handleAssignHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOutId || !isAdmin) return;
    if (!(await guardOfflineSubmit(() => handoverDraft.saveNow()))) return;
    try {
      await overrideShift.mutateAsync({
        outstanding_id: selectedOutId,
        target_shift: targetShift,
        target_user_ids: mentionUserIds,
        catatan,
      });
      handoverDraft.clearDraft();
      setSelectedOutId('');
      setMentionUserIds([]);
      setCatatan('');
      alert(`Serah terima & banner Outstanding berhasil diarahkan ke Shift ${targetShift}.`);
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err, () => handoverDraft.saveNow())) return;
      alert(err instanceof Error ? err.message : 'Gagal mengirim serah terima shift.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Banner Aktif Serah Terima Shift */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
              <FlaticonIcon name="exchange" variant="sr" size="sm" className="text-amber-700 dark:text-amber-300" />
              Banner Serah Terima Shift Aktif
            </h3>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Activity berstatus Temporary otomatis tampil di sini untuk shift berikutnya hingga diselesaikan.
            </p>
          </div>
          <TactileButton
            variant="obsidian"
            onClick={() => {
              if (onOpenOutstanding) {
                onOpenOutstanding();
                return;
              }
              setPendingActivitySection({ view: 'outstanding', nonce: Date.now() });
              openTab({
                id: 'tab-act-logbook',
                moduleKey: 'act_logbook',
                title: 'Activity (Logbook Shift)',
                defaultSubTabTitle: 'Outstanding Activity',
              });
            }}
            icon="arrow-right"
            className="px-3 py-1.5 text-xs"
          >
            Buka Outstanding ({openOutstandings.length})
          </TactileButton>
        </div>

        {banners.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
            Tidak ada banner serah terima shift yang masih aktif.
          </p>
        ) : (
          <div className="space-y-2.5">
            {banners.map((b) => {
              const mentionedNames = b.target_user_ids
                .map((uid) => technicians.find((t) => t.id === uid)?.full_name)
                .filter(Boolean);
              return (
                <div
                  key={b.id}
                  className="bg-amber-50 dark:bg-amber-500/15 border border-amber-500/30 rounded-xl p-3.5 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300">
                      {b.handover_code} · Target {formatTargetShiftLabel(b.to_shift ?? 0)}
                    </span>
                    <StatusBadge
                      tone="waspada"
                      dot
                      label={b.is_auto_generated ? 'Otomatis Temporary' : 'Override Admin'}
                    />
                  </div>
                  <p className="text-xs text-[#0f172a] dark:text-[#f8fafc]">{b.catatan}</p>
                  {mentionedNames.length > 0 && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      Mention PIC: {mentionedNames.map((n) => `@${n}`).join(', ')}
                    </p>
                  )}
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">
                    Dari: {b.dari_nama} · {b.tanggal}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Panel Override / Kirim Serah Terima Khusus Admin & Super Admin */}
      {isAdmin && (
        <form
          onSubmit={handleAssignHandover}
          className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Atur Target Shift &amp; Mention PIC (Admin / Super Admin)
              </h4>
              <p className="text-xs text-[#475569] dark:text-slate-400">
                Pilih item dari seluruh history Activity berstatus Temporary yang belum tuntas.
              </p>
            </div>
            <LocalDraftBadge
              hasDraft={handoverDraft.hasDraft}
              lastSavedAt={handoverDraft.lastSavedAt}
              onResetDraft={() => {
                handoverDraft.clearDraft();
                setSelectedOutId('');
                setTargetShift(2);
                setMentionUserIds([]);
                setCatatan('');
              }}
              compact
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Pilih Outstanding Temporary *
              </label>
              <SearchableSelect
                required
                value={selectedOutId}
                onChange={(val) => setSelectedOutId(val)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="">-- Pilih Activity Temporary Aktif --</option>
                {openOutstandings.map((o) => {
                  const act = o.latest_activity_id ? actById.get(o.latest_activity_id) : undefined;
                  return (
                    <option key={o.id} value={o.id}>
                      {o.outstanding_code} · {act?.activity_code || o.title || 'Serah Terima'} —{' '}
                      {act?.nama_mesin || o.bagian} ({o.temporary_sub_status} ·{' '}
                      {formatTargetShiftLabel(o.target_shift)})
                    </option>
                  );
                })}
              </SearchableSelect>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Shift Tujuan *
              </label>
              <SearchableSelect
                value={targetShift}
                onChange={(val) => setTargetShift(Number(val))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value={0}>Semua Shift</option>
                <option value={1}>Shift 1</option>
                <option value={2}>Shift 2</option>
                <option value={3}>Shift 3</option>
              </SearchableSelect>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
              Mention Teknisi Shift Tujuan (Opsional)
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-32 overflow-y-auto lenis-scroller">
              {technicians.map((t) => {
                const checked = mentionUserIds.includes(t.id);
                return (
                  <label
                    key={t.id}
                    className={`p-2 rounded-xl border text-xs flex items-center gap-2 cursor-pointer ${
                      checked
                        ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        if (e.target.checked) setMentionUserIds((p) => [...p, t.id]);
                        else setMentionUserIds((p) => p.filter((x) => x !== t.id));
                      }}
                    />
                    <span className="truncate">{t.full_name}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <textarea
            rows={2}
            value={catatan}
            onChange={(e) => setCatatan(e.target.value)}
            placeholder="Catatan handover untuk shift tujuan..."
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />

          <div className="flex justify-end">
            <TactileButton
              type="submit"
              variant="gold"
              disabled={overrideShift.isPending || !selectedOutId}
              icon="exchange"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              {overrideShift.isPending ? 'Mengirim...' : 'Arahkan ke Shift Tujuan'}
            </TactileButton>
          </div>
        </form>
      )}
    </div>
  );
};
