import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  clearLocalDraftDirect,
  listLocalDraftsForUser,
  LOCAL_DRAFTS_CHANGED_EVENT,
  type LocalDraftListItem,
} from '../../hooks/useLocalDraft';
import { useGranularRbac } from '../../hooks/useGranularRbac';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import {
  type ModuleKey,
  type PmChecklistTabMeta,
  useTabStore,
} from '../../stores/useTabStore';
import { FlaticonIcon, type FlaticonName } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';

interface ResolvedDraftMeta {
  item: LocalDraftListItem;
  formName: string;
  detailText: string;
  icon: FlaticonName;
  moduleKey: ModuleKey;
  tabId: string;
  tabTitle: string;
  defaultSubTabTitle?: string;
  section?: string;
  pmMeta?: PmChecklistTabMeta;
}

function formatDraftTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '-';
  const d = new Date(ms);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `Hari ini, ${hh}:${min}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function truncateText(text: string, maxLen = 58): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function resolveDraftMetadata(item: LocalDraftListItem): ResolvedDraftMeta {
  const d = item.data || {};
  switch (item.formKey) {
    case 'activity_logbook': {
      const preview =
        (typeof d.issueText === 'string' && d.issueText) ||
        (typeof d.planningText === 'string' && d.planningText) ||
        (typeof d.detailText === 'string' && d.detailText) ||
        '';
      return {
        item,
        formName: 'Activity (Logbook Shift)',
        detailText: truncateText(preview) || 'Pengisian FR.PMT.43-00 belum selesai',
        icon: 'memo-pad',
        moduleKey: 'act_logbook',
        tabId: 'tab-act-logbook',
        tabTitle: 'Activity (Logbook Shift)',
        defaultSubTabTitle: 'Dashboard Activity',
        section: 'input',
      };
    }
    case 'serah_terima_shift':
      return {
        item,
        formName: 'Serah Terima Shift',
        detailText: 'Catatan serah terima shift belum dikirim',
        icon: 'exchange',
        moduleKey: 'act_logbook',
        tabId: 'tab-act-logbook',
        tabTitle: 'Activity (Logbook Shift)',
        defaultSubTabTitle: 'Dashboard Activity',
        section: 'handover',
      };
    case 'work_order_new': {
      const preview =
        (typeof d.newProblem === 'string' && d.newProblem) ||
        (typeof d.newObjekNonMesin === 'string' && d.newObjekNonMesin) ||
        '';
      return {
        item,
        formName: 'Work Order Baru (FR.PMT.13)',
        detailText: truncateText(preview) || 'Draft pengajuan WO baru',
        icon: 'wrench-simple',
        moduleKey: 'wo_list',
        tabId: 'tab-wo-main',
        tabTitle: 'Work Order (WO)',
        defaultSubTabTitle: 'Daftar Work Order',
        section: 'input',
      };
    }
    case 'pm_checklist': {
      const rawPmMeta =
        d.pmMeta && typeof d.pmMeta === 'object'
          ? (d.pmMeta as Partial<PmChecklistTabMeta>)
          : undefined;
      const execMesin =
        (typeof d.execMesin === 'string' && d.execMesin) ||
        rawPmMeta?.machineName ||
        'Mesin PM';
      const execFreq =
        (typeof d.execFreq === 'string' && d.execFreq) || rawPmMeta?.frekuensi || '';
      const execDate =
        (typeof d.execDate === 'string' && d.execDate) || rawPmMeta?.targetDate || '';
      const execLokasi =
        (typeof d.execLokasi === 'string' && d.execLokasi) || rawPmMeta?.lokasi || '';
      const pmMeta: PmChecklistTabMeta = {
        machineId: rawPmMeta?.machineId || execMesin,
        machineName: execMesin,
        assetCode: rawPmMeta?.assetCode,
        lokasi: execLokasi,
        planId: rawPmMeta?.planId ?? null,
        targetDate: execDate,
        frekuensi: execFreq,
      };
      return {
        item,
        formName: `Checklist PM — ${execMesin}`,
        detailText: [execFreq, execDate].filter(Boolean).join(' • ') || 'Checklist belum selesai',
        icon: 'calendar-check',
        moduleKey: 'pm_checklist',
        tabId: 'tab-pm-schedule',
        tabTitle: `PM ${execMesin}`,
        pmMeta,
      };
    }
    case 'monitoring_suhu': {
      const formValues =
        d.formValues && typeof d.formValues === 'object'
          ? (d.formValues as Record<string, { value?: string; value_text?: string; is_off?: boolean }>)
          : {};
      const filledCount = Object.values(formValues).filter(
        (v) => Boolean(v?.value?.trim()) || Boolean(v?.value_text?.trim()) || Boolean(v?.is_off)
      ).length;
      const ctxParts = item.contextId.split('_S');
      const dateStr = ctxParts[0] || '';
      const shiftStr = ctxParts[1] ? `Shift ${ctxParts[1]}` : '';
      return {
        item,
        formName: 'Monitoring Suhu & Energi',
        detailText:
          [dateStr, shiftStr, filledCount > 0 ? `${filledCount} titik terisi` : '']
            .filter(Boolean)
            .join(' • ') || 'Batch monitoring belum disubmit',
        icon: 'thermometer-half',
        moduleKey: 'suhu_input',
        tabId: 'tab-suhu-input',
        tabTitle: 'Monitoring Suhu & Energi',
        defaultSubTabTitle: 'Input Suhu & Energi',
        section: 'input',
      };
    }
    case 'new_item_pr': {
      const lines = Array.isArray(d.lines) ? d.lines.length : 0;
      const woNo = typeof d.woPmNumber === 'string' && d.woPmNumber ? d.woPmNumber : '';
      return {
        item,
        formName: 'Permintaan Barang Baru',
        detailText:
          [lines > 0 ? `${lines} baris item` : '', woNo].filter(Boolean).join(' • ') ||
          'Form permintaan barang baru',
        icon: 'document',
        moduleKey: 'gdk_new_item_pr',
        tabId: 'tab-gdk-new-item-pr',
        tabTitle: 'Permintaan Barang Baru',
        defaultSubTabTitle: 'Form Barang Baru',
        section: 'input',
      };
    }
    case 'gudang_material_request':
      return {
        item,
        formName: 'Permintaan Barang Gudang',
        detailText:
          truncateText(typeof d.reqNotes === 'string' ? d.reqNotes : '') ||
          'Draft permintaan barang belum diajukan',
        icon: 'clipboard-list-check',
        moduleKey: 'gdk_request',
        tabId: 'tab-gdk-request',
        tabTitle: 'Permintaan & Kalendar',
        section: 'requests',
      };
    case 'gudang_pr_inline':
    case 'gudang_po_create':
    case 'gudang_ro_receive':
      return {
        item,
        formName:
          item.formKey === 'gudang_po_create'
            ? 'Draft Purchase Order (PO)'
            : item.formKey === 'gudang_ro_receive'
            ? 'Draft Receiving Order (RO)'
            : 'Draft Purchase Request (PR)',
        detailText: 'Pengisian dokumen pembelian belum selesai',
        icon: 'shopping-cart',
        moduleKey: 'gdk_purchasing',
        tabId: 'tab-gdk-purchasing',
        tabTitle: 'Pembelian (PR / PO / RO)',
        section: item.formKey === 'gudang_pr_inline' ? 'pr' : 'po_ro',
      };
    case 'gudang_rsv_create':
    case 'gudang_stock_opname':
      return {
        item,
        formName:
          item.formKey === 'gudang_stock_opname' ? 'Draft Stock Opname' : 'Draft Reservasi Stok',
        detailText: 'Isian stok gudang belum disimpan',
        icon: 'package',
        moduleKey: 'gdk_stock',
        tabId: 'tab-gdk-stock',
        tabTitle: 'Inventory & Stok',
        section: item.formKey === 'gudang_stock_opname' ? 'opname' : 'mutations',
      };
    case 'tool_loan_borrow':
    case 'tool_loan_add_tool':
      return {
        item,
        formName:
          item.formKey === 'tool_loan_add_tool'
            ? 'Draft Tambah Alat Kerja'
            : 'Draft Peminjaman Alat',
        detailText: 'Form inventaris alat belum selesai',
        icon: 'tool-box',
        moduleKey: 'tool_loans',
        tabId: 'tab-tool-loans',
        tabTitle: 'Peminjaman Alat',
      };
    case 'master_sparepart':
      return {
        item,
        formName: 'Master Sparepart',
        detailText:
          truncateText(typeof d.part_name === 'string' ? d.part_name : '') ||
          'Form master sparepart',
        icon: 'package',
        moduleKey: 'gdk_sparepart',
        tabId: 'tab-gdk-sparepart',
        tabTitle: '1. Sparepart',
        defaultSubTabTitle: 'Daftar Master Sparepart',
      };
    case 'master_asset':
      return {
        item,
        formName: 'Master Mesin / Aset',
        detailText:
          truncateText(typeof d.asset_name === 'string' ? d.asset_name : '') ||
          'Form kartu mesin belum disimpan',
        icon: 'microchip',
        moduleKey: 'master_asset',
        tabId: 'tab-master-asset',
        tabTitle: '5. Alat / Mesin',
      };
    case 'master_technician':
      return {
        item,
        formName: 'Master Teknisi',
        detailText: 'Form master teknisi belum disimpan',
        icon: 'users',
        moduleKey: 'master_tech',
        tabId: 'tab-master-tech',
        tabTitle: '2. Teknisi & Shift',
      };
    case 'master_building':
      return {
        item,
        formName: 'Master Gedung',
        detailText: 'Form master gedung belum disimpan',
        icon: 'building',
        moduleKey: 'master_areas',
        tabId: 'tab-master-areas',
        tabTitle: '3. Gedung',
      };
    case 'master_room':
      return {
        item,
        formName: 'Master Ruangan / Area',
        detailText: 'Form master ruangan belum disimpan',
        icon: 'apps',
        moduleKey: 'master_rooms',
        tabId: 'tab-master-rooms',
        tabTitle: '4. Ruangan / Area',
      };
    case 'master_tool':
    case 'master_machine_initial':
      return {
        item,
        formName:
          item.formKey === 'master_machine_initial'
            ? 'Master Inisial Mesin'
            : 'Master Alat Kerja MTC',
        detailText: 'Form master data belum disimpan',
        icon: 'microchip',
        moduleKey: 'master_asset',
        tabId: 'tab-master-asset',
        tabTitle: '5. Alat / Mesin',
      };
    case 'master_vendor':
      return {
        item,
        formName: 'Master Vendor',
        detailText: 'Form master vendor belum disimpan',
        icon: 'settings-sliders',
        moduleKey: 'gdk_setting',
        tabId: 'tab-gdk-setting',
        tabTitle: '8. Pengaturan Data',
      };
    default:
      return {
        item,
        formName: `Draft ${item.formKey}`,
        detailText: 'Draft lokal perangkat ini',
        icon: 'document',
        moduleKey: 'dashboard',
        tabId: 'tab-dashboard',
        tabTitle: 'Dashboard',
      };
  }
}

/**
 * Smart Banner Draft Lokal Per-Perangkat:
 * - Membaca seluruh draft lokal di perangkat ini saja (IndexedDB & localStorage) milik user yang login.
 * - Jika 1 draft: klik "Lanjutkan" langsung membuka tab/halaman & memulihkan isiannya.
 * - Jika >1 draft: klik "Lanjutkan" membuka modal ringkas daftar seluruh draft beserta tombol "Lanjutkan" & "×" (Hapus).
 */
export const ShiftDraftBanner: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const openPmChecklistTab = useTabStore((s) => s.openPmChecklistTab);
  const setTabSection = useTabStore((s) => s.setTabSection);
  const setPendingActivitySection = useTabStore((s) => s.setPendingActivitySection);
  const setPendingWoSection = useTabStore((s) => s.setPendingWoSection);
  const setPendingSuhuSection = useTabStore((s) => s.setPendingSuhuSection);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const { canViewModule } = useGranularRbac();

  const [rawDrafts, setRawDrafts] = useState<LocalDraftListItem[]>([]);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const syncNow = () => {
      if (!currentUser) {
        Promise.resolve().then(() => {
          if (active) setRawDrafts([]);
        });
        return;
      }
      void listLocalDraftsForUser(currentUser.id, currentUser.username).then((rows) => {
        if (active) setRawDrafts(rows);
      });
    };

    syncNow();
    window.addEventListener(LOCAL_DRAFTS_CHANGED_EVENT, syncNow);
    window.addEventListener('storage', syncNow);
    return () => {
      active = false;
      window.removeEventListener(LOCAL_DRAFTS_CHANGED_EVENT, syncNow);
      window.removeEventListener('storage', syncNow);
    };
  }, [currentUser]);

  const drafts = useMemo(() => {
    return rawDrafts
      .map(resolveDraftMetadata)
      .filter((d) => canViewModule(d.moduleKey));
  }, [rawDrafts, canViewModule]);

  const effectiveModalOpen = modalOpen && drafts.length > 1;

  const handleResumeDraft = useCallback(
    (draft: ResolvedDraftMeta) => {
      setModalOpen(false);

      if (draft.item.formKey === 'pm_checklist' && draft.pmMeta) {
        openPmChecklistTab(draft.pmMeta);
        return;
      }

      if (draft.item.formKey === 'activity_logbook' || draft.item.formKey === 'serah_terima_shift') {
        setPendingActivitySection({
          view: draft.item.formKey === 'serah_terima_shift' ? 'handover' : 'input',
          nonce: Date.now(),
        });
      } else if (draft.item.formKey === 'work_order_new') {
        setPendingWoSection({ view: 'input', nonce: Date.now() });
      } else if (draft.item.formKey === 'monitoring_suhu') {
        setPendingSuhuSection({ view: 'input', nonce: Date.now() });
      } else if (draft.section) {
        setTabSection(draft.tabId, draft.section);
      }

      openTab({
        id: draft.tabId,
        moduleKey: draft.moduleKey,
        title: draft.tabTitle,
        defaultSubTabTitle: draft.defaultSubTabTitle,
      });
    },
    [
      openPmChecklistTab,
      openTab,
      setPendingActivitySection,
      setPendingSuhuSection,
      setPendingWoSection,
      setTabSection,
    ]
  );

  const handleDeleteDraft = useCallback(
    async (draft: ResolvedDraftMeta) => {
      await clearLocalDraftDirect(draft.item.key);
      showRealtimeToast(`Draft "${draft.formName}" dihapus dari perangkat ini.`, 'info', 2500);
    },
    [showRealtimeToast]
  );

  if (!currentUser || drafts.length === 0) return null;

  const single = drafts.length === 1 ? drafts[0] : null;

  return (
    <>
      <div
        role="region"
        aria-label="Draft lokal belum selesai"
        className="bg-amber-50 dark:bg-amber-500/12 border-b border-amber-300/80 dark:border-amber-500/35 px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 text-xs shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-lg bg-amber-200/80 dark:bg-[#f59e0b]/20 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
            <FlaticonIcon name="disk" variant="sr" size="xs" />
          </span>
          {single ? (
            <p className="text-amber-950 dark:text-amber-100 truncate">
              <strong className="font-semibold">Draft Lokal (1 belum selesai):</strong>{' '}
              <span className="font-medium">{single.formName}</span>
              {single.detailText && (
                <span className="hidden md:inline text-amber-800 dark:text-amber-200/80">
                  {' '}
                  · {single.detailText}
                </span>
              )}
              <span className="hidden sm:inline text-[11px] text-amber-700 dark:text-amber-300/80 ml-1.5 tabular-nums">
                ({formatDraftTimestamp(single.item.savedAt)})
              </span>
            </p>
          ) : (
            <p className="text-amber-950 dark:text-amber-100 truncate">
              <strong className="font-semibold">
                Draft Lokal ({drafts.length} belum selesai di perangkat ini):
              </strong>{' '}
              <span className="hidden sm:inline text-amber-800 dark:text-amber-200/85">
                {drafts
                  .slice(0, 3)
                  .map((d) => d.formName)
                  .join(', ')}
                {drafts.length > 3 ? ` +${drafts.length - 3} lainnya` : ''}
              </span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (single) {
                handleResumeDraft(single);
              } else {
                setModalOpen(true);
              }
            }}
            className="luxury-tactile px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 dark:bg-[#f59e0b] dark:hover:bg-amber-400 text-white dark:text-[#0f172a] font-semibold text-[11px] cursor-pointer inline-flex items-center gap-1.5 shadow-2xs"
          >
            <FlaticonIcon name="play" variant="sr" size="xs" />
            <span>{single ? 'Lanjutkan' : `Lanjutkan (${drafts.length})`}</span>
          </button>

          {single && (
            <button
              type="button"
              title="Hapus draft lokal ini"
              aria-label="Hapus draft lokal"
              onClick={() => void handleDeleteDraft(single)}
              className="w-7 h-7 rounded-lg bg-amber-200/60 hover:bg-red-100 dark:bg-white/[0.06] dark:hover:bg-red-500/20 text-amber-900 hover:text-red-700 dark:text-amber-200 dark:hover:text-red-300 flex items-center justify-center cursor-pointer transition-colors"
            >
              <FlaticonIcon name="cross-small" size="sm" />
            </button>
          )}
        </div>
      </div>

      {/* Modal Daftar Draft Lokal (> 1 draft di perangkat ini) */}
      {effectiveModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Daftar Draft Lokal Perangkat Ini"
            onClick={() => setModalOpen(false)}
            className="fixed inset-0 z-[115] bg-slate-900/45 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-[var(--shadow-luxury-popover)] max-w-lg w-full overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700/70 flex items-center justify-between gap-2 bg-amber-50/70 dark:bg-[#182234]">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                    <FlaticonIcon name="disk" variant="sr" size="sm" />
                  </span>
                  <div>
                    <h3 className="text-xs sm:text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Draft Lokal di Perangkat Ini ({drafts.length})
                    </h3>
                    <p className="text-[11px] text-[#475569] dark:text-slate-400">
                      Pilih form untuk melanjutkan pengisian atau hapus draft yang tidak terpakai.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Tutup daftar draft"
                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  <FlaticonIcon name="cross-small" size="sm" />
                </button>
              </div>

              <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700/60 p-2">
                {drafts.map((d) => (
                  <div
                    key={d.item.key}
                    className="p-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-[#1e293b]/70 flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <span className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-[#1e293b] border border-amber-300/70 dark:border-amber-500/35 text-amber-700 dark:text-[#f59e0b] flex items-center justify-center shrink-0 mt-0.5">
                        <FlaticonIcon name={d.icon} variant="sr" size="sm" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                          {d.formName}
                        </p>
                        <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
                          {d.detailText}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          Terakhir disimpan: {formatDraftTimestamp(d.item.savedAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <TactileButton
                        variant="gold"
                        onClick={() => handleResumeDraft(d)}
                        className="px-3 py-1.5 text-[11px]"
                      >
                        Lanjutkan
                      </TactileButton>
                      <button
                        type="button"
                        title={`Hapus draft ${d.formName}`}
                        aria-label={`Hapus draft ${d.formName}`}
                        onClick={() => void handleDeleteDraft(d)}
                        className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-red-100 dark:bg-[#1e293b] dark:hover:bg-red-500/20 border border-slate-200 dark:border-slate-700/70 text-slate-600 hover:text-red-700 dark:text-slate-300 dark:hover:text-red-300 flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <FlaticonIcon name="cross-small" size="sm" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
