import React from 'react';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { isChunkLoadError, triggerSafeChunkReload } from '../../utils/chunkReloadGuard';

interface TabErrorBoundaryProps {
  children: React.ReactNode;
  tabId: string;
  tabTitle?: string;
}

interface TabErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  componentStack: string;
  isChunkError: boolean;
  resetCounter: number;
}

/**
 * Error Boundary per-tab (anti-blank screen).
 * Mengisolasi runtime error agar hanya tab yang bermasalah yang menampilkan fallback,
 * sementara tab lain di WorkspaceTabs tetap dapat diklik dan digunakan normal.
 */
export class TabErrorBoundary extends React.Component<
  TabErrorBoundaryProps,
  TabErrorBoundaryState
> {
  constructor(props: TabErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      errorStack: '',
      componentStack: '',
      isChunkError: false,
      resetCounter: 0,
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<TabErrorBoundaryState> {
    const rawMsg =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message || '')
        : '';
    const msg = rawMsg.trim() || 'Terjadi kesalahan runtime saat merender halaman.';
    return {
      hasError: true,
      errorMessage: msg,
      errorStack: error instanceof Error ? error.stack || '' : '',
      isChunkError: isChunkLoadError(msg),
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error(`[TabErrorBoundary] Error pada tab "${this.props.tabTitle || this.props.tabId}":`, error, info);
    this.setState({
      componentStack: info?.componentStack || '',
    });
    if (isChunkLoadError(error)) {
      triggerSafeChunkReload();
    }
  }

  handleReloadTab = () => {
    if (this.state.isChunkError) {
      window.location.reload();
      return;
    }
    this.setState((prev) => ({
      hasError: false,
      errorMessage: '',
      errorStack: '',
      componentStack: '',
      isChunkError: false,
      resetCounter: prev.resetCounter + 1,
    }));
  };

  render() {
    if (this.state.hasError) {
      const technicalDetail = [
        this.state.errorMessage,
        this.state.errorStack,
        this.state.componentStack ? `\nComponent Stack:${this.state.componentStack}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      return (
        <div className="w-full h-full min-h-[320px] flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#152033] border border-rose-200 dark:border-rose-500/35 shadow-[var(--shadow-luxury-card)] p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 flex items-center justify-center shrink-0 text-rose-600 dark:text-rose-400">
                <FlaticonIcon name="shield-exclamation" variant="sr" size="lg" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                {this.props.tabTitle && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/70 text-[10px] font-medium text-[#475569] dark:text-slate-300">
                    Tab: {this.props.tabTitle}
                  </span>
                )}
                <h2 className="text-sm sm:text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  {this.state.isChunkError
                    ? 'Pembaruan Aplikasi Tersedia'
                    : 'Terjadi kendala saat memuat halaman ini'}
                </h2>
                <p className="text-xs text-[#475569] dark:text-slate-400 leading-relaxed">
                  {this.state.isChunkError
                    ? 'Versi terbaru MTCCore LBI baru saja diterapkan di server sehingga modul lama perlu dimuat ulang.'
                    : 'Tab lain tetap dapat digunakan seperti biasa. Klik tombol di bawah untuk memuat ulang tab ini.'}
                </p>
              </div>
            </div>

            <details className="rounded-xl bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 overflow-hidden">
              <summary className="px-3.5 py-2 text-[11px] font-semibold text-[#475569] dark:text-slate-300 cursor-pointer select-none hover:text-[#0f172a] dark:hover:text-[#f8fafc] transition-colors">
                Detail Error Teknis (Debugging)
              </summary>
              <div className="px-3.5 pb-3 pt-1 border-t border-slate-200 dark:border-slate-800">
                <pre className="text-[11px] leading-relaxed font-mono text-rose-700 dark:text-rose-300 whitespace-pre-wrap break-words max-h-52 overflow-y-auto">
                  {technicalDetail || 'Tidak ada detail teknis tambahan.'}
                </pre>
              </div>
            </details>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleReloadTab}
                className="luxury-tactile px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 dark:bg-[#f59e0b] dark:hover:bg-amber-400 text-white dark:text-[#0f172a] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 transition-colors"
              >
                <FlaticonIcon name="refresh" size="xs" />
                <span>{this.state.isChunkError ? 'Muat Ulang Versi Terbaru' : 'Muat Ulang Tab'}</span>
              </button>
              {!this.state.isChunkError && (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="luxury-tactile px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/70 text-xs font-medium text-[#475569] dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer transition-colors"
                >
                  Muat Ulang Aplikasi
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return <React.Fragment key={this.state.resetCounter}>{this.props.children}</React.Fragment>;
  }
}
