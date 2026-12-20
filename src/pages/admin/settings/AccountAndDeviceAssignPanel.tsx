import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase, getErrorMessage } from '../../../lib/supabase';
import { isAdminOrSuper, isSuperAdmin } from '../../../lib/rbac';
import { useTabStore, type UserRole } from '../../../stores/useTabStore';
import {
  useAllUserAllowedDevices,
  useRegisteredDevices,
  useSetUserAllowedDevices,
} from '../../../hooks/useShiftSecurityQueries';
import {
  useAppRoles,
  useUpdateAppRole,
  type AppRoleRecord,
} from '../../../hooks/useSystemAndNotifQueries';
import {
  buildEditableAccessSnapshot,
  type CrudPerm,
  type GranularAccessMap,
} from '../../../lib/rbacCatalog';
import { GranularRbacTreeEditor } from '../../../components/rbac/GranularRbacTreeEditor';
import { formatWibDateTimeLabel } from '../../../utils/deviceAndLocationGuard';
import { DraggableModal } from '../../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { TactileButton } from '../../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { SearchableSelect } from '../../../components/ui/SearchableSelect';
import { SkeletonTableRows } from '../../../components/ui/SkeletonShimmer';
import { PmSortableTh } from '../../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../../utils/pmNaturalSort';

interface ManagedUserRow {
  id: string;
  auth_user_id: string | null;
  username: string;
  full_name: string;
  role: UserRole;
  department: string;
  approval_department: 'Facility' | 'Machine' | 'Global';
  jabatan: string;
  is_active: boolean;
  locked_until: string | null;
  menu_access: GranularAccessMap;
}

const ALL_ROLE_OPTIONS: Array<{ value: UserRole; label: string }> = [
  { value: 'teknisi', label: 'Teknisi' },
  { value: 'admin', label: 'Admin' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'manager', label: 'Manager' },
  { value: 'direksi', label: 'Direksi' },
  { value: 'super_admin', label: 'Super Admin' },
  { value: 'operator', label: 'Operator' },
  { value: 'koordinator', label: 'Koordinator MTC' },
  { value: 'head_dept', label: 'Head Dept' },
  { value: 'plant_manager', label: 'Plant Manager' },
  { value: 'admin_wh', label: 'Admin Gudang / WH' },
  { value: 'admin_produksi', label: 'Admin Produksi' },
  { value: 'admin_qc', label: 'Admin QC' },
  { value: 'viewer', label: 'Viewer (Read-Only)' },
];

