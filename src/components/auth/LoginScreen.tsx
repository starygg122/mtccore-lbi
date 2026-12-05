import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { usernameToAuthEmail } from '../../lib/rbac';
import { fetchVerifiedUserProfile } from '../../lib/authProfile';
import { useTabStore, CurrentUser } from '../../stores/useTabStore';
import { saveAccountSessionTokens } from '../../lib/multiSessionVault';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';

interface Props {
  isModalMode?: boolean;
  onCloseModal?: () => void;
}

export const LoginScreen: React.FC<Props> = ({ isModalMode = false, onCloseModal }) => {
  const queryClient = useQueryClient();
  const {
    currentUser,
    loginSuccess,
    savedAccounts,
    pendingLoginUsername,
    setPendingLoginUsername,
  } = useTabStore();
  const [username, setUsername] = useState(pendingLoginUsername || '');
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
      // Sebelum login akun tambahan di mode modal, simpan token sesi akun aktif agar bisa switch balik tanpa logout
      if (isModalMode && currentUser) {
        const { data: prevData } = await supabase.auth.getSession();
        if (prevData.session?.access_token && prevData.session?.refresh_token) {
          saveAccountSessionTokens(
            currentUser.username,
            prevData.session.access_token,
            prevData.session.refresh_token
          );
        }
      }

      const authEmail = usernameToAuthEmail(cleanUser);
      const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
        email: authEmail,
        password,
      });

      if (authErr || !authData.user) {
        console.error('[Auth] signInWithPassword gagal:', authErr);
        setErrorMsg(
          `Login gagal (${authEmail}): ${authErr?.message || 'Sesi tidak terbentuk'}`
        );
        return;
      }

      const { profile, errorMessage } = await fetchVerifiedUserProfile(
        authData.user.id,
        authData.user.email
      );

      if (!profile) {
        console.error('[Auth] Profil tidak ditemukan / terblokir RLS:', errorMessage);
        await supabase.auth.signOut();
        setErrorMsg(
          errorMessage
            ? `Gagal memuat profil user: ${errorMessage}`
            : 'Profil pengguna tidak ditemukan di tabel users. Hubungi Super Admin.'
        );
        return;
      }

      if (profile.is_active === false) {
        await supabase.auth.signOut();
        setErrorMsg('Akun ini dinonaktifkan. Hubungi Super Admin.');
        return;
      }

      const sessionUser: CurrentUser = {
        id: profile.id,
        auth_user_id: authData.user.id,
        username: profile.username,
        full_name: profile.full_name,
        role: profile.role,
        department: profile.department,
      };

      if (remember && authData.session?.access_token && authData.session?.refresh_token) {
        saveAccountSessionTokens(
          profile.username,
          authData.session.access_token,
          authData.session.refresh_token
        );
      }

      setPendingLoginUsername(null);
      queryClient.clear();
      loginSuccess(sessionUser, remember);
      if (onCloseModal) onCloseModal();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error tidak diketahui';
      setErrorMsg('Gagal terhubung ke server: ' + msg);
    } finally {
      setLoading(false);
    }
  };

  const cardContent = (
    <div className="bg-[#0E1117] w-full max-w-md rounded-2xl border border-white/[0.10] shadow-[var(--shadow-luxury-popover)] p-6 sm:p-8 space-y-6 relative overflow-hidden">
      {isModalMode && onCloseModal && (
        <button
          type="button"
          onClick={onCloseModal}
          className="luxury-tactile absolute right-5 top-5 w-8 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] flex items-center justify-center text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer z-10"
        >
          <FlaticonIcon name="cross" size="sm" />
        </button>
      )}

      <div className="space-y-1.5 relative">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-[#E8C670]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF37]" />
          PT Laukita Bersama Indonesia
        </div>
        <h1 className="text-2xl font-semibold text-[#F8FAFC] tracking-tight pt-0.5">
          {isModalMode ? 'Tambah Akun ke Perangkat' : 'Masuk ke MTCCore LBI'}
        </h1>
        <p className="text-xs text-[#A1A1AA]">
          Sistem Terpadu Maintenance, Monitoring Suhu, Preventive &amp; Gudangku
        </p>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl mieruka-pill-kritis text-xs font-medium flex items-start gap-2 relative">
          <FlaticonIcon name="shield-exclamation" variant="sr" size="md" className="text-red-400 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleLogin} className="space-y-4 relative">
        <div>
          <label className="text-xs font-semibold text-[#A1A1AA] block mb-1.5">Username</label>
          <div className="relative">
            <FlaticonIcon name="user" size="md" className="text-[#71717A] absolute left-3.5 top-3" />
            <input
              type="text"
              autoCapitalize="none"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="bintang.sa"
              className="luxury-input w-full pl-10 pr-4 py-2.5 rounded-xl text-sm font-medium"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-[#A1A1AA] block mb-1.5">Password</label>
          <div className="relative">
            <FlaticonIcon name="lock" size="md" className="text-[#71717A] absolute left-3.5 top-3" />
            <input
              type={showPass ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Masukkan password"
              className="luxury-input w-full pl-10 pr-10 py-2.5 rounded-xl text-sm font-medium"
            />
            <button
              type="button"
              onClick={() => setShowPass((p) => !p)}
              className="luxury-tactile absolute right-3 top-2.5 text-[#71717A] hover:text-[#E8C670] cursor-pointer"
            >
              <FlaticonIcon name={showPass ? 'eye-crossed' : 'eye'} size="md" />
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-[#A1A1AA] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="rounded accent-[#D4AF37]"
          />
          Simpan akun di perangkat ini (untuk fitur ganti akun cepat)
        </label>

        <TactileButton
          type="submit"
          variant="gold"
          disabled={loading}
          icon="arrow-right"
          iconPosition="right"
          iconSize="md"
          className="w-full py-3 text-sm font-bold"
        >
          {loading ? 'Memverifikasi...' : 'Masuk ke Workspace'}
        </TactileButton>
      </form>

      {/* Daftar Akun Tersimpan di Perangkat Ini */}
      {!isModalMode && savedAccounts.length > 0 && (
        <div className="pt-4 border-t border-white/[0.08] space-y-2 relative">
          <span className="text-[11px] font-semibold text-[#71717A] block">
            Login cepat dari akun tersimpan:
          </span>
          <div className="grid grid-cols-1 gap-1.5">
            {savedAccounts.map((acc) => (
              <button
                key={acc.username}
                type="button"
                onClick={() => {
                  setPendingLoginUsername(acc.username);
                  setUsername(acc.username);
                  setPassword('');
                  setErrorMsg('');
                }}
                className="luxury-tactile flex items-center justify-between p-2.5 rounded-xl bg-[#141821] border border-white/[0.08] hover:border-[#D4AF37]/40 hover:bg-[#181C26] text-left transition cursor-pointer"
              >
                <div>
                  <p className="text-xs font-bold text-[#F8FAFC]">{acc.full_name}</p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    @{acc.username} • {acc.role.toUpperCase()}
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-[#E8C670]">Pilih Akun →</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (isModalMode) {
    return (
      <div className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 z-50">
        {cardContent}
      </div>
    );
  }

  return (
    <div className="min-h-screen w-screen bg-[#07080B] relative flex flex-col items-center justify-center p-4 overflow-hidden">
      {cardContent}
      <p className="mt-6 text-xs text-[#71717A] relative">
        Hubungi Super Admin jika Anda lupa password atau akun terkunci.
      </p>
    </div>
  );
};
