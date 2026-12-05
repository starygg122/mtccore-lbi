import React, { useState, useEffect, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { canManageUsers } from '../../lib/rbac';
import { UserRole, useTabStore } from '../../stores/useTabStore';
import {
  useAppRoles,
  useUpdateAppRole,
  type AppRoleRecord,
} from '../../hooks/useSystemAndNotifQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SkeletonTableRows } from '../../components/ui/SkeletonShimmer';

interface UserRow {
  id: string;
  username: string;
  full_name: string;
  role: UserRole;
  department: string;
  approval_department: 'Facility' | 'Machine' | 'Global';
  jabatan: string;
  menu_access: Record<string, string>;
  is_active: boolean;
  locked_until: string | null;
}

const ALL_ROLES: Array<{ value: UserRole; label: string }> = [
  { value: 'super_admin', label: 'Super Admin' },
  { value: 'admin', label: 'Admin MTC' },
  { value: 'teknisi', label: 'Teknisi' },
  { value: 'operator', label: 'Operator' },
  { value: 'koordinator', label: 'Koordinator MTC' },
  { value: 'head_dept', label: 'Head Dept' },
  { value: 'plant_manager', label: 'Plant Manager' },
  { value: 'admin_wh', label: 'Admin Gudang / WH' },
  { value: 'admin_produksi', label: 'Admin Produksi' },
  { value: 'admin_qc', label: 'Admin QC' },
  { value: 'manager', label: 'Manager (Read-Only)' },
  { value: 'viewer', label: 'Viewer (Read-Only)' },
];

const MATRIX_MODULES: Array<{ key: string; label: string }> = [
  { key: 'dashboard', label: 'Dashboard Utama' },
  { key: 'wo_list', label: 'Work Order (WO)' },
  { key: 'act_logbook', label: 'Activity FR.PMT.43' },
  { key: 'pm_schedule', label: 'Preventive PM' },
  { key: 'suhu_input', label: 'Monitoring Suhu' },
  { key: 'lbi_layout', label: 'Layout LBI' },
  { key: 'lbi_cad', label: 'Edit Web-CAD' },
  { key: 'gdk_purchasing', label: 'Gudangku PR/PO/RO' },
  { key: 'gdk_stock', label: 'Inventory & Opname' },
  { key: 'master_asset', label: 'Master Database' },
  { key: 'notif_center', label: 'Pusat Notifikasi' },
  { key: 'sys_users', label: 'Sistem & Backup' },
];

const PERM_FLAGS = ['L', 'T', 'E', 'H'] as const;

function togglePermChar(current: string, flag: (typeof PERM_FLAGS)[number]): string {
  const set = new Set((current || '').toUpperCase().split('').filter(Boolean));
  if (set.has(flag)) set.delete(flag);
  else set.add(flag);
  return PERM_FLAGS.filter((f) => set.has(f)).join('');
}

export const UserManagementModule: React.FC = () => {
  const { currentUser } = useTabStore();
  const isAuthorized = canManageUsers(currentUser?.role);
  const queryClient = useQueryClient();

  const { data: appRoles = [], isLoading: loadingRoles } = useAppRoles();
  const updateRoleMut = useUpdateAppRole();

  const [secView, setSecView] = useState<'users' | 'matrix'>('users');
  const [secCollapsed, setSecCollapsed] = useState(false);

  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('teknisi');
  const [newDept, setNewDept] = useState('Maintenance');
  const [newApprovalDept, setNewApprovalDept] = useState<'Facility' | 'Machine' | 'Global'>('Global');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);

  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [roleMatrixDraft, setRoleMatrixDraft] = useState<Record<string, string> | null>(null);
  const [matrixSavedMsg, setMatrixSavedMsg] = useState<string | null>(null);

  const selectedRole: AppRoleRecord | null =
    appRoles.find((r) => r.id === selectedRoleId) ?? appRoles[0] ?? null;
  const activeRoleMatrix = roleMatrixDraft ?? selectedRole?.default_menu_access ?? {};

  const [editingUserAccess, setEditingUserAccess] = useState<UserRow | null>(null);
  const [userAccessDraft, setUserAccessDraft] = useState<Record<string, string>>({});

  const fetchUsers = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    const { data, error } = await supabase
      .from('users')
      .select(
        'id, username, full_name, role, department, approval_department, jabatan, menu_access, is_active, locked_until'
      )
      .order('created_at', { ascending: true });
    if (error) {
      alert('Gagal memuat daftar user: ' + error.message);
    } else {
      const normalized = ((data || []) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        username: String(row.username || ''),
        full_name: String(row.full_name || ''),
        role: (row.role || 'teknisi') as UserRole,
        department: String(row.department || 'Maintenance'),
        approval_department: (row.approval_department || 'Global') as 'Facility' | 'Machine' | 'Global',
        jabatan: String(row.jabatan || ''),
        menu_access:
          row.menu_access && typeof row.menu_access === 'object'
            ? (row.menu_access as Record<string, string>)
            : {},
        is_active: row.is_active !== false,
        locked_until: (row.locked_until as string | null) ?? null,
      }));
      setUsers(normalized);
    }
    setLoading(false);
  }, [isAuthorized]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return fetchUsers();
    });
    return () => {
      active = false;
    };
  }, [fetchUsers]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized) return;
    if (!newUsername.trim() || !newFullName.trim() || newPassword.length < 6) {
      alert('Username, nama lengkap, dan password minimal 6 karakter wajib diisi.');
      return;
    }
    setCreating(true);

    const { data: createdId, error } = await supabase.rpc('admin_create_user', {
      p_username: newUsername.trim().toLowerCase(),
      p_full_name: newFullName.trim(),
      p_role: newRole,
      p_department: newApprovalDept !== 'Global' ? newApprovalDept : newDept.trim() || 'Maintenance',
      p_password: newPassword,
    });

    if (!error && createdId && newDept.trim()) {
      await supabase
        .from('users')
        .update({
          department: newDept.trim(),
          approval_department: newApprovalDept,
        })
        .eq('id', createdId);
    }

    setCreating(false);

    if (error) {
      alert('Gagal membuat akun: ' + error.message);
    } else {
      setNewUsername('');
      setNewFullName('');
      setNewPassword('');
      fetchUsers();
      queryClient.invalidateQueries({ queryKey: ['technicians'] });
    }
  };

  const handleUpdateField = async (id: string, patch: Partial<UserRow>) => {
    if (!isAuthorized) return;
    if (
      id === currentUser?.id &&
      (patch.is_active === false || (patch.role && patch.role !== 'super_admin'))
    ) {
      alert('Tidak dapat menonaktifkan atau menurunkan role akun Super Admin yang sedang aktif.');
      return;
    }
    const { error } = await supabase.from('users').update(patch).eq('id', id);
    if (error) {
      alert('Gagal update user: ' + error.message);
    } else {
      fetchUsers();
      queryClient.invalidateQueries({ queryKey: ['technicians'] });
    }
  };

  const handleResetPassword = async (u: UserRow) => {
    if (!isAuthorized) return;
    const pw = window.prompt(`Masukkan password baru untuk ${u.full_name} (@${u.username}):`, '');
    if (!pw || pw.length < 6) {
      if (pw !== null) alert('Password minimal 6 karakter.');
      return;
    }
    const { error } = await supabase.rpc('admin_reset_user_password', {
      p_user_id: u.id,
      p_new_password: pw,
    });
    if (error) alert('Gagal reset password: ' + error.message);
    else alert(`Password ${u.username} berhasil direset.`);
  };

  const handleSaveRoleMatrix = async () => {
    if (!selectedRole) return;
    setMatrixSavedMsg(null);
    try {
      await updateRoleMut.mutateAsync({
        id: selectedRole.id,
        nama_role: selectedRole.nama_role,
        deskripsi: selectedRole.deskripsi,
        default_menu_access: activeRoleMatrix,
      });
      setRoleMatrixDraft(null);
      setMatrixSavedMsg(`Matriks hak akses L-T-E-H untuk role "${selectedRole.nama_role}" berhasil disimpan.`);
    } catch (err: unknown) {
      setMatrixSavedMsg(err instanceof Error ? err.message : 'Gagal menyimpan matriks role.');
    }
  };

  const handleSaveUserMenuOverride = async () => {
    if (!editingUserAccess) return;
    await handleUpdateField(editingUserAccess.id, { menu_access: userAccessDraft });
    setEditingUserAccess(null);
  };

  if (!isAuthorized) {
    return (
      <div className="p-6">
        <div className="bg-[#0E1117] rounded-2xl border border-red-500/35 p-6 text-xs text-[#FCA5A5] font-medium">
          Akses ditolak. Modul Manajemen Pengguna &amp; Matriks Role hanya untuk Super Admin.
        </div>
      </div>
    );
  }

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.username.toLowerCase().includes(q) ||
      u.full_name.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q) ||
      u.department.toLowerCase().includes(q)
    );
  });

  const secItems: SecBarItem[] = [
    {
      id: 'users',
      label: 'Daftar Pengguna',
      description: 'Akun, role & reset password',
      icon: 'users',
      badge: users.length,
      badgeTone: 'gold',
    },
    {
      id: 'matrix',
      label: 'Matriks Hak Akses',
      description: 'Granular L-T-E-H per role',
      icon: 'shield-check',
      badge: appRoles.length,
      badgeTone: 'normal',
    },
  ];

  return (
    <div className="w-full px-4 sm:px-6 py-5 pb-20">
      <div className="flex flex-col lg:flex-row items-start gap-5">
        <SecondarySidebar
          title="Pengguna & Role"
          subtitle="RBAC & Otorisasi"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => setSecView(id as 'users' | 'matrix')}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
          layoutIdPrefix="sys-users-secbar"
          className="w-full lg:w-auto"
        />

        <div className="flex-1 min-w-0 w-full space-y-5">
          {secView === 'users' && (
            <>
              <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#E8C670]">Sistem Administrasi</p>
                  <h1 className="text-xl font-semibold text-[#F8FAFC] mt-0.5">
                    List Pengguna &amp; Role (12 Peran RBAC)
                  </h1>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    Akun ber-role Super Admin memiliki kontrol sistem penuh dan otomatis dikecualikan dari seluruh daftar teknisi lapangan.
                  </p>
                </div>
                <div className="relative w-full sm:w-64">
                  <FlaticonIcon
                    name="search"
                    size="sm"
                    className="text-[#71717A] absolute left-3 top-2.5 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari username, nama, role"
                    className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                  />
                </div>
              </div>

              {/* Form Tambah User Baru */}
              <form
                onSubmit={handleCreateUser}
                className="bg-[#0E1117] p-5 rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-7 gap-3 items-end"
              >
                <div>
                  <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">Username</label>
                  <input
                    required
                    type="text"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="tek.dimas"
                    className="luxury-input w-full p-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <div className="xl:col-span-2">
                  <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">Nama Lengkap</label>
                  <input
                    required
                    type="text"
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    placeholder="Dimas Pratama"
                    className="luxury-input w-full p-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">Role</label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="luxury-input w-full p-2 rounded-xl text-xs"
                  >
                    {ALL_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">Dept / Approval</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={newDept}
                      onChange={(e) => setNewDept(e.target.value)}
                      placeholder="Maintenance"
                      className="luxury-input w-full p-2 rounded-xl text-xs"
                    />
                    <select
                      value={newApprovalDept}
                      onChange={(e) =>
                        setNewApprovalDept(e.target.value as 'Facility' | 'Machine' | 'Global')
                      }
                      className="luxury-input w-full p-2 rounded-xl text-xs"
                    >
                      <option value="Global">Global</option>
                      <option value="Facility">Facility</option>
                      <option value="Machine">Machine</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">Password Awal</label>
                  <input
                    required
                    type="text"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min. 6 karakter"
                    className="luxury-input w-full p-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <TactileButton
                  type="submit"
                  variant="gold"
                  disabled={creating}
                  icon="user-add"
                  iconVariant="sr"
                  iconSize="sm"
                  className="py-2 px-4 text-xs h-9"
                >
                  {creating ? 'Menyimpan' : 'Tambah Akun'}
                </TactileButton>
              </form>

              {/* Tabel Daftar User */}
              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-x-auto shadow-[var(--shadow-luxury-card)]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#141821] border-b border-white/[0.08] text-[#A1A1AA]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Username</th>
                      <th className="py-3 px-4 font-semibold">Nama Lengkap</th>
                      <th className="py-3 px-4 font-semibold">Role</th>
                      <th className="py-3 px-4 font-semibold">Departemen &amp; Approval</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {loading ? (
                      <SkeletonTableRows rows={5} columns={6} />
                    ) : (
                      filteredUsers.map((u) => {
                        const isLocked = u.locked_until && new Date(u.locked_until) > new Date();
                        return (
                          <tr key={u.id} className="hover:bg-white/[0.03] transition-colors">
                            <td className="py-3 px-4 font-mono font-semibold text-[#E8C670]">
                              {u.username}
                            </td>
                            <td className="py-3 px-4 font-medium text-[#F8FAFC]">{u.full_name}</td>
                            <td className="py-3 px-4">
                              <select
                                value={u.role}
                                onChange={(e) =>
                                  handleUpdateField(u.id, { role: e.target.value as UserRole })
                                }
                                className="luxury-input p-1.5 rounded-lg text-xs"
                              >
                                {ALL_ROLES.map((r) => (
                                  <option key={r.value} value={r.value}>
                                    {r.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2">
                                <span className="text-[#CBD5E1]">{u.department}</span>
                                <select
                                  value={u.approval_department}
                                  onChange={(e) =>
                                    handleUpdateField(u.id, {
                                      approval_department: e.target.value as
                                        | 'Facility'
                                        | 'Machine'
                                        | 'Global',
                                    })
                                  }
                                  className="luxury-input px-2 py-1 rounded-lg text-[11px]"
                                >
                                  <option value="Global">Global</option>
                                  <option value="Facility">Facility</option>
                                  <option value="Machine">Machine</option>
                                </select>
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <button
                                type="button"
                                onClick={() => handleUpdateField(u.id, { is_active: !u.is_active })}
                                className={`px-2.5 py-0.5 rounded-full font-medium cursor-pointer ${
                                  u.is_active
                                    ? 'mieruka-pill-normal'
                                    : 'bg-white/[0.06] text-[#A1A1AA] border border-white/[0.10]'
                                }`}
                              >
                                {u.is_active ? 'Aktif' : 'Nonaktif'}
                              </button>
                              {isLocked && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateField(u.id, { locked_until: null })}
                                  className="luxury-tactile ml-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full mieruka-pill-kritis font-medium cursor-pointer"
                                  title="Buka kunci akun"
                                >
                                  <FlaticonIcon name="unlock" size="xs" /> Buka Kunci
                                </button>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingUserAccess(u);
                                    setUserAccessDraft(u.menu_access || {});
                                  }}
                                  className="luxury-tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.10] bg-[#141821] hover:border-[#D4AF37]/40 text-[#E8C670] text-[11px] font-medium cursor-pointer"
                                >
                                  <FlaticonIcon name="shield-check" size="xs" /> Menu
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleResetPassword(u)}
                                  className="luxury-tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.10] bg-[#141821] hover:border-[#D4AF37]/40 hover:text-[#F3DC99] text-[#E4E4E7] text-[11px] font-medium cursor-pointer"
                                >
                                  <FlaticonIcon name="key" size="xs" /> Reset PW
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {secView === 'matrix' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[#E8C670]">Matriks Otorisasi Granular</p>
                  <h1 className="text-xl font-semibold text-[#F8FAFC] mt-0.5">
                    Hak Akses Role (L = Lihat · T = Tambah · E = Edit · H = Hapus)
                  </h1>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    Pilih role di bawah untuk menyesuaikan matriks default `app_roles.default_menu_access`.
                  </p>
                </div>
                <TactileButton
                  variant="gold"
                  icon="disk"
                  disabled={!selectedRole || updateRoleMut.isPending}
                  onClick={() => void handleSaveRoleMatrix()}
                  className="px-4 py-2 text-xs shrink-0"
                >
                  {updateRoleMut.isPending ? 'Menyimpan' : 'Simpan Matriks Role'}
                </TactileButton>
              </div>

              {matrixSavedMsg && (
                <div className="px-4 py-2.5 rounded-xl mieruka-pill-normal text-xs font-medium">
                  {matrixSavedMsg}
                </div>
              )}

              {/* Pill pemilih Role */}
              <div className="flex flex-wrap gap-2">
                {loadingRoles ? (
                  <span className="text-xs text-[#71717A]">Memuat role</span>
                ) : (
                  appRoles.map((role) => {
                    const active = selectedRole?.id === role.id;
                    return (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() => {
                          setSelectedRoleId(role.id);
                          setRoleMatrixDraft(null);
                          setMatrixSavedMsg(null);
                        }}
                        className={`luxury-tactile px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#141821] border-[#D4AF37]/50 text-[#F3DC99]'
                            : 'bg-[#0E1117] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                        }`}
                      >
                        {role.nama_role}
                      </button>
                    );
                  })
                )}
              </div>

              {selectedRole && (
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-hidden">
                  <div className="px-5 py-3.5 bg-[#141821] border-b border-white/[0.08] flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[#F8FAFC]">{selectedRole.nama_role}</p>
                      <p className="text-xs text-[#A1A1AA]">{selectedRole.deskripsi}</p>
                    </div>
                    <span className="font-mono text-xs text-[#E8C670]">{selectedRole.role_key}</span>
                  </div>

                  <div className="divide-y divide-white/[0.06]">
                    {MATRIX_MODULES.map((mod) => {
                      const perm = activeRoleMatrix[mod.key] || '';
                      return (
                        <div
                          key={mod.key}
                          className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.02]"
                        >
                          <div>
                            <p className="text-xs font-medium text-[#F8FAFC]">{mod.label}</p>
                            <p className="text-[11px] font-mono text-[#71717A]">{mod.key}</p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {PERM_FLAGS.map((flag) => {
                              const enabled = perm.includes(flag);
                              return (
                                <button
                                  key={flag}
                                  type="button"
                                  onClick={() =>
                                    setRoleMatrixDraft((prev) => {
                                      const base = prev ?? activeRoleMatrix;
                                      return {
                                        ...base,
                                        [mod.key]: togglePermChar(base[mod.key] || '', flag),
                                      };
                                    })
                                  }
                                  className={`luxury-tactile w-8 h-8 rounded-lg font-mono text-xs font-semibold border cursor-pointer transition-colors ${
                                    enabled
                                      ? 'bg-[#D4AF37]/20 border-[#D4AF37]/60 text-[#F3DC99]'
                                      : 'bg-[#0B0D12] border-white/[0.08] text-[#71717A] hover:text-[#CBD5E1]'
                                  }`}
                                >
                                  {flag}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Slide-Over Override Menu Access per User */}
      <SlideOverLayer
        open={Boolean(editingUserAccess)}
        onClose={() => setEditingUserAccess(null)}
        title={`Override Akses: ${editingUserAccess?.full_name || ''}`}
        subtitle={editingUserAccess ? `@${editingUserAccess.username} · ${editingUserAccess.role}` : undefined}
        icon="shield-check"
        size="md"
        footer={
          <div className="flex items-center gap-2">
            <TactileButton
              variant="secondary"
              onClick={() => setEditingUserAccess(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              icon="disk"
              onClick={() => void handleSaveUserMenuOverride()}
              className="px-4 py-2 text-xs"
            >
              Simpan Override User
            </TactileButton>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-[#A1A1AA]">
            Override opsional di level individu (`users.menu_access`). Kosongkan flag untuk mengikuti matriks default role.
          </p>
          <div className="divide-y divide-white/[0.06] rounded-2xl bg-[#0E1117] border border-white/[0.08] overflow-hidden">
            {MATRIX_MODULES.map((mod) => {
              const perm = userAccessDraft[mod.key] || '';
              return (
                <div key={mod.key} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="font-medium text-[#F8FAFC]">{mod.label}</span>
                  <div className="flex items-center gap-1">
                    {PERM_FLAGS.map((flag) => {
                      const enabled = perm.includes(flag);
                      return (
                        <button
                          key={flag}
                          type="button"
                          onClick={() =>
                            setUserAccessDraft((prev) => ({
                              ...prev,
                              [mod.key]: togglePermChar(prev[mod.key] || '', flag),
                            }))
                          }
                          className={`w-7 h-7 rounded-md font-mono text-[11px] font-semibold border cursor-pointer ${
                            enabled
                              ? 'bg-[#D4AF37]/20 border-[#D4AF37]/60 text-[#F3DC99]'
                              : 'bg-[#0B0D12] border-white/[0.08] text-[#71717A]'
                          }`}
                        >
                          {flag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </SlideOverLayer>
    </div>
  );
};
