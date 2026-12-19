import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { usernameToAuthEmail } from '../../lib/rbac';
import { fetchVerifiedUserProfile } from '../../lib/authProfile';
import { useTabStore, CurrentUser } from '../../stores/useTabStore';
import { useQueryCacheStore } from '../../stores/useQueryCacheStore';
import { saveAccountSessionTokens } from '../../lib/multiSessionVault';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { ThemeSwitcher } from '../ui/ThemeSwitcher';

interface Props {
  isModalMode?: boolean;
  onCloseModal?: () => void;
}

export const LoginScreen: React.FC<Props> = ({ isModalMode = false, onCloseModal }) => {
  const queryClient = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const loginSuccess = useTabStore((s) => s.loginSuccess);
  const savedAccounts = useTabStore((s) => s.savedAccounts);
  const pendingLoginUsername = useTabStore((s) => s.pendingLoginUsername);
  const setPendingLoginUsername = useTabStore((s) => s.setPendingLoginUsername);

  const [username, setUsername] = useState(pendingLoginUsername || '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isModalMode || !onCloseModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalMode, onCloseModal]);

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
        setErrorMsg(`Login gagal (${authEmail}): ${authErr?.message || 'Sesi tidak terbentuk'}`);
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
            : 'Profil pengguna tidak ditemukan. Hubungi Super Admin.'
        );
        return;
      }

      if (profile.is_active === false) {
        await supabase.auth.signOut();
        setErrorMsg('Akun dinonaktifkan. Hubungi Super Admin.');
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
      useQueryCacheStore.getState().clearAll();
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
    <div className="bg-white dark:bg-[#152033] w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] p-6 space-y-5 relative overflow-hidden">
      {isModalMode && onCloseModal && (
        <button
          type="button"
          onClick={onCloseModal}
          aria-label="Tutup"
          className="absolute right-4 top-4 w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-white cursor-pointer z-10"
        >
          <FlaticonIcon name="cross" size="sm" />
        </button>
      )}

      <div className="space-y-1">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-[#f59e0b]">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-600 dark:bg-[#f59e0b]" />
          PT Laukita Bersama Indonesia
        </div>
        <h1 className="text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] tracking-tight">
          {isModalMode ? 'Tambah Akun' : 'MTCCore LBI'}
        </h1>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg mieruka-pill-kritis text-xs font-medium flex items-start gap-2">
          <FlaticonIcon
            name="shield-exclamation"
            variant="sr"
            size="md"
            className="text-red-600 dark:text-red-400 mt-0.5 shrink-0"
          />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleLogin} className="space-y-4">
        <div>
          <label className="text-xs font-medium text-[#475569] dark:text-slate-300 block mb-1.5">
            Username
          </label>
          <div className="relative">
            <FlaticonIcon
              name="user"
              size="md"
              className="text-slate-400 dark:text-slate-500 absolute left-3.5 top-2.5"
            />
            <input
              type="text"
              autoCapitalize="none"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username"
              className="luxury-input w-full pl-10 pr-4 py-2 rounded-lg text-sm font-medium"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] dark:text-slate-300 block mb-1.5">
            Password
          </label>
          <div className="relative">
            <FlaticonIcon
              name="lock"
              size="md"
              className="text-slate-400 dark:text-slate-500 absolute left-3.5 top-2.5"
            />
            <input
              type={showPass ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              className="luxury-input w-full pl-10 pr-10 py-2 rounded-lg text-sm font-medium"
            />
            <button
              type="button"
              onClick={() => setShowPass((p) => !p)}
              aria-label={showPass ? 'Sembunyikan password' : 'Lihat password'}
              className="absolute right-3 top-2.5 text-slate-400 hover:text-amber-700 dark:hover:text-amber-300 cursor-pointer"
            >
              <FlaticonIcon name={showPass ? 'eye-crossed' : 'eye'} size="md" />
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-[#475569] dark:text-slate-400 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="rounded accent-amber-600 dark:accent-[#f59e0b]"
          />
          Simpan akun di perangkat ini
        </label>

        <TactileButton
          type="submit"
          variant="gold"
          disabled={loading}
          icon="arrow-right"
          iconPosition="right"
          iconSize="md"
          className="w-full py-2.5 text-sm font-semibold"
        >
          {loading ? 'Memverifikasi' : 'Masuk'}
        </TactileButton>
      </form>

      {!isModalMode && savedAccounts.length > 0 && (
        <div className="pt-4 border-t border-slate-200 dark:border-slate-700/70 space-y-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
            Akun tersimpan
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
                className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 hover:border-amber-400/70 text-left transition-colors cursor-pointer"
              >
                <div>
                  <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    {acc.full_name}
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">
                    @{acc.username} · {acc.role.replace('_', ' ')}
                  </p>
                </div>
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  Pilih →
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (isModalMode) {
    const modal = (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tambah Akun"
        className="fixed inset-0 bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 z-[110]"
      >
        {cardContent}
      </div>
    );
    return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
  }

  return (
    <div className="min-h-screen w-screen bg-[#f8fafc] dark:bg-[#0f172a] relative flex flex-col items-center justify-center p-4 overflow-hidden">
      <div className="absolute top-4 right-4">
        <ThemeSwitcher />
      </div>
      {cardContent}
    </div>
  );
};
