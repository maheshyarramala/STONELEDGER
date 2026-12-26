import { CheckCircle2, RefreshCw, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, useSWUpdate } from '@/src/hooks/usePWA';
import { Button } from '@/src/components/ui/button';

export function PWAStatusBar() {
  const isOnline = useOnlineStatus();
  const { needRefresh, offlineReady, updateNow, dismissUpdate, dismissOfflineReady } = useSWUpdate();

  if (isOnline && !needRefresh && !offlineReady) {
    return null;
  }

  return (
    <div className="space-y-0 border-b border-border bg-card">
      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start justify-between gap-2 bg-amber-50 px-3.5 py-2 text-xs text-amber-950 sm:items-center sm:px-6"
        >
          <div className="flex items-start gap-2 sm:items-center">
            <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 sm:mt-0" aria-hidden="true" />
            <span>
              <strong>Offline:</strong> StoneLedger uses a shared Cloudflare D1 cloud database. Reading or saving records requires an internet connection; changes are not queued locally.
            </span>
          </div>
        </div>
      )}

      {needRefresh && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 bg-navy-900 px-3.5 py-2.5 text-xs text-white sm:px-6"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 shrink-0 text-blue-300" aria-hidden="true" />
            <span>
              A new version of StoneLedger is ready. Save any open form before reloading.
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-8 px-2.5 text-xs"
              onClick={updateNow}
            >
              Reload to Update
            </Button>
            <button
              type="button"
              onClick={dismissUpdate}
              aria-label="Dismiss update notice"
              className="shrink-0 rounded p-1.5 text-slate-300 hover:bg-navy-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {offlineReady && !needRefresh && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-2 bg-emerald-50 px-3.5 py-1.5 text-xs text-emerald-950 sm:px-6 sm:py-2"
        >
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
            <span className="leading-snug">App shell cached for faster loading. Reading or saving records requires Cloudflare D1 connectivity.</span>
          </div>
          <button
            type="button"
            onClick={dismissOfflineReady}
            aria-label="Dismiss offline ready notice"
            className="shrink-0 rounded p-1.5 text-emerald-800 hover:bg-emerald-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
