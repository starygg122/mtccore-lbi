import React, { useState } from 'react';
import { Eye, EyeOff, Wrench, QrCode, X, Lock, User } from 'lucide-react';
import { supabase } from '../supabaseClient'; // <-- Tambahkan baris ini di paling atas file

export default function LoginPage({ onLoginSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      // Coba lewat Vercel Function jika sudah online
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });

      if (res.ok) {
        const data = await res.json();
        onLoginSuccess(data.user);
        return;
      }

      // Fallback langsung ke Supabase saat running di localhost (npm run dev)
      const { data: users, error: sbErr } = await supabase
        .from('app_users')
        .select('id, username, full_name, role, is_active')
        .eq('username', username.trim())
        .eq('password', password.trim());

      if (sbErr) {
        throw new Error(`Supabase Error: ${sbErr.message} (Kode: ${sbErr.code})`);
      }

      if (!users || users.length === 0) {
        throw new Error('Data tidak ditemukan di app_users (cek RLS / GRANT akses tabel atau ejaan).');
      }

      const user = users[0];
      if (!user.is_active) {
        throw new Error('Akun dinonaktifkan oleh Super Admin.');
      }

      onLoginSuccess(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="max-w-5xl w-full bg-white rounded-3xl shadow-xl overflow-hidden grid grid-cols-1 md:grid-cols-12 border border-slate-200">
        
        {/* Sisi Kiri: Foto Engineer & Pabrik */}
        <div className="md:col-span-5 relative min-h-[260px] md:min-h-[600px] bg-slate-900 flex flex-col justify-between p-8 text-white">
          <img
            src="https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&w=900&q=80"
            alt="Maintenance Engineer di Pabrik"
            className="absolute inset-0 w-full h-full object-cover opacity-65"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-900/30 to-slate-950/50" />

          <div className="relative z-10 flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center shadow-lg">
              <Wrench className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="font-bold text-lg tracking-tight block leading-none">MTCCore LBI</span>
              <span className="text-xs text-slate-300">PT Laukita Bersama Indonesia</span>
            </div>
          </div>

          <div className="relative z-10">
            <blockquote className="text-lg font-medium leading-snug mb-3">
              “Sistem monitoring suhu & utilitas pabrik yang presisi, cepat, dan terintegrasi.”
            </blockquote>
            <p className="text-sm font-semibold text-blue-300">Maintenance Engineering</p>
            <p className="text-xs text-slate-300">Cold Storage, Chiller & Production Area</p>
          </div>
        </div>

        {/* Sisi Kanan: Form Login Light Clean */}
        <div className="md:col-span-7 p-8 sm:p-14 flex flex-col justify-center relative">
          <div className="max-w-md w-full mx-auto">
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-2">
              Selamat Datang di MTCCore LBI
            </h1>
            <p className="text-slate-500 text-sm mb-8">
              Silakan masuk menggunakan akun operator atau engineer Anda.
            </p>

            {error && (
              <div className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-medium">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Username
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Contoh: stary atau superadmin"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-100 outline-none text-sm transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan password"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-100 outline-none text-sm transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowForgot(true)}
                  className="text-sm font-semibold text-blue-600 hover:text-blue-700 hover:underline"
                >
                  Lupa password?
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm shadow-md shadow-blue-600/20 transition disabled:opacity-60 cursor-pointer"
              >
                {loading ? 'Memverifikasi...' : 'Log in'}
              </button>
            </form>

           {/* Info Akun Demo untuk Testing */} 
            <div className="mt-8 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">Akun Demo Tersedia:</p>
              <p>• Super Admin: <code className="text-blue-600">superadmin</code> / <code className="text-blue-600">stary122</code></p>
              <p>• Admin MTC: <code className="text-blue-600">bayuss</code> / <code className="text-blue-600">stary123</code></p>
            </div>
          </div> 

          {/* Modal / Popup Lupa Password */}
          {showForgot && (
            <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
              <div className="bg-white rounded-2xl max-w-sm w-full p-6 text-center shadow-2xl border border-slate-200 relative">
                <button
                  onClick={() => setShowForgot(false)}
                  className="absolute right-4 top-4 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-5 h-5" />
                </button>
                <div className="w-28 h-28 mx-auto mb-4 bg-slate-100 rounded-xl flex items-center justify-center border border-slate-200">
                  <QrCode className="w-20 h-20 text-slate-800" />
                </div>
                <h3 className="font-bold text-slate-900 text-base mb-1">Reset Password Akun</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Lupa password? Hubungi <span className="font-bold text-blue-600">Super_Admin</span> untuk reset password. Super_Admin akan mereset akun Anda. Terima kasih.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}