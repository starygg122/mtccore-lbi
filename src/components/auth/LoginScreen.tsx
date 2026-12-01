import React, { useState } from 'react';
import { Lock, User, Eye, EyeOff, ArrowRight, ShieldAlert, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useTabStore, CurrentUser } from '../../stores/useTabStore';

interface Props {
  isModalMode?: boolean;
  onCloseModal?: () => void;
}

export const LoginScreen: React.FC<Props> = ({ isModalMode = false, onCloseModal }) => {
  const { loginSuccess, savedAccounts, switchAccount } = useTabStore();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanUser = username.trim().toLowerCase();
    if (!cleanUser || !password) {
      setErrorMsg('Username dan password wajib diisi.');
      return;
    }

    setLoading(true);
    try {
      const { data: userRow, error } = await supabase
        .from('users')
        .select('*')
        .ilike('username', cleanUser)
        .maybeSingle();

      if (error) throw error;
      if (!userRow) {
        setErrorMsg('Username atau password salah.');
        return;
      }

      if (!userRow.is_active) {
        setErrorMsg('Akun ini dinonaktifkan. Hubungi Super Admin.');
        return;
      }

      if (userRow.locked_until && new Date(userRow.locked_until) > new Date()) {
        const sisaMenit = Math.ceil(
          (new Date(userRow.locked_until).getTime() - Date.now()) / 60000
        );
        setErrorMsg(`Akun terkunci sementara karena 5x salah password. Coba lagi ${sisaMenit} menit lagi.`);
        return;
      }

      if (userRow.password !== password) {
        const nextAttempts = (userRow.failed_attempts || 0) + 1;
        if (nextAttempts >= 5) {
          const lockUntil = new Date(Date.now() + 15 * 60000).toISOString();
          await supabase
            .from('users')
            .update({ failed_attempts: 0, locked_until: lockUntil })
            .eq('id', userRow.id);
          setErrorMsg('5 kali gagal login. Akun dikunci selama 15 menit.');
        } else {
          await supabase
            .from('users')
            .update({ failed_attempts: nextAttempts })
            .eq('id', userRow.id);
          setErrorMsg(`Username atau password salah (percobaan ${nextAttempts}/5).`);
        }
        return;
      }

      // Reset counter gagal jika berhasil
      await supabase
        .from('users')
        .update({ failed_attempts: 0, locked_until: null })
        .eq('id', userRow.id);

      const sessionUser: CurrentUser = {
        id: userRow.id,
        username: userRow.username,
        full_name: userRow.full_name,
        role: userRow.role,
        department: userRow.department,
      };

      loginSuccess(sessionUser, remember);
      if (onCloseModal) onCloseModal();
    } catch (err: any) {
      setErrorMsg('Gagal terhubung ke server: ' + (err?.message || 'Error tidak diketahui'));
    } finally {
      setLoading(false);
    }
  };

  const cardContent = (
    <div className="bg-white w-full max-w-md rounded-3xl border border-slate-200 shadow-2xl p-6 sm:p-8 space-y-6 relative">
      {isModalMode && onCloseModal && (
        <button
          type="button"
          onClick={onCloseModal}
          className="absolute right-5 top-5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      )}

      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-bold">
          <span className="w-2 h-2 rounded-full bg-blue-600" />
          PT Laukita Bersama Indonesia
        </div>
        <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight pt-1">
          {isModalMode ? 'Tambah Akun ke Perangkat' : 'Masuk ke MTCCore LBI'}
        </h1>
        <p className="text-xs text-slate-500">
          Sistem Terpadu Maintenance, Monitoring Suhu, Preventive &amp; Gudangku
        </p>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleLogin} className="space-y-4">
        <div>
          <label className="text-xs font-semibold text-slate-700 block mb-1.5">Username</label>
          <div className="relative">
            <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
            <input
              type="text"
              autoCapitalize="none"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="contoh: bintang.sa atau tek.andi"
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm font-medium focus:border-blue-600 focus:ring-2 focus:ring-blue-100 outline-none"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-slate-700 block mb-1.5">Password</label>
          <div className="relative">
            <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
            <input
              type={showPass ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Masukkan password"
              className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm font-medium focus:border-blue-600 focus:ring-2 focus:ring-blue-100 outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPass((p) => !p)}
              className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="rounded text-blue-600"
          />
          Simpan akun di perangkat ini (untuk fitur ganti akun cepat)
        </label>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-98 text-white font-bold text-sm shadow-md shadow-blue-600/20 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
        >
          {loading ? 'Memverifikasi...' : 'Masuk ke Workspace'}
          <ArrowRight className="w-4 h-4" />
        </button>
      </form>

      {/* Daftar Akun Tersimpan di Perangkat Ini */}
      {!isModalMode && savedAccounts.length > 0 && (
        <div className="pt-4 border-t border-slate-100 space-y-2">
          <span className="text-[11px] font-semibold text-slate-400 block">
            Login cepat dari akun tersimpan:
          </span>
          <div className="grid grid-cols-1 gap-1.5">
            {savedAccounts.map((acc) => (
              <button
                key={acc.username}
                type="button"
                onClick={() => switchAccount(acc.username)}
                className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 text-left transition cursor-pointer"
              >
                <div>
                  <p className="text-xs font-bold text-slate-800">{acc.full_name}</p>
                  <p className="text-[11px] text-slate-500">
                    @{acc.username} • {acc.role.toUpperCase()}
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-blue-600">Masuk →</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (isModalMode) {
    return (
      <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
        {cardContent}
      </div>
    );
  }

  return (
    <div className="min-h-screen w-screen bg-slate-100 flex flex-col items-center justify-center p-4">
      {cardContent}
      <p className="mt-6 text-xs text-slate-400">
        Password default akun awal: <code className="font-mono text-slate-600">123456</code> (segera ganti di menu User)
      </p>
    </div>
  );
};