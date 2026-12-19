import React, { useMemo, useState } from 'react';
import {
  CrudAction,
  CrudPerm,
  FULL_CRUD,
  NO_CRUD,
  RBAC_MENU_TREE,
  RbacModuleDef,
  makeSubMenuKey,
} from '../../lib/rbacCatalog';
import { FlaticonIcon } from '../ui/FlaticonIcon';

interface GranularRbacTreeEditorProps {
  /** Snapshot lengkap key -> CrudPerm untuk semua menu & sub-menu */
  value: Record<string, CrudPerm>;
  onChange: (next: Record<string, CrudPerm>) => void;
  /** True untuk Super Admin (Full CRUD permanen tidak dapat diubah) */
  lockedFullAccess?: boolean;
  lockedReason?: string;
  /** Opsional: tombol reset ke default role saat mengedit override per akun */
  onResetToDefault?: () => void;
  hasCustomOverride?: boolean;
  compact?: boolean;
}

const CRUD_COLS: Array<{ key: CrudAction; label: string; short: string }> = [
  { key: 'view', label: 'Lihat', short: 'L' },
  { key: 'create', label: 'Tambah', short: 'T' },
  { key: 'edit', label: 'Edit', short: 'E' },
  { key: 'delete', label: 'Hapus', short: 'H' },
];

function applyCrudToggle(current: CrudPerm, action: CrudAction, checked: boolean): CrudPerm {
  if (action === 'view') {
    if (!checked) return { ...NO_CRUD };
    return { ...current, view: true };
  }
  if (checked) {
    return { ...current, view: true, [action]: true };
  }
  return { ...current, [action]: false };
}

function recomputeModuleFromSubs(
  map: Record<string, CrudPerm>,
  mod: RbacModuleDef
): CrudPerm {
  if (mod.subMenus.length === 0) return map[mod.key] || { ...NO_CRUD };
  const perms = mod.subMenus.map((s) => map[makeSubMenuKey(mod.key, s.id)] || NO_CRUD);
  return {
    view: perms.some((p) => p.view),
    create: perms.some((p) => p.create),
    edit: perms.some((p) => p.edit),
    delete: perms.some((p) => p.delete),
  };
}

