import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useTabStore, type CurrentUser } from '../../stores/useTabStore';
import { useQueryCacheStore } from '../../stores/useQueryCacheStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { supabase } from '../../lib/supabase';
import { fetchVerifiedUserProfile } from '../../lib/authProfile';
import {
  getAccountSessionTokens,
  hasAccountSessionTokens,
  removeAccountSessionTokens,
  saveAccountSessionTokens,
} from '../../lib/multiSessionVault';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { LuxuryInput, TactileButton } from '../ui/MotionPrimitives';
import { LocalStorageInfoModal } from './LocalStorageInfoModal';

export const AccountMenu: React.FC = () => {
  const queryClient = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const savedAccounts = useTabStore((s) => s.savedAccounts);
  const switchAccount = useTabStore((s) => s.switchAccount);
  const loginSuccess = useTabStore((s) => s.loginSuccess);
  const removeSavedAccount = useTabStore((s) => s.removeSavedAccount);
  const logoutCurrent = useTabStore((s) => s.logoutCurrent);
  const setAddAccountModalOpen = useTabStore((s) => s.setAddAccountModalOpen);

  const [open, setOpen] = useState(false);
  const [anchorPos, setAnchorPos] = useState<{ top: number; right: number }>({ top: 48, right: 16 });
  const [switchingUsername, setSwitchingUsername] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [showChangePw, setShowChangePw] = useState(false);
  const [showLocalStorageModal, setShowLocalStorageModal] = useState(false);
  const [newPw, setNewPw] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const activePic = useShiftSessionStore((s) => s.activePic);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const setActivePic = useShiftSessionStore((s) => s.setActivePic);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open && !showChangePw) return;
    const onDocClick = (e: MouseEvent) => {
      if (!open) return;
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setShowChangePw(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, showChangePw]);

  if (!currentUser) return null;

  const otherAccounts = savedAccounts.filter((a) => a.username !== currentUser.username);

  const handleToggle = () => {
    setSwitchError(null);
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setAnchorPos({
        top: rect.bottom + 6,
        right: Math.max(12, window.innerWidth - rect.right),
      });
    }
    setOpen((o) => !o);
  };

  const handleInstantSwitchAccount = async (target: CurrentUser) => {
    setSwitchError(null);
    const tokens = getAccountSessionTokens(target.username);
    if (!tokens) {
      setOpen(false);
      switchAccount(target.username);
      return;
    }

    setSwitchingUsername(target.username);
    try {
      const { data: curSessData } = await supabase.auth.getSession();
      if (curSessData.session?.access_token && curSessData.session?.refresh_token) {
        saveAccountSessionTokens(
          currentUser.username,
          curSessData.session.access_token,
          curSessData.session.refresh_token
        );
      }

      const { data: nextAuth, error: setErr } = await supabase.auth.setSession({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
      });

      if (setErr || !nextAuth.session || !nextAuth.user) {
        removeAccountSessionTokens(target.username);
        if (curSessData.session?.access_token && curSessData.session?.refresh_token) {
          await supabase.auth.setSession({
            access_token: curSessData.session.access_token,
            refresh_token: curSessData.session.refresh_token,
          });
        }
        setOpen(false);
        switchAccount(target.username);
        return;
      }

      const { profile } = await fetchVerifiedUserProfile(nextAuth.user.id, nextAuth.user.email);
      if (!profile || profile.is_active === false) {
        removeAccountSessionTokens(target.username);
        if (curSessData.session?.access_token && curSessData.session?.refresh_token) {
          await supabase.auth.setSession({
            access_token: curSessData.session.access_token,
            refresh_token: curSessData.session.refresh_token,
          });
        }
        setSwitchError(`Akun @${target.username} nonaktif atau tidak valid.`);
        return;
      }

      saveAccountSessionTokens(
        profile.username,
        nextAuth.session.access_token,
        nextAuth.session.refresh_token
      );
      useQueryCacheStore.getState().clearAll();
      queryClient.clear();
      loginSuccess(
        {
          id: profile.id,
          auth_user_id: nextAuth.user.id,
          username: profile.username,
          full_name: profile.full_name,
          role: profile.role,
          department: profile.department,
        },
        true
      );
      setOpen(false);
    } catch {
      setSwitchError('Gagal berpindah sesi. Verifikasi ulang password akun tujuan.');
    } finally {
      setSwitchingUsername(null);
    }
  };

  const handleSaveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw.length < 6) {
      alert('Password minimal 6 karakter.');
      return;
    }
    setSavingPw(true);
    const { error } = await supabase.auth.updateUser({ password: newPw });
    setSavingPw(false);

    if (error) {
      alert('Gagal mengubah password: ' + error.message);
    } else {
      alert('Password diperbarui.');
      setNewPw('');
      setShowChangePw(false);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        className="luxury-tactile flex items-center gap-2 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700/80 hover:border-amber-400/60 bg-white dark:bg-[#152033] hover:bg-slate-50 dark:hover:bg-[#1e293b] cursor-pointer"
      >
        <div className="w-6 h-6 rounded-md bg-[#f59e0b] text-[#0f172a] text-[11px] font-semibold flex items-center justify-center">
          {currentUser.full_name.slice(0, 2).toUpperCase()}
        </div>
        <div className="text-left hidden sm:block">
          <p className="text-[11px] font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-none">
            {currentUser.full_name}
          </p>
          <p className="text-[10px] text-amber-700 dark:text-[#f59e0b] mt-0.5 leading-none">
            {currentUser.role.replace('_', ' ')}
          </p>
        </div>
        <FlaticonIcon
          name="angle-small-down"
          size="sm"
          className={`text-slate-500 dark:text-slate-400 ${
            open ? 'rotate-180 text-amber-700 dark:text-amber-300' : ''
          }`}
        />
      </button>

      {/* Dropdown Portaled at z-[90] so header z-30 never traps it under Sidebar */}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            style={{ top: `${anchorPos.top}px`, right: `${anchorPos.right}px` }}
            className="fixed w-72 bg-white dark:bg-[#182234] rounded-xl shadow-[var(--shadow-luxury-popover)] border border-slate-200 dark:border-slate-700 p-2 z-[90] text-xs"
          >
            <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-700/70 bg-slate-50 dark:bg-[#152033] rounded-lg mb-1.5">
              <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {currentUser.full_name}
              </p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5">
                @{currentUser.username} ·{' '}
                <span className="font-medium text-amber-700 dark:text-amber-300">
                  {currentUser.role.replace('_', ' ')}
                </span>
              </p>
              {activePic && (
                <div className="mt-1.5 pt-1.5 border-t border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-600 dark:text-slate-300 truncate">
                    PIC Perangkat:{' '}
                    <strong className="text-sky-700 dark:text-[#38bdf8]">{activePic.nama}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActivePic(null);
                      showRealtimeToast('PIC aktif perangkat direset ke akun login.', 'info', 2400);
                    }}
                    className="text-[10px] text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-300 underline cursor-pointer shrink-0"
                  >
                    Reset
                  </button>
                </div>
              )}
              {activeTechnicians.length > 0 && (
                <div className="mt-1.5 pt-1.5 border-t border-slate-200/80 dark:border-slate-700/60 space-y-1">
                  <span className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    Pilih Cepat PIC Perangkat (Tim Shift):
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {activeTechnicians.map((t) => {
                      const selected = activePic?.id === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setActivePic(
                              {
                                id: t.id,
                                nama: t.nama,
                                inisial: t.inisial,
                                jabatan: t.jabatan,
                                divisi: t.divisi,
                              },
                              activeShiftCode,
                              operationalDate
                            );
                            showRealtimeToast(`PIC perangkat aktif: ${t.nama}`, 'success', 2400);
                          }}
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer ${
                            selected
                              ? 'bg-amber-500 border-amber-500 text-[#0f172a]'
                              : 'bg-white dark:bg-[#0b1220] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-amber-400'
                          }`}
                        >
                          {t.nama}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {switchError && (
              <div className="mb-1.5 px-3 py-2 rounded-lg mieruka-pill-kritis text-[11px]">
                {switchError}
              </div>
            )}

            {otherAccounts.length > 0 && (
              <div className="py-1.5 border-b border-slate-200 dark:border-slate-700/70 mb-1 space-y-1">
                <span className="px-3 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                  Ganti akun
                </span>
                {otherAccounts.map((acc) => {
                  const hasReadySession = hasAccountSessionTokens(acc.username);
                  const isBusy = switchingUsername === acc.username;
                  return (
                    <div
                      key={acc.username}
                      className="flex items-center gap-1 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-500/10 border border-transparent hover:border-amber-300/60 dark:hover:border-amber-500/30 pr-1.5"
                    >
                      <button
                        type="button"
                        disabled={Boolean(switchingUsername)}
                        onClick={() => void handleInstantSwitchAccount(acc)}
                        className="flex-1 px-3 py-1.5 flex items-center justify-between text-left cursor-pointer disabled:opacity-50 min-w-0"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                            {acc.full_name}
                          </p>
                          <p className="text-[10px] text-[#475569] dark:text-slate-400 truncate">
                            @{acc.username} · {acc.role.replace('_', ' ')}
                          </p>
                        </div>
                        <span
                          className={`ml-2 px-1.5 py-0.5 rounded text-[9px] font-medium shrink-0 ${
                            hasReadySession
                              ? 'mieruka-pill-normal'
                              : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {isBusy ? 'Pindah' : hasReadySession ? 'Instan' : 'Verif'}
                        </span>
                      </button>
                      <button
                        type="button"
                        title="Hapus akun tersimpan"
                        onClick={() => {
                          removeAccountSessionTokens(acc.username);
                          removeSavedAccount(acc.username);
                        }}
                        className="w-6 h-6 rounded-md hover:bg-red-100 dark:hover:bg-red-500/15 text-slate-400 hover:text-red-700 dark:hover:text-red-300 flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <FlaticonIcon name="cross-small" size="xs" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="py-1 space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setAddAccountModalOpen(true);
                }}
                className="w-full px-3 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.06] flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
              >
                <FlaticonIcon
                  name="user-add"
                  size="sm"
                  className="text-amber-700 dark:text-amber-300"
                />{' '}
                Tambah Akun
              </button>

              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setShowLocalStorageModal(true);
                }}
                className="w-full px-3 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.06] flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
              >
                <FlaticonIcon
                  name="database"
                  size="sm"
                  className="text-emerald-700 dark:text-emerald-400"
                />{' '}
                Penyimpanan Lokal
              </button>

              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setShowChangePw(true);
                }}
                className="w-full px-3 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.06] flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
              >
                <FlaticonIcon
                  name="key"
                  size="sm"
                  className="text-sky-700 dark:text-[#38bdf8]"
                />{' '}
                Ganti Password
              </button>

              <button
                type="button"
                onClick={async () => {
                  setOpen(false);
                  removeAccountSessionTokens(currentUser.username);
                  useQueryCacheStore.getState().clearAll();
                  await supabase.auth.signOut();
                  logoutCurrent();
                }}
                className="w-full px-3 py-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/15 flex items-center gap-2 text-red-700 dark:text-red-300 font-semibold cursor-pointer"
              >
                <FlaticonIcon name="sign-out-alt" size="sm" /> Keluar
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Modal Ganti Password Portaled at z-[110] */}
      {showChangePw &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Ganti Password"
            className="fixed inset-0 bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 z-[110]"
          >
            <form
              onSubmit={handleSaveNewPassword}
              className="bg-white dark:bg-[#182234] rounded-xl max-w-sm w-full p-5 shadow-[var(--shadow-luxury-popover)] border border-slate-200 dark:border-slate-700 space-y-4"
            >
              <h3 className="font-semibold text-[#0f172a] dark:text-[#f8fafc] text-sm">
                Ganti Password
              </h3>
              <LuxuryInput
                label="Password Baru (min. 6 karakter)"
                icon="lock"
                type="password"
                required
                minLength={6}
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="Password baru"
              />
              <div className="flex justify-end gap-2">
                <TactileButton
                  variant="secondary"
                  onClick={() => setShowChangePw(false)}
                  className="px-3.5 py-1.5 text-xs"
                >
                  Batal
                </TactileButton>
                <TactileButton
                  type="submit"
                  variant="gold"
                  disabled={savingPw}
                  className="px-3.5 py-1.5 text-xs"
                >
                  {savingPw ? 'Menyimpan' : 'Simpan'}
                </TactileButton>
              </div>
            </form>
          </div>,
          document.body
        )}

      <LocalStorageInfoModal
        open={showLocalStorageModal}
        onClose={() => setShowLocalStorageModal(false)}
      />
    </>
  );
};
