import React, { useState, useRef, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useTabStore, type CurrentUser } from '../../stores/useTabStore';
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

export const AccountMenu: React.FC = () => {
  const queryClient = useQueryClient();
  const {
    currentUser,
    savedAccounts,
    switchAccount,
    loginSuccess,
    removeSavedAccount,
    logoutCurrent,
    setAddAccountModalOpen,
  } = useTabStore();

  const [open, setOpen] = useState(false);
  const [switchingUsername, setSwitchingUsername] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [showChangePw, setShowChangePw] = useState(false);
  const [newPw, setNewPw] = useState('');
  const [savingPw, setSavingPw] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  if (!currentUser) return null;

  const otherAccounts = savedAccounts.filter((a) => a.username !== currentUser.username);

  const handleInstantSwitchAccount = async (target: CurrentUser) => {
    setSwitchError(null);
    const tokens = getAccountSessionTokens(target.username);
    if (!tokens) {
      // Belum ada sesi aktif di tab browser ini -> buka modal login cepat pre-filled tanpa logout
      setOpen(false);
      switchAccount(target.username);
      return;
    }

    setSwitchingUsername(target.username);
    try {
      // 1. Simpan sesi akun aktif saat ini terlebih dahulu agar bisa kembali instan
      const { data: curSessData } = await supabase.auth.getSession();
      if (curSessData.session?.access_token && curSessData.session?.refresh_token) {
        saveAccountSessionTokens(
          currentUser.username,
          curSessData.session.access_token,
          curSessData.session.refresh_token
        );
      }

      // 2. Pulihkan & verifikasi sesi Supabase untuk akun tujuan
      const { data: nextAuth, error: setErr } = await supabase.auth.setSession({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
      });

      if (setErr || !nextAuth.session || !nextAuth.user) {
        removeAccountSessionTokens(target.username);
        // Kembalikan sesi akun sebelumnya agar tidak ter-logout paksa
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

      // 3. Re-verifikasi profil dan status aktif di server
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

      // 4. Perbarui token segar hasil refresh & reset Keep-Alive tab agar tidak membocorkan state form akun sebelumnya
      saveAccountSessionTokens(
        profile.username,
        nextAuth.session.access_token,
        nextAuth.session.refresh_token
      );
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
      setSwitchError('Gagal berpindah sesi. Silakan verifikasi ulang password akun tujuan.');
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
      alert('Password berhasil diperbarui.');
      setNewPw('');
      setShowChangePw(false);
    }
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setSwitchError(null);
          setOpen((o) => !o);
        }}
        className="luxury-tactile flex items-center gap-2 px-2.5 py-1 rounded-xl border border-white/[0.10] hover:border-[#D4AF37]/40 bg-[#0E1117] hover:bg-[#141821] cursor-pointer"
      >
        <div className="w-6 h-6 rounded-lg luxury-btn-gold text-[#0B0D12] text-[11px] font-semibold flex items-center justify-center">
          {currentUser.full_name.slice(0, 2).toUpperCase()}
        </div>
        <div className="text-left hidden sm:block">
          <p className="text-[11px] font-semibold text-[#F8FAFC] leading-none">
            {currentUser.full_name}
          </p>
          <p className="text-[10px] text-[#E8C670] mt-0.5 leading-none">
            {currentUser.role.replace('_', ' ')}
          </p>
        </div>
        <FlaticonIcon
          name="angle-small-down"
          size="sm"
          className={`text-[#A1A1AA] transition-transform duration-200 ${
            open ? 'rotate-180 text-[#E8C670]' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 mt-1.5 w-72 bg-[#181C26]/98 backdrop-blur-xl rounded-2xl shadow-[var(--shadow-luxury-popover)] border border-[#D4AF37]/20 p-2 z-50 text-xs"
          >
            <div className="px-3 py-2.5 border-b border-white/[0.08] bg-[#0E1117]/70 rounded-xl mb-1.5">
              <p className="font-semibold text-[#F8FAFC]">{currentUser.full_name}</p>
              <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                @{currentUser.username} ·{' '}
                <span className="font-medium text-[#E8C670]">{currentUser.role.replace('_', ' ')}</span>
              </p>
            </div>

            {switchError && (
              <div className="mb-1.5 px-3 py-2 rounded-xl mieruka-pill-kritis text-[11px]">
                {switchError}
              </div>
            )}

            {otherAccounts.length > 0 && (
              <div className="py-1.5 border-b border-white/[0.08] mb-1 space-y-1">
                <span className="px-3 py-0.5 text-[11px] font-medium text-[#71717A] block">
                  Ganti akun tanpa logout
                </span>
                {otherAccounts.map((acc) => {
                  const hasReadySession = hasAccountSessionTokens(acc.username);
                  const isBusy = switchingUsername === acc.username;
                  return (
                    <div
                      key={acc.username}
                      className="flex items-center gap-1 rounded-xl hover:bg-[#D4AF37]/10 border border-transparent hover:border-[#D4AF37]/25 pr-1.5"
                    >
                      <button
                        type="button"
                        disabled={Boolean(switchingUsername)}
                        onClick={() => void handleInstantSwitchAccount(acc)}
                        className="luxury-tactile flex-1 px-3 py-2 flex items-center justify-between text-left cursor-pointer disabled:opacity-50 min-w-0"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#F8FAFC] truncate">{acc.full_name}</p>
                          <p className="text-[10px] text-[#A1A1AA] truncate">
                            @{acc.username} · {acc.role.replace('_', ' ')}
                          </p>
                        </div>
                        <span
                          className={`ml-2 px-1.5 py-0.5 rounded text-[9px] font-medium shrink-0 ${
                            hasReadySession
                              ? 'mieruka-pill-normal'
                              : 'bg-white/[0.06] text-[#A1A1AA]'
                          }`}
                        >
                          {isBusy ? 'Pindah' : hasReadySession ? 'Instan' : 'Verif'}
                        </span>
                      </button>
                      <button
                        type="button"
                        title="Hapus akun tersimpan dari perangkat"
                        onClick={() => {
                          removeAccountSessionTokens(acc.username);
                          removeSavedAccount(acc.username);
                        }}
                        className="w-6 h-6 rounded-lg hover:bg-red-500/15 text-[#71717A] hover:text-[#FCA5A5] flex items-center justify-center cursor-pointer shrink-0"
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
                className="luxury-tactile w-full px-3 py-2 rounded-xl hover:bg-white/[0.05] flex items-center gap-2 text-[#E4E4E7] font-medium cursor-pointer"
              >
                <FlaticonIcon name="user-add" size="sm" className="text-[#E8C670]" /> Tambah Akun Lain
              </button>

              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setShowChangePw(true);
                }}
                className="luxury-tactile w-full px-3 py-2 rounded-xl hover:bg-white/[0.05] flex items-center gap-2 text-[#E4E4E7] font-medium cursor-pointer"
              >
                <FlaticonIcon name="key" size="sm" className="text-amber-400" /> Ganti Password Saya
              </button>

              <button
                type="button"
                onClick={async () => {
                  setOpen(false);
                  removeAccountSessionTokens(currentUser.username);
                  await supabase.auth.signOut();
                  logoutCurrent();
                }}
                className="luxury-tactile w-full px-3 py-2 rounded-xl hover:bg-red-500/15 flex items-center gap-2 text-[#FCA5A5] font-semibold cursor-pointer"
              >
                <FlaticonIcon name="sign-out-alt" size="sm" /> Keluar (Logout)
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Ganti Password Sendiri */}
      <AnimatePresence>
        {showChangePw && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 z-50"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              onSubmit={handleSaveNewPassword}
              className="bg-[#181C26] rounded-2xl max-w-sm w-full p-5 shadow-[var(--shadow-luxury-popover)] border border-[#D4AF37]/25 space-y-4"
            >
              <h3 className="font-semibold text-[#F8FAFC] text-base">Ganti Password</h3>
              <LuxuryInput
                label="Password Baru (minimal 6 karakter)"
                icon="lock"
                type="password"
                required
                minLength={6}
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="Masukkan password baru"
              />
              <div className="flex justify-end gap-2">
                <TactileButton
                  variant="secondary"
                  onClick={() => setShowChangePw(false)}
                  className="px-4 py-2 text-xs"
                >
                  Batal
                </TactileButton>
                <TactileButton
                  type="submit"
                  variant="gold"
                  disabled={savingPw}
                  className="px-4 py-2 text-xs"
                >
                  {savingPw ? 'Menyimpan' : 'Simpan Password'}
                </TactileButton>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