export const GranularRbacTreeEditor: React.FC<GranularRbacTreeEditorProps> = ({
  value,
  onChange,
  lockedFullAccess = false,
  lockedReason,
  onResetToDefault,
  hasCustomOverride = false,
  compact = false,
}) => {
  const [search, setSearch] = useState('');
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({
    pm_schedule: true,
    act_logbook: true,
    wo_list: true,
    suhu_input: true,
  });

  const allExpandableKeys = useMemo(
    () =>
      RBAC_MENU_TREE.flatMap((g) => g.modules)
        .filter((m) => m.subMenus.length > 0)
        .map((m) => m.key),
    []
  );

  const toggleExpand = (key: string) => {
    setExpandedModules((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    for (const k of allExpandableKeys) next[k] = true;
    setExpandedModules(next);
  };

  const collapseAll = () => {
    setExpandedModules({});
  };

  const getPerm = (key: string): CrudPerm => {
    if (lockedFullAccess) return FULL_CRUD;
    return value[key] || NO_CRUD;
  };

  const handleToggleSub = (mod: RbacModuleDef, subId: string, action: CrudAction) => {
    if (lockedFullAccess) return;
    const subKey = makeSubMenuKey(mod.key, subId);
    const curr = getPerm(subKey);
    const nextSub = applyCrudToggle(curr, action, !curr[action]);
    const nextMap: Record<string, CrudPerm> = {
      ...value,
      [subKey]: nextSub,
    };
    nextMap[mod.key] = recomputeModuleFromSubs(nextMap, mod);
    onChange(nextMap);
  };

  const handleToggleModuleAction = (mod: RbacModuleDef, action: CrudAction) => {
    if (lockedFullAccess) return;
    const nextMap: Record<string, CrudPerm> = { ...value };

    if (mod.subMenus.length === 0) {
      const curr = getPerm(mod.key);
      nextMap[mod.key] = applyCrudToggle(curr, action, !curr[action]);
      onChange(nextMap);
      return;
    }

    const allChecked = mod.subMenus.every(
      (s) => getPerm(makeSubMenuKey(mod.key, s.id))[action]
    );
    const targetVal = !allChecked;

    for (const s of mod.subMenus) {
      const subKey = makeSubMenuKey(mod.key, s.id);
      nextMap[subKey] = applyCrudToggle(getPerm(subKey), action, targetVal);
    }
    nextMap[mod.key] = recomputeModuleFromSubs(nextMap, mod);
    onChange(nextMap);
  };

  const handleSelectAllModule = (mod: RbacModuleDef) => {
    if (lockedFullAccess) return;
    const nextMap: Record<string, CrudPerm> = { ...value };

    const isAllFull =
      mod.subMenus.length === 0
        ? (() => {
            const p = getPerm(mod.key);
            return p.view && p.create && p.edit && p.delete;
          })()
        : mod.subMenus.every((s) => {
            const p = getPerm(makeSubMenuKey(mod.key, s.id));
            return p.view && p.create && p.edit && p.delete;
          });

    const target = isAllFull ? { ...NO_CRUD } : { ...FULL_CRUD };
    nextMap[mod.key] = { ...target };
    for (const s of mod.subMenus) {
      nextMap[makeSubMenuKey(mod.key, s.id)] = { ...target };
    }
    onChange(nextMap);
  };

  const filteredTree = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return RBAC_MENU_TREE;
    return RBAC_MENU_TREE.map((grp) => {
      const groupMatch = grp.label.toLowerCase().includes(q);
      const modules = grp.modules
        .map((mod) => {
          const modMatch = mod.label.toLowerCase().includes(q) || groupMatch;
          const matchingSubs = mod.subMenus.filter((s) =>
            s.label.toLowerCase().includes(q)
          );
          if (modMatch) return mod;
          if (matchingSubs.length > 0) return { ...mod, subMenus: matchingSubs };
          return null;
        })
        .filter((m): m is RbacModuleDef => m !== null);
      return { ...grp, modules };
    }).filter((g) => g.modules.length > 0);
  }, [search]);

  return (
    <div className="space-y-3">
      {lockedFullAccess && (
        <div className="rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300">
          <FlaticonIcon name="shield-check" variant="sr" size="sm" className="text-amber-700 dark:text-amber-300 shrink-0" />
          <span>
            {lockedReason ||
              'Super Admin selalu memiliki akses penuh (Full CRUD) pada seluruh menu & sub-menu secara permanen dan tidak dapat terkunci.'}
          </span>
        </div>
      )}

      {/* Toolbar Pencarian & Kontrol Tree */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <FlaticonIcon
            name="search"
            size="sm"
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari menu utama atau sub-menu (mis. Preventive, Outstanding, History)..."
            className="luxury-input w-full pl-8 pr-3 py-1.5 rounded-xl text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={expandAll}
            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-slate-700/60 text-[11px] font-medium text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
          >
            Buka Semua
          </button>
          <button
            type="button"
            onClick={collapseAll}
            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-slate-700/60 text-[11px] font-medium text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
          >
            Ciutkan
          </button>
          {onResetToDefault && !lockedFullAccess && (
            <button
              type="button"
              onClick={onResetToDefault}
              disabled={!hasCustomOverride}
              className="px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              Reset ke Default Role
            </button>
          )}
        </div>
      </div>

      {/* Tabel Tree / Accordion RBAC */}
      <div
        className={`rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] overflow-hidden ${
          compact ? 'max-h-[430px] overflow-y-auto' : ''
        }`}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[640px]">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#182336] border-b border-slate-200 dark:border-slate-700/60">
              <tr className="text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-slate-400">
                <th className="py-2.5 px-3.5">Menu Utama &amp; Sub-Menu</th>
                {CRUD_COLS.map((c) => (
                  <th key={c.key} className="py-2.5 px-2 text-center w-20">
                    {c.label}
                  </th>
                ))}
                <th className="py-2.5 px-3 text-right w-28">Aksi Cepat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
              {filteredTree.map((grp) => (
                <React.Fragment key={grp.id}>
                  {/* Group Header Row */}
                  <tr className="bg-slate-100/80 dark:bg-[#1e293b]/80">
                    <td colSpan={6} className="py-2 px-3.5">
                      <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        <FlaticonIcon name={grp.icon} variant="sr" size="xs" />
                        <span>{grp.label}</span>
                      </div>
                    </td>
                  </tr>

                  {grp.modules.map((mod) => {
                    const hasSubs = mod.subMenus.length > 0;
                    const isExpanded = search.trim().length > 0 || Boolean(expandedModules[mod.key]);
                    const modPerm = hasSubs
                      ? recomputeModuleFromSubs(
                          lockedFullAccess
                            ? Object.fromEntries(
                                mod.subMenus.map((s) => [makeSubMenuKey(mod.key, s.id), FULL_CRUD])
                              )
                            : value,
                          mod
                        )
                      : getPerm(mod.key);

                    const activeSubCount = hasSubs
                      ? mod.subMenus.filter((s) => getPerm(makeSubMenuKey(mod.key, s.id)).view)
                          .length
                      : modPerm.view
                      ? 1
                      : 0;

                    const isAllFull = hasSubs
                      ? mod.subMenus.every((s) => {
                          const p = getPerm(makeSubMenuKey(mod.key, s.id));
                          return p.view && p.create && p.edit && p.delete;
                        })
                      : modPerm.view && modPerm.create && modPerm.edit && modPerm.delete;

                    return (
                      <React.Fragment key={mod.key}>
                        {/* Main Module Row */}
                        <tr className="bg-white dark:bg-[#152033] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors">
                          <td className="py-2.5 px-3.5">
                            <div className="flex items-center gap-2">
                              {hasSubs ? (
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(mod.key)}
                                  aria-label={isExpanded ? 'Ciutkan sub-menu' : 'Buka sub-menu'}
                                  className="w-6 h-6 rounded-lg bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-700/60 flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer shrink-0"
                                >
                                  <FlaticonIcon
                                    name={isExpanded ? 'angle-small-down' : 'angle-small-right'}
                                    size="xs"
                                  />
                                </button>
                              ) : (
                                <span className="w-6 h-6 inline-flex items-center justify-center text-slate-400 dark:text-slate-500 shrink-0">
                                  •
                                </span>
                              )}
                              <FlaticonIcon
                                name={mod.icon}
                                variant="sr"
                                size="sm"
                                className={modPerm.view ? 'text-amber-700 dark:text-amber-300' : 'text-slate-400 dark:text-slate-500'}
                              />
                              <button
                                type="button"
                                onClick={() => hasSubs && toggleExpand(mod.key)}
                                className={`text-left font-semibold ${
                                  modPerm.view ? 'text-[#0f172a] dark:text-[#f8fafc]' : 'text-slate-500 dark:text-slate-400'
                                } ${hasSubs ? 'cursor-pointer hover:text-amber-900 dark:hover:text-amber-200' : 'cursor-default'}`}
                              >
                                {mod.label}
                              </button>
                              {hasSubs && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums border ${
                                    activeSubCount > 0
                                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                                      : 'bg-slate-100/80 dark:bg-white/[0.05] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {activeSubCount}/{mod.subMenus.length}
                                </span>
                              )}
                            </div>
                          </td>

                          {CRUD_COLS.map((col) => {
                            const checkedAll = hasSubs
                              ? mod.subMenus.every(
                                  (s) => getPerm(makeSubMenuKey(mod.key, s.id))[col.key]
                                )
                              : modPerm[col.key];
                            const checkedSome =
                              hasSubs &&
                              !checkedAll &&
                              mod.subMenus.some(
                                (s) => getPerm(makeSubMenuKey(mod.key, s.id))[col.key]
                              );

                            return (
                              <td key={col.key} className="py-2.5 px-2 text-center">
                                <button
                                  type="button"
                                  disabled={lockedFullAccess}
                                  onClick={() => handleToggleModuleAction(mod, col.key)}
                                  title={`${col.label} — ${mod.label}`}
                                  className={`w-7 h-7 rounded-lg border text-[11px] font-bold inline-flex items-center justify-center transition-colors ${
                                    lockedFullAccess
                                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 cursor-not-allowed opacity-85'
                                      : checkedAll
                                        ? 'bg-amber-100 dark:bg-[#f59e0b]/20 border-amber-500/65 text-amber-800 dark:text-amber-300 cursor-pointer hover:bg-amber-200/70 dark:hover:bg-[#f59e0b]/25'
                                        : checkedSome
                                          ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400/50 text-amber-800 dark:text-amber-300 cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-500/25'
                                          : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-400 dark:text-slate-500 cursor-pointer hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-600 dark:hover:text-slate-300'
                                  }`}
                                >
                                  {checkedAll ? (
                                    <FlaticonIcon name="check" size="xs" />
                                  ) : checkedSome ? (
                                    <span className="w-2.5 h-0.5 rounded-full bg-current" />
                                  ) : null}
                                </button>
                              </td>
                            );
                          })}

                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              disabled={lockedFullAccess}
                              onClick={() => handleSelectAllModule(mod)}
                              className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
                                lockedFullAccess
                                  ? 'bg-slate-100/80 dark:bg-white/[0.05] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                                  : isAllFull
                                  ? 'bg-red-50 dark:bg-red-500/15 border-red-500/30 text-red-700 dark:text-red-300 hover:bg-red-500/20 cursor-pointer'
                                  : 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 hover:bg-[#D4AF37]/22 cursor-pointer'
                              }`}
                            >
                              {isAllFull ? 'Kosongkan' : 'Pilih Semua'}
                            </button>
                          </td>
                        </tr>

                        {/* Second Sub-Menu Child Rows */}
                        {hasSubs &&
                          isExpanded &&
                          mod.subMenus.map((sub, idx) => {
                            const subKey = makeSubMenuKey(mod.key, sub.id);
                            const perm = getPerm(subKey);
                            const isLast = idx === mod.subMenus.length - 1;
                            return (
                              <tr
                                key={subKey}
                                className="bg-slate-50 dark:bg-[#0b1220] hover:bg-slate-100/80 dark:hover:bg-white/[0.02] transition-colors"
                              >
                                <td className="py-2 pl-11 pr-3.5">
                                  <div className="flex items-center gap-2">
                                    <span className="text-slate-400 dark:text-slate-500 font-mono text-[11px] select-none">
                                      {isLast ? '└─' : '├─'}
                                    </span>
                                    <span
                                      className={`text-xs ${
                                        perm.view
                                          ? 'text-slate-900 dark:text-[#E2E8F0] font-medium'
                                          : 'text-slate-500 dark:text-slate-400 line-through decoration-white/15'
                                      }`}
                                    >
                                      {sub.label}
                                    </span>
                                  </div>
                                </td>

                                {CRUD_COLS.map((col) => {
                                  const checked = perm[col.key];
                                  return (
                                    <td key={col.key} className="py-2 px-2 text-center">
                                      <button
                                        type="button"
                                        disabled={lockedFullAccess}
                                        onClick={() => handleToggleSub(mod, sub.id, col.key)}
                                        title={`${col.label} — ${mod.label} › ${sub.label}`}
                                        className={`w-6 h-6 rounded-md border text-[11px] font-bold inline-flex items-center justify-center transition-colors ${
                                          lockedFullAccess
                                            ? 'bg-emerald-500/18 border-emerald-400/45 text-emerald-700 dark:text-emerald-300 cursor-not-allowed opacity-85'
                                            : checked
                                            ? col.key === 'delete'
                                              ? 'bg-red-50 dark:bg-red-500/15 border-red-400/55 text-red-700 dark:text-red-300 cursor-pointer'
                                              : col.key === 'view'
                                              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400/55 text-emerald-700 dark:text-emerald-300 cursor-pointer'
                                              : 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 cursor-pointer'
                                            : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-slate-400 dark:text-slate-500 cursor-pointer hover:border-slate-300 dark:hover:border-slate-600'
                                        }`}
                                      >
                                        {checked ? <FlaticonIcon name="check" size="xs" /> : null}
                                      </button>
                                    </td>
                                  );
                                })}

                                <td className="py-2 px-3 text-right">
                                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                    {[
                                      perm.view ? 'L' : '',
                                      perm.create ? 'T' : '',
                                      perm.edit ? 'E' : '',
                                      perm.delete ? 'H' : '',
                                    ]
                                      .filter(Boolean)
                                      .join('·') || 'Off'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                      </React.Fragment>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Legenda ringkas */}
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#475569] dark:text-slate-400">
        <span>
          <strong className="text-emerald-700 dark:text-emerald-300">Lihat</strong> = Tampil di Navigasi / Sub-Menu
        </span>
        <span>·</span>
        <span>
          <strong className="text-amber-800 dark:text-amber-300">Tambah / Edit</strong> = Tombol Input &amp; Ubah Data
        </span>
        <span>·</span>
        <span>
          <strong className="text-red-700 dark:text-red-300">Hapus</strong> = Aksi Hapus Data
        </span>
      </div>
    </div>
  );
};
