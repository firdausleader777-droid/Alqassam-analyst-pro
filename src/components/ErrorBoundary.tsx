import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, isChunkError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const msg = String(error?.message || '').toLowerCase();
    const isChunkError =
      msg.includes('failed to fetch dynamically imported module') ||
      msg.includes('loading chunk') ||
      msg.includes('chunkloaderror') ||
      msg.includes('importing a module script failed');
    return { hasError: true, isChunkError };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('App error boundary caught:', error, info.componentStack);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleSafeCacheReset = (): void => {
    try {
      // Clear only temporary sync caches; preserve local printer & device settings
      const keysToRemove = [
        'aq_last_product_sync_time',
        'aq_last_transaction_sync_time',
        'aq_last_purchase_sync_time',
        'aq_last_expense_sync_time',
        'aq_last_stock_out_sync_time',
        'aq_has_seeded_cloud_products'
      ];
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center shadow-2xl space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-white">
              {this.state.isChunkError
                ? 'Versi Baru Aplikasi Tersedia'
                : 'Tampilan Mengalami Gangguan Sementara'}
            </h1>
            <p className="text-xs leading-relaxed text-slate-400">
              {this.state.isChunkError
                ? 'Aplikasi baru saja diperbarui. Muat ulang halaman untuk membuka versi terbaru — data toko Anda tetap aman di cloud.'
                : 'Tenang, data penjualan dan pengaturan printer Anda tetap aman. Silakan muat ulang halaman untuk melanjutkan.'}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 justify-center pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Muat Ulang Halaman
            </button>
            <button
              type="button"
              onClick={this.handleSafeCacheReset}
              className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-750 transition-colors cursor-pointer"
            >
              Segarkan Cache Sinkron
            </button>
          </div>
        </div>
      </div>
    );
  }
}
