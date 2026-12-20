import React, { useMemo, useState } from 'react';
import {
  usePmHistories,
  usePmPlans,
  useWorkOrdersV4,
} from '../../../hooks/useMaintenanceQueries';
import { DraggableModal } from '../../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { SearchableSelect } from '../../../components/ui/SearchableSelect';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { naturalCompare } from '../../../utils/pmNaturalSort';

export interface WoPmSelection {
  refType: 'WO' | 'PM';
  refWoId: string | null;
  refPmPlanId: string | null;
  refPmHistoryId: string | null;
  woPmNumber: string;
  assetId: string | null;
  machineName: string;
}

interface UnifiedWoPmRow {
  key: string;
  refType: 'WO' | 'PM';
  code: string;
  machineName: string;
  location: string;
  status: string;
  subtitle: string;
  dateSort: number;
  dateLabel: string;
  refWoId: string | null;
  refPmPlanId: string | null;
  refPmHistoryId: string | null;
  assetId: string | null;
}

type SortKey = 'date_desc' | 'code_asc' | 'code_desc' | 'machine_asc' | 'machine_desc' | 'type_asc';

interface WoPmPickerModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (sel: WoPmSelection) => void;
}

export const WoPmPickerModal: React.FC<WoPmPickerModalProps> = ({ open, onClose, onSelect }) => {
  const { data: workOrders = [], isLoading: loadingWo } = useWorkOrdersV4();
  const { data: pmPlans = [], isLoading: loadingPmPlans } = usePmPlans();
  const { data: pmHistories = [], isLoading: loadingPmHist } = usePmHistories();

  const [typeFilter, setTypeFilter] = useState<'ALL' | 'WO' | 'PM'>('ALL');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('date_desc');

  const rows = useMemo<UnifiedWoPmRow[]>(() => {
    const combined: UnifiedWoPmRow[] = [];

    for (const wo of workOrders) {
      const machineName =
        wo.master_assets?.asset_name || wo.objek_non_mesin || wo.master_assets?.asset_code || '-';
      combined.push({
        key: `wo-${wo.id}`,
        refType: 'WO',
        code: wo.wo_number,
        machineName,
        location: wo.lokasi_wo || wo.master_assets?.lokasi || wo.master_assets?.facility || '-',
        status: wo.status,
        subtitle: wo.problem_description || '-',
        dateSort: new Date(wo.created_at || 0).getTime(),
        dateLabel: wo.created_at ? wo.created_at.slice(0, 10) : '-',
        refWoId: wo.id,
        refPmPlanId: null,
        refPmHistoryId: null,
        assetId: wo.asset_id,
      });
    }

    for (const pm of pmHistories) {
      combined.push({
        key: `pmh-${pm.id}`,
        refType: 'PM',
        code: pm.history_code,
        machineName: pm.mesin || '-',
        location: pm.lokasi || '-',
        status: pm.hasil || pm.status || 'PM',
        subtitle: `${pm.frekuensi || 'PM'}${pm.catatan ? ` · ${pm.catatan}` : ''}`,
        dateSort: new Date(pm.tanggal || pm.created_at || 0).getTime(),
        dateLabel: pm.tanggal || (pm.created_at ? pm.created_at.slice(0, 10) : '-'),
        refWoId: null,
        refPmPlanId: pm.plan_id,
        refPmHistoryId: pm.id,
        assetId: pm.asset_id,
      });
    }

    for (const plan of pmPlans) {
      if (!plan.is_active) continue;
      combined.push({
        key: `pmp-${plan.id}`,
        refType: 'PM',
        code: plan.plan_code,
        machineName: plan.mesin || '-',
        location: plan.lokasi || '-',
        status: `Jadwal ${plan.frekuensi}`,
        subtitle: plan.catatan || `Jadwal PM ${plan.frekuensi}`,
        dateSort: new Date(plan.updated_at || 0).getTime(),
        dateLabel: plan.mulai_plan || '-',
        refWoId: null,
        refPmPlanId: plan.id,
        refPmHistoryId: null,
        assetId: plan.asset_id,
      });
    }

    return combined;
  }, [workOrders, pmHistories, pmPlans]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (typeFilter !== 'ALL' && r.refType !== typeFilter) return false;
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.machineName.toLowerCase().includes(q) ||
        r.location.toLowerCase().includes(q) ||
        r.subtitle.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'code_asc':
          return naturalCompare(a.code, b.code);
        case 'code_desc':
          return naturalCompare(b.code, a.code);
        case 'machine_asc':
          return naturalCompare(a.machineName, b.machineName);
        case 'machine_desc':
          return naturalCompare(b.machineName, a.machineName);
        case 'type_asc':
          return naturalCompare(a.refType, b.refType) || b.dateSort - a.dateSort;
        case 'date_desc':
        default:
          return b.dateSort - a.dateSort;
      }
    });
  }, [rows, typeFilter, search, sortBy]);

  const loading = loadingWo || loadingPmPlans || loadingPmHist;

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title="Pilih Nomor WO / PM Aktif"
      icon="search"
      size="xl"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-white dark:bg-[#152033] p-1 rounded-xl border border-slate-200 dark:border-slate-700/60">
            {(['ALL', 'WO', 'PM'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  typeFilter === t
                    ? 'bg-[#f59e0b] text-[#0B0D12]'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                {t === 'ALL' ? 'Semua' : t === 'WO' ? 'Work Order (WO)' : 'Preventive (PM)'}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[200px]">
            <FlaticonIcon
              name="search"
              size="xs"
              className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari No. WO / PM, nama mesin, area"
              className="luxury-input w-full pl-8 pr-3 py-2 rounded-xl text-xs"
            />
          </div>

          <SearchableSelect
            value={sortBy}
            onChange={(val) => setSortBy(val as SortKey)}
            className="luxury-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="date_desc">Urut: Terbaru</option>
            <option value="code_asc">Urut: Nomor (A-Z)</option>
            <option value="code_desc">Urut: Nomor (Z-A)</option>
            <option value="machine_asc">Urut: Mesin (A-Z)</option>
            <option value="machine_desc">Urut: Mesin (Z-A)</option>
            <option value="type_asc">Urut: Tipe (PM / WO)</option>
          </SearchableSelect>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden bg-white dark:bg-[#152033]">
          <div className="max-h-[420px] overflow-y-auto lenis-scroller">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                <tr>
                  <th className="px-3 py-2 font-semibold w-16">Tipe</th>
                  <th className="px-3 py-2 font-semibold w-40">No. WO / PM</th>
                  <th className="px-3 py-2 font-semibold">Mesin / Unit</th>
                  <th className="px-3 py-2 font-semibold">Lokasi</th>
                  <th className="px-3 py-2 font-semibold w-24">Tanggal</th>
                  <th className="px-3 py-2 font-semibold w-28">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      Memuat data WO &amp; PM...
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      Data WO / PM tidak ditemukan.
                    </td>
                  </tr>
                ) : (
                  filteredRows.slice(0, 150).map((row) => (
                    <tr
                      key={row.key}
                      onClick={() => {
                        onSelect({
                          refType: row.refType,
                          refWoId: row.refWoId,
                          refPmPlanId: row.refPmPlanId,
                          refPmHistoryId: row.refPmHistoryId,
                          woPmNumber: row.code,
                          assetId: row.assetId,
                          machineName: row.machineName,
                        });
                        onClose();
                      }}
                      className="hover:bg-[#D4AF37]/10 cursor-pointer transition-colors"
                    >
                      <td className="px-3 py-2">
                        <StatusBadge
                          tone={row.refType === 'WO' ? 'waspada' : 'info'}
                          label={row.refType}
                        />
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap">
                        {row.code}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-[#0f172a] dark:text-[#f8fafc] truncate max-w-[240px]">
                          {row.machineName}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[240px]">
                          {row.subtitle}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[#475569] dark:text-slate-400 truncate max-w-[140px]">
                        {row.location}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#475569] dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {row.dateLabel}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {row.status}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </DraggableModal>
  );
};
