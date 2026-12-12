import React from 'react';
import { FlaticonIcon } from './FlaticonIcon';
import { isChunkLoadError, triggerSafeChunkReload } from '../../utils/chunkReloadGuard';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isChunkError: boolean;
}

/**
 * Penangkap error runtime React agar sub-halaman tidak menyebabkan layar hitam total.
 * Otomatis memicu hard reload aman (anti-loop 10 detik) jika terjadi chunk mismatch pasca deploy.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isChunkError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const msg = error?.message || 'Terjadi kesalahan saat merender tampilan.';
    return {
      hasError: true,
      errorMessage: msg,
      isChunkError: isChunkLoadError(msg),
    };
  }

  componentDidCatch(error: Error) {
    if (isChunkLoadError(error?.message)) {
      triggerSafeChunkReload();
    }
  }

  handleRetry = () => {
    if (this.state.isChunkError) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: '', isChunkError: false });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl bg-[#0E1117] border border-red-500/30 p-6 space-y-3">
          <div className="flex items-center gap-2.5 text-red-400">
            <FlaticonIcon name="shield-exclamation" variant="sr" size="md" />
            <h2 className="text-sm font-semibold">
              {this.state.isChunkError
                ? 'Pembaruan Aplikasi Tersedia'
                : this.props.title || 'Gagal Memuat Tampilan'}
            </h2>
          </div>
          {this.state.isChunkError ? (
            <p className="text-xs text-[#CBD5E1] leading-relaxed">
              Versi terbaru MTCCore LBI baru saja diterapkan di server sehingga modul lama perlu dimuat ulang. Klik tombol di bawah untuk menyegarkan halaman.
            </p>
          ) : null}
          <p className="text-xs text-[#A1A1AA] font-mono break-all">
            {this.state.errorMessage}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-3.5 py-1.5 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-xs font-semibold text-[#F3DC99] hover:bg-[#D4AF37]/25 transition-colors cursor-pointer"
            >
              {this.state.isChunkError ? 'Muat Ulang Versi Terbaru' : 'Coba Muat Ulang'}
            </button>
            {!this.state.isChunkError && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-3.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.10] text-xs font-semibold text-[#CBD5E1] hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                Hard Reload Halaman
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
