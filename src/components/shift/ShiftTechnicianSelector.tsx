import React from 'react';
import {
  useShiftSessionStore,
  type ShiftActiveTechnician,
} from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper } from '../../lib/rbac';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { SearchableSelect } from '../ui/SearchableSelect';

interface ShiftTechnicianSelectorSingleProps {
  mode: 'single';
  label: string;
  value: string;
  onChange: (technicianId: string, tech?: ShiftActiveTechnician) => void;
  required?: boolean;
  disabled?: boolean;
  helperText?: string;
  allowAdminAllFallback?: boolean;
  placeholder?: string;
}

interface ShiftTechnicianSelectorMultiProps {
  mode: 'multi';
  label: string;
  value: string[];
  onChange: (technicianIds: string[], techs: ShiftActiveTechnician[]) => void;
  required?: boolean;
  disabled?: boolean;
  helperText?: string;
  allowAdminAllFallback?: boolean;
}

export type ShiftTechnicianSelectorProps =
  | ShiftTechnicianSelectorSingleProps
  | ShiftTechnicianSelectorMultiProps;

export const ShiftTechnicianSelector: React.FC<ShiftTechnicianSelectorProps> = (props) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const isAdmin = isAdminOrSuper(currentUser?.role);

  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const openTeamModal = useShiftSessionStore((s) => s.openTeamModal);

  const options =
    activeTechnicians.length > 0
      ? activeTechnicians
      : isAdmin && props.allowAdminAllFallback !== false
      ? allMasterTechnicians
      : [];

  const isUsingAdminFallback = activeTechnicians.length === 0 && isAdmin && options.length > 0;

  if (props.mode === 'single') {
    const selectedId = props.value;
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
            {props.label} {props.required ? <span className="text-red-600 dark:text-red-400">*</span> : null}
          </label>
          <button
            type="button"
            onClick={() => openTeamModal(true)}
            className="text-[10px] font-semibold text-sky-700 dark:text-[#38bdf8] hover:underline cursor-pointer"
          >
            {activeTechnicians.length > 0 ? 'Edit Tim Shift' : 'Tetapkan Tim Shift'}
          </button>
        </div>

        <SearchableSelect
          value={selectedId}
          disabled={props.disabled}
          onChange={(val) => {
            const found = options.find((t) => t.id === val);
            props.onChange(val, found);
          }}
          className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
        >
          <option value="">
            {props.placeholder ||
              (options.length > 0
                ? `-- Pilih PIC (${activeShiftCode || 'Shift Aktif'}) --`
                : '-- Tim Shift belum ditetapkan --')}
          </option>
          {options.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nama} ({t.jabatan || t.divisi})
            </option>
          ))}
        </SearchableSelect>

        {props.helperText && (
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{props.helperText}</p>
        )}
        {isUsingAdminFallback && (
          <p className="text-[10px] text-amber-700 dark:text-[#f59e0b]">
            Mode Admin: menampilkan seluruh Master Teknisi karena tim shift belum diisi.
          </p>
        )}
      </div>
    );
  }

  // mode === 'multi'
  const selectedIds = props.value;
  const allIds = options.map((t) => t.id);
  const isAllSelected = allIds.length > 0 && allIds.every((id) => selectedIds.includes(id));

  const handleToggleAll = () => {
    if (props.disabled || options.length === 0) return;
    if (isAllSelected) {
      props.onChange([], []);
    } else {
      props.onChange(allIds, options);
    }
  };

  const handleToggleOne = (tech: ShiftActiveTechnician) => {
    if (props.disabled) return;
    const exists = selectedIds.includes(tech.id);
    const nextIds = exists
      ? selectedIds.filter((id) => id !== tech.id)
      : [...selectedIds, tech.id];
    const nextTechs = options.filter((t) => nextIds.includes(t.id));
    props.onChange(nextIds, nextTechs);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
          {props.label} {props.required ? <span className="text-red-600 dark:text-red-400">*</span> : null}
          <span className="ml-1.5 text-[10px] font-mono text-amber-700 dark:text-[#f59e0b] tabular-nums">
            ({selectedIds.length}/{options.length})
          </span>
        </label>

        <div className="flex items-center gap-2">
          {options.length > 0 && (
            <button
              type="button"
              disabled={props.disabled}
              onClick={handleToggleAll}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                isAllSelected
                  ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/70 dark:border-[#f59e0b]/50 text-amber-700 dark:text-[#f59e0b]'
                  : 'bg-slate-50 dark:bg-[#0f172a] border-sky-300 dark:border-[#38bdf8]/45 text-sky-700 dark:text-[#38bdf8] hover:bg-[#38bdf8]/10'
              }`}
            >
              {isAllSelected ? 'Batal Pilih Semua' : 'Pilih Semua Tim Shift'}
            </button>
          )}
          <button
            type="button"
            onClick={() => openTeamModal(true)}
            className="text-[10px] font-semibold text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white underline cursor-pointer"
          >
            Edit Tim
          </button>
        </div>
      </div>

      {options.length === 0 ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
          <span>Belum ada teknisi berjaga yang dipilih pada shift aktif.</span>
          <button
            type="button"
            onClick={() => openTeamModal(true)}
            className="px-2.5 py-1 rounded-lg bg-[#f59e0b] text-[#0f172a] font-bold text-[11px] cursor-pointer shrink-0"
          >
            Pilih Tim Shift
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
          {options.map((t) => {
            const checked = selectedIds.includes(t.id);
            return (
              <button
                key={t.id}
                type="button"
                disabled={props.disabled}
                onClick={() => handleToggleOne(t)}
                className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 cursor-pointer text-left transition-colors ${
                  checked
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/70 dark:border-[#f59e0b]/50 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="min-w-0">
                  <span className="font-medium block truncate">{t.nama}</span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                    {t.jabatan || t.divisi}
                  </span>
                </div>
                <FlaticonIcon
                  name={checked ? 'check-circle' : 'circle'}
                  variant={checked ? 'sr' : 'rr'}
                  size="sm"
                  className={checked ? 'text-amber-700 dark:text-[#f59e0b] shrink-0' : 'text-slate-400 dark:text-slate-500 shrink-0'}
                />
              </button>
            );
          })}
        </div>
      )}

      {props.helperText && (
        <p className="text-[10px] text-slate-500 dark:text-slate-400">{props.helperText}</p>
      )}
    </div>
  );
};
