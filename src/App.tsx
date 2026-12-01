import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SidebarPopover } from './components/workspace/SidebarPopover';
import { WorkspaceTabs } from './components/workspace/WorkspaceTabs';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { useTabStore } from './stores/useTabStore';
import { LoginScreen } from './components/auth/LoginScreen';
import { AccountMenu } from './components/auth/AccountMenu';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      refetchOnWindowFocus: false,
    },
  },
});

const WorkspaceShell: React.FC = () => {
  useRealtimeSync();
  const { currentUser, isAddAccountModalOpen, setAddAccountModalOpen } = useTabStore();

  // Jika belum login, tampilkan layar Login asli
  if (!currentUser) {
    return <LoginScreen />;
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-50 text-slate-900">
      {/* Compact Top Application Header */}
      <header className="h-11 bg-white border-b border-slate-200 px-4 flex items-center justify-between shrink-0 z-30">
        <div className="flex items-center gap-2">
          <span className="font-bold text-xs tracking-wide text-slate-800">
            MTCCore LBI • PT Laukita Bersama Indonesia
          </span>
          <span className="hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            Realtime Sync Active
          </span>
        </div>

        {/* Account Switcher & Profil Pojok Kanan Atas */}
        <AccountMenu />
      </header>

      {/* Main MDI Area: Left Sidebar + Keep-Alive Tabs */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <SidebarPopover />
        <WorkspaceTabs />
      </div>

      {/* Modal Tambah Akun Tanpa Logout */}
      {isAddAccountModalOpen && (
        <LoginScreen
          isModalMode
          onCloseModal={() => setAddAccountModalOpen(false)}
        />
      )}
    </div>
  );
};

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <WorkspaceShell />
    </QueryClientProvider>
  );
}