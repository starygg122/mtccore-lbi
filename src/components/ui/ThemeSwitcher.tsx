import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useThemeStore, type ThemeMode } from '../../stores/useThemeStore';

const OPTIONS: ReadonlyArray<{
  mode: ThemeMode;
  label: string;
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { mode: 'light', label: 'Terang', Icon: Sun },
  { mode: 'dark', label: 'Gelap', Icon: Moon },
  { mode: 'system', label: 'Sistem', Icon: Monitor },
];

export const ThemeSwitcher: React.FC<{ className?: string }> = React.memo(({ className = '' }) => {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  return (
    <div
      role="group"
      aria-label="Pilih tema tampilan"
      className={`inline-flex items-center p-0.5 h-8 rounded-lg bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 shrink-0 ${className}`}
    >
      {OPTIONS.map(({ mode, label, Icon }) => {
        const active = theme === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => setTheme(mode)}
            aria-pressed={active}
            title={`Tema: ${label}`}
            className={`h-6.5 px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
              active
                ? 'bg-white dark:bg-[#1e293b] text-[#0f172a] dark:text-amber-300 shadow-xs border border-slate-200/80 dark:border-amber-500/35'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            <span className="hidden xl:inline">{label}</span>
          </button>
        );
      })}
    </div>
  );
});

ThemeSwitcher.displayName = 'ThemeSwitcher';
