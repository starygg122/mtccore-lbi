import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, LogOut, UserPlus, KeyRound, Check } from 'lucide-react';
import { useTabStore } from '../../stores/useTabStore';
import { supabase } from '../../lib/supabase';

export const AccountMenu: React.FC = () => {
  const {
    currentUser,
    savedAccounts,
    switchAccount,
    logoutCurrent,
    setAddAccountModalOpen,
  } = useTabStore();

  const [open, setOpen] = useState(false);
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

  const handleSaveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw.length < 6) {
      alert('Password minimal 6 karakter.');
      return;
    }
    setSavingPw(true);
    const { error } = await supabase
      .from('users')
      .update({ password: newPw })
      .eq('id', currentUser.id);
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
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 px-2.5 py-1 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 transition cursor-pointer"
      >
        <div className="w-6 h-6 rounded-lg bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center">
          {currentUser.full_name.slice(0, 2).toUpperCase()}
        </div>
        <div className="text-left hidden sm:block">
          <p className="text-[11px] font-bold text-slate-800 leading-none">
            {currentUser.full_name}
          </p>
          <p className="text-[10px] text-slate-500 uppercase mt-0.5 leading-none">
            {currentUser.role.replace('_', ' ')}
          </p>
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-64 bg-white rounded-2xl shadow-2xl border border-slate-200 p-2 z-50 text-xs">
          <div className="px-3 py-2 border-b border-slate-100">
            <p className="font-bold text-slate-900">{currentUser.full_name}</p>
            <p className="text-[11px] text-slate-500">
              @{currentUser.username} • <span className="font-semibold text-blue-600">{currentUser.role}</span>
            </p>
          </div>

          {otherAccounts.length > 0 && (
            <div className="py-1.5 border-b border-slate-100">
              <span className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Ganti Akun Cepat
              </span>
              {otherAccounts.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  onClick={() => {
                    switchAccount(acc.username);
                    setOpen(false);
                  }}
                  className="w-full px-3 py-2 rounded-xl hover:bg-blue-50 flex items-center justify-between text-left transition cursor-pointer"
                >
                  <div>
                    <p className="font-semibold text-slate-800">{acc.full_name}</p>
                    <p className="text-[10px] text-slate-400">{acc.role}</p>
                  </div>
                  <Check className="w-3.5 h-3.5 text-transparent" />
                </button>
              ))}
            </div>
          )}

          <div className="py-1 space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setAddAccountModalOpen(true);
              }}
              className="w-full px-3 py-2 rounded-xl hover:bg-slate-100 flex items-center gap-2 text-slate-700 font-medium cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5 text-blue-600" /> Tambah Akun Lain
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setShowChangePw(true);
              }}
              className="w-full px-3 py-2 rounded-xl hover:bg-slate-100 flex items-center gap-2 text-slate-700 font-medium cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-amber-600" /> Ganti Password Saya
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                logoutCurrent();
              }}
              className="w-full px-3 py-2 rounded-xl hover:bg-red-50 flex items-center gap-2 text-red-600 font-semibold cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Keluar (Logout)
            </button>
          </div>
        </div>
      )}

      {/* Modal Ganti Password Sendiri */}
      {showChangePw && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSaveNewPassword}
            className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4"
          >
            <h3 className="font-bold text-slate-900 text-base">Ganti Password</h3>
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">
                Password Baru (minimal 6 karakter)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowChangePw(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingPw}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                {savingPw ? 'Menyimpan...' : 'Simpan Password'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};