export const AccountAndDeviceAssignPanel: React.FC = () => {
  const qc = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const canView = isAdminOrSuper(currentUser?.role);
  const isSA = isSuperAdmin(currentUser?.role);

  const [subView, setSubView] = useState<'accounts' | 'matrix'>('accounts');
  const [users, setUsers] = useState<ManagedUserRow[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [search, setSearch] = useState('');

  // Add Account Modal
  const [addOpen, setAddOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('teknisi');
  const [newDept, setNewDept] = useState('Maintenance');
  const [newAppDept, setNewAppDept] = useState<'Facility' | 'Machine' | 'Global'>('Global');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);

  // Detail / Edit Account + Device Assignment Drawer
  const [activeUser, setActiveUser] = useState<ManagedUserRow | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('teknisi');
  const [editDept, setEditDept] = useState('');
  const [editAppDept, setEditAppDept] = useState<'Facility' | 'Machine' | 'Global'>('Global');
  const [editActive, setEditActive] = useState(true);
  const [assignedDeviceIds, setAssignedDeviceIds] = useState<string[]>([]);
  const [draggedDeviceId, setDraggedDeviceId] = useState<string | null>(null);
  const [editUserAccessDraft, setEditUserAccessDraft] = useState<Record<string, CrudPerm> | null>(
    null
  );
  const [editUserAccessReset, setEditUserAccessReset] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<ManagedUserRow | null>(null);
  const [resetPwVal, setResetPwVal] = useState('');
  const [resettingPw, setResettingPw] = useState(false);

  // Role Matrix (Granular Tree/Accordion)
  const { data: appRoles = [] } = useAppRoles();
  const updateRoleMut = useUpdateAppRole();
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [roleMatrixDraft, setRoleMatrixDraft] = useState<Record<string, CrudPerm> | null>(null);
  const [matrixMsg, setMatrixMsg] = useState<string | null>(null);

  // Devices & Assignments
  const { data: allDevices = [] } = useRegisteredDevices(canView);
  const { data: allAssignments = [] } = useAllUserAllowedDevices(canView);
  const setUserDevicesMut = useSetUserAllowedDevices();

  const approvedDevices = useMemo(
    () => allDevices.filter((d) => d.status === 'APPROVED'),
    [allDevices]
  );

  const assignmentCountByAuthId = useMemo(() => {
    const map: Record<string, number> = {};
    allAssignments.forEach((a) => {
      map[a.user_id] = (map[a.user_id] || 0) + 1;
    });
    return map;
  }, [allAssignments]);

  const fetchUsers = useCallback(async () => {
    if (!canView) return;
    setLoadingUsers(true);
    const { data, error } = await supabase
      .from('users')
      .select(
        'id, auth_user_id, username, full_name, role, department, approval_department, jabatan, is_active, locked_until, menu_access'
      )
      .order('created_at', { ascending: true });

    if (error) {
      alert('Gagal memuat daftar akun: ' + error.message);
    } else {
      setUsers(
        ((data || []) as Array<Record<string, unknown>>).map((r) => ({
          id: String(r.id),
          auth_user_id: r.auth_user_id ? String(r.auth_user_id) : null,
          username: String(r.username || ''),
          full_name: String(r.full_name || ''),
          role: (r.role || 'teknisi') as UserRole,
          department: String(r.department || 'Maintenance'),
          approval_department: (r.approval_department || 'Global') as
            | 'Facility'
            | 'Machine'
            | 'Global',
          jabatan: String(r.jabatan || ''),
          is_active: r.is_active !== false,
          locked_until: (r.locked_until as string | null) ?? null,
          menu_access:
            r.menu_access && typeof r.menu_access === 'object'
              ? (r.menu_access as GranularAccessMap)
              : {},
        }))
      );
    }
    setLoadingUsers(false);
  }, [canView]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const openDetailDrawer = (u: ManagedUserRow) => {
    setActiveUser(u);
    setEditFullName(u.full_name);
    setEditRole(u.role);
    setEditDept(u.department);
    setEditAppDept(u.approval_department);
    setEditActive(u.is_active);
    setEditUserAccessDraft(null);
    setEditUserAccessReset(false);
    const currentAssigned = u.auth_user_id
      ? allAssignments.filter((a) => a.user_id === u.auth_user_id).map((a) => a.device_id)
      : [];
    setAssignedDeviceIds(currentAssigned);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canView) return;
    if (!newUsername.trim() || !newFullName.trim() || newPassword.length < 6) {
      alert('Username, nama lengkap, dan password minimal 6 karakter wajib diisi.');
      return;
    }
    if (newRole === 'super_admin' && !isSA) {
      alert('Hanya Super Admin yang dapat membuat akun Super Admin.');
      return;
    }

    setCreating(true);
    try {
      const { data: createdId, error } = await supabase.rpc('admin_create_user', {
        p_username: newUsername.trim().toLowerCase(),
        p_full_name: newFullName.trim(),
        p_role: newRole,
        p_department: newAppDept !== 'Global' ? newAppDept : newDept.trim() || 'Maintenance',
        p_password: newPassword,
      });
      if (error) throw error;

      if (createdId && newDept.trim()) {
        await supabase
          .from('users')
          .update({
            department: newDept.trim(),
            approval_department: newAppDept,
          })
          .eq('id', createdId);
      }

      setAddOpen(false);
      setNewUsername('');
      setNewFullName('');
      setNewPassword('');
      await fetchUsers();
      qc.invalidateQueries({ queryKey: ['technicians'] });
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menambahkan akun.'));
    } finally {
      setCreating(false);
    }
  };

  const handleSaveDetailAndDevices = async () => {
    if (!activeUser) return;
    if (activeUser.role === 'super_admin' && !isSA) {
      alert('Hanya Super Admin yang dapat mengubah akun Super Admin.');
      return;
    }
    if (editRole === 'super_admin' && !isSA) {
      alert('Hanya Super Admin yang dapat menetapkan role Super Admin.');
      return;
    }
    if (
      activeUser.id === currentUser?.id &&
      (!editActive || (activeUser.role === 'super_admin' && editRole !== 'super_admin'))
    ) {
      alert('Tidak dapat menonaktifkan atau menurunkan role akun Anda sendiri.');
      return;
    }

    setSavingAccount(true);
    try {
      const { error } = await supabase
        .from('users')
        .update({
          full_name: editFullName.trim() || activeUser.full_name,
          role: editRole,
          department: editDept.trim() || 'Maintenance',
          approval_department: editAppDept,
          is_active: editActive,
        })
        .eq('id', activeUser.id);
      if (error) throw error;

      if (isSA && activeUser.auth_user_id) {
        await setUserDevicesMut.mutateAsync({
          auth_user_id: activeUser.auth_user_id,
          device_ids: assignedDeviceIds,
        });
      }

      if (editRole !== 'super_admin' && (editUserAccessDraft !== null || editUserAccessReset)) {
        const nextMenuAccess: GranularAccessMap = editUserAccessReset
          ? {}
          : editUserAccessDraft || {};
        const { error: rpcErr } = await supabase.rpc('admin_update_user_menu_access', {
          p_user_id: activeUser.id,
          p_menu_access: nextMenuAccess,
        });
        if (rpcErr) {
          // Fallback bila RPC migrasi baru belum diterapkan
          const { error: updErr } = await supabase
            .from('users')
            .update({ menu_access: nextMenuAccess })
            .eq('id', activeUser.id);
          if (updErr) throw updErr;
        }
      }

      await fetchUsers();
      qc.invalidateQueries({ queryKey: ['technicians'] });
      qc.invalidateQueries({ queryKey: ['my_effective_permissions'] });
      setActiveUser(null);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menyimpan detail akun & assignment perangkat.'));
    } finally {
      setSavingAccount(false);
    }
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPwVal.length < 6) {
      alert('Password baru minimal 6 karakter.');
      return;
    }
    setResettingPw(true);
    try {
      const { error } = await supabase.rpc('admin_reset_user_password', {
        p_user_id: resetTarget.id,
        p_new_password: resetPwVal,
      });
      if (error) throw error;
      alert(`Password untuk @${resetTarget.username} berhasil direset.`);
      setResetTarget(null);
      setResetPwVal('');
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal mereset password.'));
    } finally {
      setResettingPw(false);
    }
  };

  // Drag & Drop + Multi-Checklist Handlers (100% Sinkron)
  const addDeviceAssignment = (deviceId: string) => {
    setAssignedDeviceIds((prev) => (prev.includes(deviceId) ? prev : [...prev, deviceId]));
  };
  const removeDeviceAssignment = (deviceId: string) => {
    setAssignedDeviceIds((prev) => prev.filter((id) => id !== deviceId));
  };
  const toggleDeviceChecklist = (deviceId: string) => {
    setAssignedDeviceIds((prev) =>
      prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId]
    );
  };

  const availablePoolDevices = approvedDevices.filter(
    (d) => !assignedDeviceIds.includes(d.id)
  );
  const assignedPoolDevices = approvedDevices.filter((d) =>
    assignedDeviceIds.includes(d.id)
  );

  const selectedRole: AppRoleRecord | null =
    appRoles.find((r) => r.id === selectedRoleId) ?? appRoles[0] ?? null;

  const activeRoleSnapshot = useMemo<Record<string, CrudPerm>>(() => {
    if (!selectedRole) return {};
    if (roleMatrixDraft) return roleMatrixDraft;
    return buildEditableAccessSnapshot(selectedRole.role_key, selectedRole.default_menu_access);
  }, [selectedRole, roleMatrixDraft]);

  const activeUserRoleDefaults = useMemo(() => {
    const roleRec = appRoles.find((r) => r.role_key === editRole);
    return roleRec?.default_menu_access || {};
  }, [appRoles, editRole]);

  const activeUserAccessSnapshot = useMemo<Record<string, CrudPerm>>(() => {
    if (!activeUser) return {};
    if (editUserAccessDraft) return editUserAccessDraft;
    const baseUserOverride = editUserAccessReset ? {} : activeUser.menu_access;
    return buildEditableAccessSnapshot(editRole, activeUserRoleDefaults, baseUserOverride);
  }, [activeUser, editRole, activeUserRoleDefaults, editUserAccessDraft, editUserAccessReset]);

  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [sortState, setSortState] = useState<
    TableSortState<'account' | 'role' | 'device' | 'status'> | null
  >(null);

  const handleSort = (
    key: 'account' | 'role' | 'device' | 'status',
    dir?: SortDirection
  ) => {
    setSortState((prev) => toggleSortState(prev, key, dir));
  };

  const uniqueRoles = useMemo(
    () => Array.from(new Set(users.map((u) => u.role))).sort(),
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter === 'active' && !u.is_active) return false;
      if (statusFilter === 'inactive' && u.is_active) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.full_name.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q)
      );
    });
    if (!sortState) return list;
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'account') {
        cmp = naturalCompare(`${a.full_name} ${a.username}`, `${b.full_name} ${b.username}`);
      } else if (sortState.key === 'role') {
        cmp = naturalCompare(`${a.role} ${a.department}`, `${b.role} ${b.department}`);
      } else if (sortState.key === 'device') {
        const devA =
          a.role === 'teknisi'
            ? a.auth_user_id
              ? assignmentCountByAuthId[a.auth_user_id] || 0
              : 0
            : 999999;
        const devB =
          b.role === 'teknisi'
            ? b.auth_user_id
              ? assignmentCountByAuthId[b.auth_user_id] || 0
              : 0
            : 999999;
        cmp = naturalCompare(devA, devB);
      } else if (sortState.key === 'status') {
        cmp = naturalCompare(a.is_active ? 'Aktif' : 'Nonaktif', b.is_active ? 'Aktif' : 'Nonaktif');
      }
      return applySortDirection(cmp, sortState.dir);
    });
  }, [users, search, roleFilter, statusFilter, sortState, assignmentCountByAuthId]);

  if (!canView) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300">
        Akses ditolak. Manajemen Akun hanya untuk Admin &amp; Super Admin.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-[#38bdf8]">
            Sub-Menu 2 · Akun &amp; Binding Perangkat
          </span>
          <h2 className="text-lg font-bold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Manajemen Akun &amp; Assignment Perangkat
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Kelola akun pengguna, reset password, serta hubungkan akun ke perangkat APPROVED via Drag &amp; Drop atau Multi-Checklist.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-1">
            <button
              type="button"
              onClick={() => setSubView('accounts')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                subView === 'accounts'
                  ? 'bg-[#f59e0b] text-[#0f172a]'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
              }`}
            >
              Daftar Akun ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setSubView('matrix')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                subView === 'matrix'
                  ? 'bg-[#f59e0b] text-[#0f172a]'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
              }`}
            >
              Hak Akses Role (RBAC)
            </button>
          </div>

          <TactileButton
            variant="gold"
            onClick={() => setAddOpen(true)}
            icon="user-add"
            iconVariant="sr"
            className="px-4 py-2 text-xs font-bold"
          >
            Add Akun
          </TactileButton>
        </div>
      </div>

      {subView === 'accounts' && (
        <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative w-full sm:w-72">
                <FlaticonIcon
                  name="search"
                  size="sm"
                  className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari username, nama, role, departemen..."
                  className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                />
              </div>
              <SearchableSelect
                value={roleFilter}
                onChange={(val) => setRoleFilter(val as 'all' | UserRole)}
                className="luxury-input px-3 py-2 rounded-xl text-xs"
              >
                <option value="all">Semua Role</option>
                {uniqueRoles.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </SearchableSelect>
              <SearchableSelect
                value={statusFilter}
                onChange={(val) => setStatusFilter(val as 'all' | 'active' | 'inactive')}
                className="luxury-input px-3 py-2 rounded-xl text-xs"
              >
                <option value="all">Semua Status</option>
                <option value="active">Aktif</option>
                <option value="inactive">Nonaktif</option>
              </SearchableSelect>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Perangkat APPROVED tersedia dari Sub-Menu 1:{' '}
              <strong className="text-amber-700 dark:text-[#f59e0b]">{approvedDevices.length} unit</strong>
            </p>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0f172a] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 uppercase text-[11px]">
                  <PmSortableTh
                    label="Akun"
                    sortKey="account"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                  <PmSortableTh
                    label="Role & Departemen"
                    sortKey="role"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                  <PmSortableTh
                    label="Perangkat Diizinkan"
                    sortKey="device"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                  <PmSortableTh
                    label="Status"
                    sortKey="status"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                {loadingUsers ? (
                  <SkeletonTableRows rows={5} columns={5} />
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-[#475569] dark:text-slate-400">
                      Tidak ada akun sesuai pencarian.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const assignedCnt = u.auth_user_id
                      ? assignmentCountByAuthId[u.auth_user_id] || 0
                      : 0;
                    const lockedOutForAdmin = u.role === 'super_admin' && !isSA;
                    return (
                      <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                        <td className="py-3 px-4">
                          <p className="font-bold text-[#0f172a] dark:text-[#f8fafc]">{u.full_name}</p>
                          <p className="font-mono text-[11px] text-sky-700 dark:text-[#38bdf8]">@{u.username}</p>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge
                              tone={u.role === 'super_admin' ? 'gold' : 'normal'}
                              label={u.role}
                            />
                            <span className="text-[11px] text-[#475569] dark:text-slate-400">{u.department}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {u.role === 'teknisi' ? (
                            assignedCnt > 0 ? (
                              <StatusBadge
                                tone="gold"
                                icon="microchip"
                                label={`${assignedCnt} Perangkat Khusus`}
                              />
                            ) : (
                              <span className="text-[11px] text-[#475569] dark:text-slate-400">
                                Semua Perangkat APPROVED
                              </span>
                            )
                          ) : (
                            <span className="text-[11px] text-sky-700 dark:text-[#38bdf8]">
                              Bypass (Bebas Perangkat)
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge
                            tone={u.is_active ? 'normal' : 'kritis'}
                            dot
                            label={u.is_active ? 'Aktif' : 'Nonaktif'}
                          />
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                          <TactileButton
                            variant="obsidian"
                            disabled={lockedOutForAdmin}
                            onClick={() => openDetailDrawer(u)}
                            icon="eye"
                            className="px-3 py-1.5 text-[11px]"
                          >
                            Detail / Edit &amp; Device
                          </TactileButton>
                          <TactileButton
                            variant="secondary"
                            disabled={lockedOutForAdmin}
                            onClick={() => {
                              setResetTarget(u);
                              setResetPwVal('');
                            }}
                            icon="key"
                            className="px-2.5 py-1.5 text-[11px]"
                          >
                            Reset PW
                          </TactileButton>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MATRIKS HAK AKSES ROLE GRANULAR (ADMIN & SUPER ADMIN) */}
      {subView === 'matrix' && canView && (
        <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc]">
                Hak Akses Granular per Menu &amp; Sub-Menu (CRUD)
              </h3>
              <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5">
                Expand setiap menu utama untuk mengatur hak akses Lihat, Tambah, Edit, dan Hapus hingga level sub-menu.
              </p>
            </div>
            {selectedRole && selectedRole.role_key !== 'super_admin' && (
              <TactileButton
                variant="gold"
                disabled={updateRoleMut.isPending}
                onClick={async () => {
                  setMatrixMsg(null);
                  try {
                    await updateRoleMut.mutateAsync({
                      id: selectedRole.id,
                      nama_role: selectedRole.nama_role,
                      deskripsi: selectedRole.deskripsi,
                      default_menu_access: activeRoleSnapshot,
                    });
                    setRoleMatrixDraft(null);
                    setMatrixMsg(
                      `Hak akses granular (Menu & Sub-Menu) untuk "${selectedRole.nama_role}" berhasil disimpan & aktif real-time.`
                    );
                  } catch (err) {
                    alert(getErrorMessage(err, 'Gagal menyimpan matriks hak akses role.'));
                  }
                }}
                icon="disk"
                iconVariant="sr"
                className="px-4 py-2 text-xs font-bold"
              >
                {updateRoleMut.isPending ? 'Menyimpan...' : 'Simpan Hak Akses Role'}
              </TactileButton>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {appRoles.map((r) => {
              const active = selectedRole?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setSelectedRoleId(r.id);
                    setRoleMatrixDraft(null);
                    setMatrixMsg(null);
                  }}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                    active
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-50 dark:bg-[#0f172a] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                  }`}
                >
                  {r.nama_role}
                </button>
              );
            })}
          </div>

          {matrixMsg && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              {matrixMsg}
            </div>
          )}

          {selectedRole && (
            <GranularRbacTreeEditor
              value={activeRoleSnapshot}
              onChange={(next) => {
                setRoleMatrixDraft(next);
                setMatrixMsg(null);
              }}
              lockedFullAccess={selectedRole.role_key === 'super_admin'}
            />
          )}
        </div>
      )}

      {/* MODAL ADD AKUN BARU */}
      <DraggableModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Tambah Akun Pengguna Baru"
        icon="user-add"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setAddOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={creating}
              onClick={(e) => void handleCreateAccount(e as unknown as React.FormEvent)}
              icon="check-circle"
              iconVariant="sr"
              className="px-5 py-2 text-xs font-bold"
            >
              {creating ? 'Membuat Akun...' : 'Buat Akun'}
            </TactileButton>
          </>
        }
      >
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Username *
            </label>
            <input
              required
              type="text"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="Contoh: budi.teknisi"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Nama Lengkap *
            </label>
            <input
              required
              type="text"
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="Nama lengkap user"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Role *</label>
              <SearchableSelect
                value={newRole}
                onChange={(val) => setNewRole(val as UserRole)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {ALL_ROLE_OPTIONS.filter((r) => isSA || r.value !== 'super_admin').map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Departemen
              </label>
              <input
                type="text"
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Jalur Approval
            </label>
            <SearchableSelect
              value={newAppDept}
              onChange={(val) =>
                setNewAppDept(val as 'Facility' | 'Machine' | 'Global')
              }
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              <option value="Global">Global</option>
              <option value="Machine">Machine</option>
              <option value="Facility">Facility</option>
            </SearchableSelect>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Password Awal (Min. 6 Karakter) *
            </label>
            <input
              required
              minLength={6}
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
        </form>
      </DraggableModal>

      {/* MODAL DETAIL / EDIT AKUN + ASSIGNMENT PERANGKAT (TAB: PROFIL | PERANGKAT) */}
      <DraggableModal
        open={Boolean(activeUser)}
        onClose={() => setActiveUser(null)}
        title={activeUser ? `Detail & Edit Akun · ${activeUser.full_name}` : ''}
        icon="users"
        size="lg"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setActiveUser(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={savingAccount}
              onClick={() => void handleSaveDetailAndDevices()}
              icon="disk"
              iconVariant="sr"
              className="px-5 py-2 text-xs font-bold"
            >
              {savingAccount ? 'Menyimpan...' : 'Simpan Perubahan Akun & Perangkat'}
            </TactileButton>
          </>
        }
        tabs={
          activeUser
            ? [
                {
                  id: 'profil',
                  label: 'Profil Akun & Role',
                  icon: 'user',
                  content: (
                    <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-[#38bdf8]">
                        1. Profil Akun &amp; Role
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                            Nama Lengkap
                          </label>
                          <input
                            type="text"
                            value={editFullName}
                            onChange={(e) => setEditFullName(e.target.value)}
                            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                            Role
                          </label>
                          <SearchableSelect
                            value={editRole}
                            onChange={(val) => setEditRole(val as UserRole)}
                            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                          >
                            {ALL_ROLE_OPTIONS.filter((r) => isSA || r.value !== 'super_admin').map((r) => (
                              <option key={r.value} value={r.value}>
                                {r.label}
                              </option>
                            ))}
                          </SearchableSelect>
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                            Departemen
                          </label>
                          <input
                            type="text"
                            value={editDept}
                            onChange={(e) => setEditDept(e.target.value)}
                            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                          />
                        </div>
                        <div className="flex items-end gap-3">
                          <div className="flex-1">
                            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                              Jalur Approval
                            </label>
                            <SearchableSelect
                              value={editAppDept}
                              onChange={(val) =>
                                setEditAppDept(val as 'Facility' | 'Machine' | 'Global')
                              }
                              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                            >
                              <option value="Global">Global</option>
                              <option value="Machine">Machine</option>
                              <option value="Facility">Facility</option>
                            </SearchableSelect>
                          </div>
                          <label className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editActive}
                              onChange={(e) => setEditActive(e.target.checked)}
                            />
                            <span>Akun Aktif</span>
                          </label>
                        </div>
                      </div>
                    </div>
                  ),
                },
                {
                  id: 'devices',
                  label: `Assignment Perangkat (${assignedDeviceIds.length})`,
                  icon: 'smartphone',
                  content: (
            <div className="rounded-2xl bg-white dark:bg-[#152033] border border-amber-400/70 dark:border-[#f59e0b]/50 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-[#f59e0b]">
                    2. Assignment Perangkat ke Akun (Drag &amp; Drop + Multi-Checklist)
                  </h3>
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5">
                    {assignedDeviceIds.length > 0
                      ? `Akun ini terkunci hanya pada ${assignedDeviceIds.length} perangkat terpilih di bawah.`
                      : 'Jika kosong (0 dipilih), akun Teknisi menggunakan fallback semua perangkat APPROVED.'}
                  </p>
                </div>
                {isSA && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAssignedDeviceIds(approvedDevices.map((d) => d.id))}
                      className="px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-[#38bdf8]/15 border border-sky-300 dark:border-[#38bdf8]/45 text-sky-700 dark:text-[#38bdf8] text-[11px] font-semibold cursor-pointer"
                    >
                      Pilih Semua
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssignedDeviceIds([])}
                      className="px-2.5 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 text-[11px] font-semibold cursor-pointer"
                    >
                      Hapus Semua
                    </button>
                  </div>
                )}
              </div>

              {!activeUser.auth_user_id && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  Akun ini belum memiliki tautan auth_user_id di Supabase Auth.
                </div>
              )}

              {!isSA && (
                <div className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 px-3 py-2 text-[11px] text-[#475569] dark:text-slate-400">
                  Hanya Super Admin yang dapat mengubah assignment perangkat akun.
                </div>
              )}

              {/* Cara 1: Click & Drag (2 Kolom Sinkron) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Kolom Kiri: Perangkat Tersedia */}
                <div
                  onDragOver={(e) => {
                    if (isSA) e.preventDefault();
                  }}
                  onDrop={() => {
                    if (isSA && draggedDeviceId) {
                      removeDeviceAssignment(draggedDeviceId);
                      setDraggedDeviceId(null);
                    }
                  }}
                  className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-3 space-y-2 min-h-40"
                >
                  <p className="text-[11px] font-bold text-[#475569] dark:text-slate-400 flex items-center justify-between">
                    <span>Perangkat Tersedia ({availablePoolDevices.length})</span>
                    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                      Tarik ke kanan -&gt;
                    </span>
                  </p>
                  {availablePoolDevices.length === 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 py-6 text-center">
                      Semua perangkat APPROVED sudah diizinkan.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {availablePoolDevices.map((dev) => (
                        <div
                          key={dev.id}
                          draggable={isSA}
                          onDragStart={() => setDraggedDeviceId(dev.id)}
                          onDragEnd={() => setDraggedDeviceId(null)}
                          className={`rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#152033] p-2.5 flex items-center justify-between gap-2 ${
                            isSA ? 'cursor-grab active:cursor-grabbing hover:border-[#38bdf8]/50' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                              {dev.device_label || '(Tanpa Label)'}
                            </p>
                            <p className="font-mono text-[10px] text-sky-700 dark:text-[#38bdf8] truncate">
                              {dev.device_token}
                            </p>
                          </div>
                          {isSA && (
                            <button
                              type="button"
                              onClick={() => addDeviceAssignment(dev.id)}
                              className="px-2 py-1 rounded-md bg-sky-50 dark:bg-[#38bdf8]/15 text-sky-700 dark:text-[#38bdf8] text-[10px] font-semibold cursor-pointer shrink-0"
                            >
                              + Tambah
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Kolom Kanan: Zona Drop Perangkat Diizinkan */}
                <div
                  onDragOver={(e) => {
                    if (isSA) e.preventDefault();
                  }}
                  onDrop={() => {
                    if (isSA && draggedDeviceId) {
                      addDeviceAssignment(draggedDeviceId);
                      setDraggedDeviceId(null);
                    }
                  }}
                  className={`rounded-xl border-2 border-dashed p-3 space-y-2 min-h-40 transition-colors ${
                    draggedDeviceId
                      ? 'border-[#f59e0b] bg-amber-50 dark:bg-[#f59e0b]/15'
                      : 'border-amber-400/70 dark:border-[#f59e0b]/50 bg-slate-50 dark:bg-[#0f172a]'
                  }`}
                >
                  <p className="text-[11px] font-bold text-amber-700 dark:text-[#f59e0b] flex items-center justify-between">
                    <span>Perangkat Diizinkan untuk Akun Ini ({assignedPoolDevices.length})</span>
                    <span className="text-[10px] font-normal text-[#475569] dark:text-slate-400">
                      Drop Zone
                    </span>
                  </p>
                  {assignedPoolDevices.length === 0 ? (
                    <p className="text-[11px] text-[#475569] dark:text-slate-400 py-6 text-center">
                      Seret &amp; lepaskan kartu perangkat ke sini atau centang checklist di bawah.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {assignedPoolDevices.map((dev) => (
                        <div
                          key={dev.id}
                          draggable={isSA}
                          onDragStart={() => setDraggedDeviceId(dev.id)}
                          onDragEnd={() => setDraggedDeviceId(null)}
                          className="rounded-lg border border-amber-400/70 dark:border-[#f59e0b]/50 bg-slate-100 dark:bg-[#1e293b] p-2.5 flex items-center justify-between gap-2 cursor-grab"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-amber-700 dark:text-[#f59e0b] truncate">
                              {dev.device_label || '(Tanpa Label)'}
                            </p>
                            <p className="font-mono text-[10px] text-slate-700 dark:text-slate-300 truncate">
                              {dev.device_token} · Terdaftar{' '}
                              {dev.approved_at ? formatWibDateTimeLabel(dev.approved_at) : '-'}
                            </p>
                          </div>
                          {isSA && (
                            <button
                              type="button"
                              onClick={() => removeDeviceAssignment(dev.id)}
                              className="px-2 py-1 rounded-md bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 text-[10px] font-semibold cursor-pointer shrink-0"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Cara 2: Multi-Checklist Sinkron */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60 space-y-2">
                <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Multi-Checklist Perangkat APPROVED (Sinkron dengan Drag &amp; Drop):
                </p>
                {approvedDevices.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Belum ada perangkat berstatus APPROVED di Sub-Menu 1.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                    {approvedDevices.map((dev) => {
                      const checked = assignedDeviceIds.includes(dev.id);
                      return (
                        <label
                          key={dev.id}
                          className={`p-2.5 rounded-xl border text-xs flex items-center gap-2.5 cursor-pointer ${
                            checked
                              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/70 dark:border-[#f59e0b]/50 text-amber-950 dark:text-white'
                              : 'bg-slate-50 dark:bg-[#0f172a] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={!isSA}
                            checked={checked}
                            onChange={() => toggleDeviceChecklist(dev.id)}
                          />
                          <div className="min-w-0">
                            <span className="font-semibold block truncate">
                              {dev.device_label || '(Tanpa Label)'}
                            </span>
                            <span className="font-mono text-[10px] text-sky-700 dark:text-[#38bdf8] block truncate">
                              {dev.device_token}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
                  ),
                },
                {
                  id: 'rbac',
                  label: `Hak Akses Menu${
                    !editUserAccessReset &&
                    (editUserAccessDraft !== null ||
                      Object.keys(activeUser.menu_access || {}).length > 0)
                      ? ' • Custom'
                      : ''
                  }`,
                  icon: 'shield-check',
                  content: (
                    <div className="space-y-3">
                      <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-3.5 py-2.5 text-[11px] text-[#475569] dark:text-slate-400">
                        Atur pengecualian hak akses khusus untuk akun{' '}
                        <strong className="text-[#0f172a] dark:text-[#f8fafc]">@{activeUser.username}</strong> (role:{' '}
                        <strong className="text-amber-800 dark:text-amber-300">{editRole}</strong>). Bila tidak diubah,
                        akun otomatis mengikuti default role-nya.
                      </div>
                      <GranularRbacTreeEditor
                        compact
                        value={activeUserAccessSnapshot}
                        onChange={(next) => {
                          setEditUserAccessDraft(next);
                          setEditUserAccessReset(false);
                        }}
                        lockedFullAccess={editRole === 'super_admin'}
                        hasCustomOverride={
                          !editUserAccessReset &&
                          (editUserAccessDraft !== null ||
                            Object.keys(activeUser.menu_access || {}).length > 0)
                        }
                        onResetToDefault={() => {
                          setEditUserAccessDraft(null);
                          setEditUserAccessReset(true);
                        }}
                      />
                    </div>
                  ),
                },
              ]
            : undefined
        }
      />

      {/* MODAL RESET PASSWORD */}
      <DraggableModal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `Reset Password · @${resetTarget.username}` : ''}
        icon="key"
        size="sm"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setResetTarget(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={resettingPw}
              onClick={(e) => void handleConfirmResetPassword(e as unknown as React.FormEvent)}
              icon="key"
              iconVariant="sr"
              className="px-4 py-2 text-xs font-bold"
            >
              {resettingPw ? 'Mereset...' : 'Simpan Password Baru'}
            </TactileButton>
          </>
        }
      >
        <form onSubmit={handleConfirmResetPassword} className="space-y-3">
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block">
            Password Baru (Minimal 6 karakter)
          </label>
          <input
            required
            minLength={6}
            type="password"
            value={resetPwVal}
            onChange={(e) => setResetPwVal(e.target.value)}
            placeholder="Masukkan password baru..."
            className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
          />
        </form>
      </DraggableModal>
    </div>
  );
};
