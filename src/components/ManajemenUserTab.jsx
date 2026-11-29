import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { KeyRound, UserPlus, Eye, EyeOff } from 'lucide-react';

export default function ManajemenUserTab({ currentUser }) {
  const [users, setUsers] = useState([]);
  const [visiblePasswords, setVisiblePasswords] = useState({});
  const [newUser, setNewUser] = useState({ username: '', password: '', full_name: '', role: 'teknisi' });

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    try {
      const res = await fetch('/api/users', {
        headers: { 'x-user-role': currentUser.role },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.users) {
          setUsers(data.users);
          return;
        }
      }
    } catch (_) {
      // Lanjut ke fallback Supabase
    }

    const { data, error } = await supabase
      .from('app_users')
      .select('*')
      .order('created_at', { ascending: true });
    if (!error && data) setUsers(data);
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    const payload = {
      ...newUser,
      username: newUser.username.trim().toLowerCase(),
      password: newUser.password.trim(),
    };

    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-role': currentUser.role,
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        setNewUser({ username: '', password: '', full_name: '', role: 'teknisi' });
        fetchUsers();
        return;
      }
    } catch (_) {
      // Lanjut ke fallback Supabase
    }

    const { error } = await supabase.from('app_users').insert([payload]);
    if (error) {
      alert('Gagal membuat user: ' + error.message);
      return;
    }
    setNewUser({ username: '', password: '', full_name: '', role: 'teknisi' });
    fetchUsers();
  };

  const handleResetPassword = async (u) => {
    const newPass = prompt(`Masukkan password baru untuk ${u.username} (${u.full_name}):`, u.password);
    if (!newPass) return;

    try {
      const res = await fetch('/api/users', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-role': currentUser.role,
        },
        body: JSON.stringify({ id: u.id, password: newPass.trim() }),
      });
      if (res.ok) {
        alert(`Password untuk ${u.username} berhasil direset!`);
        fetchUsers();
        return;
      }
    } catch (_) {
      // Lanjut ke fallback Supabase
    }

    const { error } = await supabase
      .from('app_users')
      .update({ password: newPass.trim() })
      .eq('id', u.id);
    if (error) {
      alert('Gagal reset password: ' + error.message);
      return;
    }
    alert(`Password untuk ${u.username} berhasil direset!`);
    fetchUsers();
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Manajemen Akun & Reset Password</h2>
        <p className="text-xs text-slate-500">
          Khusus Super Admin: Lihat kredensial user, tambah akun baru, dan lakukan reset password.
        </p>
      </div>

      {/* Form Tambah User */}
      <form
        onSubmit={handleCreateUser}
        className="bg-white p-4 rounded-2xl border border-slate-200 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Nama Lengkap</label>
          <input
            type="text"
            required
            placeholder="Contoh: Andi MTC"
            value={newUser.full_name}
            onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
            className="w-full p-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Username</label>
          <input
            type="text"
            required
            placeholder="andi_mtc"
            value={newUser.username}
            onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
            className="w-full p-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Password Awal</label>
          <input
            type="text"
            required
            placeholder="pass123"
            value={newUser.password}
            onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
            className="w-full p-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Role</label>
          <select
            value={newUser.role}
            onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
            className="w-full p-2 rounded-xl border border-slate-300 text-xs bg-white"
          >
            <option value="teknisi">Teknisi</option>
            <option value="admin">Admin</option>
            <option value="super_admin">Super Admin</option>
          </select>
        </div>
        <button
          type="submit"
          className="flex items-center justify-center gap-1.5 py-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
        >
          <UserPlus className="w-4 h-4" /> Tambah Akun
        </button>
      </form>

      {/* Tabel Daftar User & Password */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <th className="py-3 px-4">Nama</th>
              <th className="py-3 px-4">Username</th>
              <th className="py-3 px-4">Password</th>
              <th className="py-3 px-4">Role</th>
              <th className="py-3 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => {
              const isShown = visiblePasswords[u.id];
              return (
                <tr key={u.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-semibold text-slate-800">{u.full_name}</td>
                  <td className="py-3 px-4 font-mono text-xs text-blue-700">{u.username}</td>
                  <td className="py-3 px-4 font-mono text-xs">
                    <div className="flex items-center gap-2">
                      <span>{isShown ? u.password : '••••••••'}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setVisiblePasswords((prev) => ({ ...prev, [u.id]: !prev[u.id] }))
                        }
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {isShown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 uppercase">
                      {u.role}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleResetPassword(u)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" /> Reset Password
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}