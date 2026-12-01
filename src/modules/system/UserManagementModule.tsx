import React, { useState, useEffect, useCallback } from 'react';
import { UserPlus, KeyRound, Unlock } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { UserRole } from '../../stores/useTabStore';

interface UserRow {
  id: string;
  username: string;
  full_name: string;
  role: UserRole;
  department: string;
  is_active: boolean;
  locked_until: string | null;
}

export const UserManagementModule: React.FC = () => {
  const queryClient = useQueryClient();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('teknisi');
  const [newDept] = useState('Maintenance');
  const [newPassword, setNewPassword] = useState('123456');
  const [creating, setCreating] = useState(false);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('users')
      .select('id, username, full_name, role, department, is_active, locked_until')
      .order('created_at', { ascending: true });
    setUsers((data || []) as UserRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim() || !newFullName.trim()) return;
    setCreating(true);

    const { error } = await supabase.from('users').insert([
      {
        username: newUsername.trim().toLowerCase(),
        full_name: newFullName.trim(),
        role: newRole,
        department: newDept.trim() || 'Maintenance',
        password: newPassword || '123456',
        is_active: true,
      },
    ]);
    setCreating(false);

    if (error) {
      alert('Gagal membuat akun: ' + error.message);
    } else {
      setNewUsername('');
      setNewFullName('');
      setNewPassword('123456');
      fetchUsers();
      queryClient.invalidateQueries({ queryKey: ['technicians'] });
    }
  };

  const handleUpdateField = async (id: string, patch: Partial<UserRow>) => {
    const { error } = await supabase.from('users').update(patch).eq('id', id);
    if (error) {
      alert('Gagal update user: ' + error.message);
    } else {
      fetchUsers();
      queryClient.invalidateQueries({ queryKey: ['technicians'] });
    }
  };

  const handleResetPassword = async (u: UserRow) => {
    const pw = window.prompt(`Masukkan password baru untuk ${u.full_name} (@${u.username}):`, '123456');
    if (!pw || pw.length < 6) {
      if (pw !== null) alert('Password minimal 6 karakter.');
      return;
    }
    const { error } = await supabase
      .from('users')
      .update({ password: pw, failed_attempts: 0, locked_until: null })
      .eq('id', u.id);
    if (error) alert('Gagal reset password: ' + error.message);
    else alert(`Password ${u.username} berhasil direset.`);
  };

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Manajemen User &amp; Hak Akses Role</h2>
        <p className="text-xs text-slate-500">
          Super Admin memiliki otoritas sistem penuh namun otomatis dikecualikan dari daftar penugasan teknisi lapangan.
        </p>
      </div>

      {/* Form Tambah User Baru */}
      <form
        onSubmit={handleCreateUser}
        className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="text-[11px] font-semibold text-slate-500 block mb-1">Username</label>
          <input
            required
            type="text"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            placeholder="tek.dimas"
            className="w-full p-2 rounded-xl border border-slate-300 text-xs font-mono"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="text-[11px] font-semibold text-slate-500 block mb-1">Nama Lengkap</label>
          <input
            required
            type="text"
            value={newFullName}
            onChange={(e) => setNewFullName(e.target.value)}
            placeholder="Dimas Pratama"
            className="w-full p-2 rounded-xl border border-slate-300 text-xs font-semibold"
          />
        </div>
        <div>
          <label className="text-[11px] font-semibold text-slate-500 block mb-1">Role</label>
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as UserRole)}
            className="w-full p-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
          >
            <option value="teknisi">Teknisi</option>
            <option value="admin">Admin MTC</option>
            <option value="super_admin">Super Admin</option>
          </select>
        </div>
        <div>
          <label className="text-[11px] font-semibold text-slate-500 block mb-1">Password Awal</label>
          <input
            required
            type="text"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full p-2 rounded-xl border border-slate-300 text-xs font-mono"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="py-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer h-[34px]"
        >
          <UserPlus className="w-3.5 h-3.5" /> {creating ? 'Menyimpan...' : 'Tambah Akun'}
        </button>
      </form>

      {/* Tabel Daftar User */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
            <tr>
              <th className="py-3.5 px-4">Username</th>
              <th className="py-3.5 px-4">Nama Lengkap</th>
              <th className="py-3.5 px-4">Role</th>
              <th className="py-3.5 px-4">Departemen</th>
              <th className="py-3.5 px-4">Status</th>
              <th className="py-3.5 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={6} className="p-6 text-center text-slate-400">Memuat daftar akun...</td></tr>
            ) : (
              users.map((u) => {
                const isLocked = u.locked_until && new Date(u.locked_until) > new Date();
                return (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono font-bold text-slate-800">{u.username}</td>
                    <td className="py-3 px-4 font-semibold text-slate-900">{u.full_name}</td>
                    <td className="py-3 px-4">
                      <select
                        value={u.role}
                        onChange={(e) => handleUpdateField(u.id, { role: e.target.value as UserRole })}
                        className="p-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
                      >
                        <option value="super_admin">Super Admin</option>
                        <option value="admin">Admin MTC</option>
                        <option value="teknisi">Teknisi</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-slate-600">{u.department}</td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => handleUpdateField(u.id, { is_active: !u.is_active })}
                        className={`px-2.5 py-0.5 rounded-full font-semibold cursor-pointer ${
                          u.is_active
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {u.is_active ? 'Aktif' : 'Nonaktif'}
                      </button>
                      {isLocked && (
                        <button
                          type="button"
                          onClick={() => handleUpdateField(u.id, { locked_until: null })}
                          className="ml-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-semibold cursor-pointer"
                          title="Buka kunci akun"
                        >
                          <Unlock className="w-3 h-3" /> Buka Kunci
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleResetPassword(u)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-amber-50 hover:text-amber-700 font-semibold cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" /> Reset Password
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};