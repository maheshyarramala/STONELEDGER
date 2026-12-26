import React from 'react';
import { Cloud, CloudOff, LogOut, Menu, RefreshCw } from 'lucide-react';
import { NAV_GROUPS, NAV_MODULES, getModuleById, type ModuleId } from '@/src/config/navigation';
import { Button } from '@/src/components/ui/button';
import { Sheet, SheetContent } from '@/src/components/ui/sheet';
import { PWAStatusBar } from '@/src/components/pwa/PWAStatusBar';
import { cn } from '@/src/lib/utils';

interface BrandMarkProps {
  compact?: boolean;
}

export function BrandMark({ compact = false }: BrandMarkProps) {
  return (
    <div className="flex items-center gap-2.5">
      <svg
        width="30"
        height="30"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <rect width="32" height="32" rx="7" fill="#1D4ED8" />
        <path d="M7 11.5L16 7L25 11.5L16 16L7 11.5Z" fill="#FFFFFF" />
        <path d="M7 16.5L16 21L25 16.5" stroke="#DBEAFE" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M7 21.5L16 26L25 21.5" stroke="#93C5FD" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {!compact && (
        <div className="min-w-0">
          <div className="font-display text-[15px] font-bold tracking-[0.04em] text-white whitespace-nowrap leading-none">
            STONELEDGER
          </div>
          <div className="mt-1 text-[11px] text-slate-300 whitespace-nowrap leading-none">
            Supply &amp; GST ERP
          </div>
        </div>
      )}
    </div>
  );
}

interface SidebarContentProps {
  activeModule: ModuleId;
  onSelect: (id: ModuleId) => void;
  activeFY: string;
  user?: { username: string; email: string };
  onSignOut?: () => void;
}

function SidebarContent({ activeModule, onSelect, activeFY, user, onSignOut }: SidebarContentProps) {
  return (
    <div className="flex h-full flex-col bg-navy-900 text-slate-100">
      <div className="flex h-16 shrink-0 items-center px-5 border-b border-navy-800">
        <BrandMark />
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => {
          const items = NAV_MODULES.filter((item) => item.group === group.id);
          return (
            <div key={group.id}>
              <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-slate-400">
                {group.label}
              </div>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeModule === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onSelect(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13.5px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400',
                          isActive
                            ? 'bg-navy-700 font-semibold text-white'
                            : item.status === 'ready'
                              ? 'text-slate-200 hover:bg-navy-800 hover:text-white'
                              : 'text-slate-300/85 hover:bg-navy-800 hover:text-white'
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate flex-1">{item.label}</span>
                        {item.status === 'planned' && (
                          <span className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                            B{item.bundle}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-navy-800 px-5 py-3.5 text-xs text-slate-300 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span>Active FY</span>
          <span className="font-mono font-medium text-white tabular-nums">{activeFY}</span>
        </div>
        <div className="text-[11px] text-slate-400">
          Shared Cloudflare D1 database
        </div>
        {user && (
          <div className="flex items-center justify-between gap-2 border-t border-navy-800 pt-2">
            <span className="truncate text-[11px] text-slate-200" title={user.email}>
              {user.username}
            </span>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-300 hover:bg-navy-800 hover:text-white"
              >
                <LogOut className="h-3 w-3" aria-hidden="true" />
                Sign out
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface AppShellProps {
  activeModule: ModuleId;
  onSelectModule: (id: ModuleId) => void;
  activeFY: string;
  user?: { username: string; email: string };
  cloudRecordCount?: number;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSignOut?: () => void;
  children: React.ReactNode;
}

export function AppShell({
  activeModule,
  onSelectModule,
  activeFY,
  user,
  cloudRecordCount,
  refreshing = false,
  onRefresh,
  onSignOut,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [isOnline, setIsOnline] = React.useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  React.useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const currentModule = getModuleById(activeModule);

  const handleSelect = (id: ModuleId) => {
    onSelectModule(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Desktop fixed navy sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[256px] lg:block border-r border-navy-800">
        <SidebarContent
          activeModule={activeModule}
          onSelect={handleSelect}
          activeFY={activeFY}
          user={user}
          onSignOut={onSignOut}
        />
      </aside>

      {/* Mobile slide-over drawer */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="left" className="p-0" aria-describedby={undefined}>
          <SidebarContent
            activeModule={activeModule}
            onSelect={handleSelect}
            activeFY={activeFY}
            user={user}
            onSignOut={onSignOut}
          />
        </SheetContent>
      </Sheet>

      {/* Main content area */}
      <div className="flex min-h-screen flex-col lg:pl-[256px]">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-border bg-card px-4 sm:px-6 lg:h-16">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden -ml-1.5 h-9 w-9"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </Button>

            <div className="min-w-0 flex items-center gap-2 text-sm">
              <span className="hidden sm:inline text-muted-foreground whitespace-nowrap">
                {currentModule.groupLabel}
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-display font-semibold text-foreground truncate">
                {currentModule.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div
              className="hidden sm:flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap"
              title="All business data is stored in the shared Cloudflare D1 cloud database."
            >
              {isOnline ? (
                <>
                  <Cloud className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>
                    Cloud Connected
                    {typeof cloudRecordCount === 'number' ? ` · ${cloudRecordCount}` : ''}
                  </span>
                </>
              ) : (
                <>
                  <CloudOff className="h-3.5 w-3.5 text-rose-700" aria-hidden="true" />
                  <span>Offline · Cloud Unavailable</span>
                </>
              )}
            </div>

            {onRefresh && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-9 w-9"
                disabled={refreshing}
                onClick={onRefresh}
                aria-label="Refresh cloud data"
                title="Refresh cloud data"
              >
                <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
              </Button>
            )}

            <Button
              type="button"
              variant={activeModule === 'settings' ? 'secondary' : 'navy'}
              size="sm"
              className="h-9 px-3 text-xs sm:text-sm"
              onClick={() => onSelectModule(activeModule === 'settings' ? 'dashboard' : 'settings')}
            >
              {activeModule === 'settings' ? 'Back to Dashboard' : 'Settings & Cloud'}
            </Button>
          </div>
        </header>

        <PWAStatusBar />

        <main className="flex-1 px-3.5 py-4 sm:px-6 sm:py-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1280px]">{children}</div>
        </main>

        <footer className="border-t border-border bg-card px-4 py-3 sm:px-6 lg:px-8 text-xs text-muted-foreground">
          <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-2">
            <span>STONELEDGER · Every Trip. Every Invoice. Every Rupee.</span>
            <span>Shared Cloudflare D1 database · Authenticated access</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
