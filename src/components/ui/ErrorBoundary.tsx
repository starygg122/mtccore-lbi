import React from 'react';
import { FlaticonIcon } from './FlaticonIcon';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Penangkap error runtime React agar sub-halaman tidak menyebabkan layar hitam total.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Terjadi kesalahan saat merender tampilan.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl bg-[#0E1117] border border-red-500/30 p-6 space-y-3">
          <div className="flex items-center gap-2.5 text-red-400">
            <FlaticonIcon name="shield-exclamation" variant="sr" size="md" />
            <h2 className="text-sm font-semibold">
              {this.props.title || 'Gagal Memuat Tampilan'}
            </h2>
          </div>
          <p className="text-xs text-[#A1A1AA] font-mono break-all">
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: '' })}
            className="px-3.5 py-1.5 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-xs font-semibold text-[#F3DC99] hover:bg-[#D4AF37]/25 transition-colors cursor-pointer"
          >
            Coba Muat Ulang
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
