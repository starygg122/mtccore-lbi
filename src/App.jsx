import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';
import LoginPage from './components/LoginPage';
import InputSuhuTab from './components/InputSuhuTab';
import RiwayatSuhuTab from './components/RiwayatSuhuTab';
import AturShiftTab from './components/AturShiftTab';
import SettingBatasTab from './components/SettingBatasTab';
import ManajemenUserTab from './components/ManajemenUserTab';
import { LogOut, Thermometer } from 'lucide-react';

export default function App() {
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('cmms_user');
    return saved ? JSON.parse(saved) : null;
  });
  const [activeTab, setActiveTab] = useState('input');
  const [items, setItems] = useState([]);

  useEffect(() => {
    if (user) {
      fetchMasterItems();
    }
  }, [user]);

  const fetchMasterItems = async () => {
    const { data } = await supabase
      .from('monitoring_items')
      .select('*')
      .order('sort_order', { ascending: true });
    if (data) setItems(data);
  };

  const handleLogin = (userData) => {
    setUser(userData);
    localStorage.setItem('cmms_user', JSON.stringify(userData));
  };

  const handleLogout = () => {
    setUser(null);
    localStorage.removeItem('cmms_user');
  };

  if (!user) {
    return <LoginPage onLoginSuccess={handleLogin} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navbar */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shadow-xs">
            <Thermometer className="w-4 h-4" />
          </div>
          <span className="font-bold text-slate-900 text-base">Monitoring Suhu</span>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-slate-500 hidden sm:inline">
            {user.full_name} (<strong className="uppercase">{user.role}</strong>)
          </span>
          <button
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-red-50 hover:text-red-600 hover:border-red-200 active:scale-95 text-xs font-semibold text-slate-600 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Keluar
          </button>
        </div>
      </header>

      {/* Sub-Navigation Pills */}
      <nav className="bg-white border-b border-slate-200 px-4 sm:px-6 py-2.5 flex items-center gap-2 overflow-x-auto">
        <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase mr-2 shrink-0">
          MONITORING SUHU
        </span>
        {[
          { id: 'input', label: 'Input Monitoring Suhu' },
          { id: 'riwayat', label: 'Riwayat Suhu' },
          { id: 'shift', label: 'Atur Shift MTC' },
          { id: 'setting', label: 'Setting Batas Min & Max' },
          ...(user.role === 'super_admin' ? [{ id: 'users', label: 'Manajemen User & Password' }] : []),
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all active:scale-95 shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'bg-blue-600 text-white shadow-xs scale-102'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Main Content dengan Key agar animasi bounce-down selalu berjalan saat ganti tab */}
      <main key={activeTab} className="flex-1 p-4 sm:p-6">
        {activeTab === 'input' && <InputSuhuTab user={user} items={items} />}
        {activeTab === 'riwayat' && <RiwayatSuhuTab user={user} />}
        {activeTab === 'shift' && <AturShiftTab user={user} />}
        {activeTab === 'setting' && <SettingBatasTab items={items} onRefresh={fetchMasterItems} />}
        {activeTab === 'users' && user.role === 'super_admin' && <ManajemenUserTab currentUser={user} />}
      </main>
    </div>
  );
}