import React, { useEffect, useRef } from 'react';
import {
  Activity,
  Bell,
  BellRing,
  Bot,
  CandlestickChart,
  Cloud,
  CloudOff,
  Cpu,
  Globe,
  LayoutDashboard,
  Lock,
  Moon,
  Radar,
  Zap,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
} from 'lucide-react';
import { TabKey } from '../types/nexus';

interface TopNavProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  wsConnected: boolean;
  latencyMs?: number | null;
  mobileBottomNav: boolean;
  scanProgress: { running: boolean; done: number; total: number; currentSymbol: string };
  calibrationProgress?: {
    running: boolean;
    phase: string;
    round: number;
    maxRounds: number;
    bestWinRate: number;
    fetchDone: number;
    fetchTotal: number;
  } | null;
  calibrationLocked?: boolean;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  onCloudAuthClick?: () => void;
  notificationsActive?: boolean;
  onNotificationClick?: () => void;
}

const TABS: {
  key: TabKey;
  label: string;
  shortLabel: string;
  pageTitle: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { key: 'DASHBOARD', label: 'DASHBOARD', shortLabel: 'Özet', pageTitle: 'Piyasa Özeti', icon: LayoutDashboard },
  { key: 'GRAFİK', label: 'GRAFİK', shortLabel: 'Grafik', pageTitle: 'Canlı Grafik', icon: CandlestickChart },
  { key: 'TARAYICI', label: 'TARAYICI', shortLabel: 'Tarayıcı', pageTitle: 'Tarayıcı', icon: Radar },
  { key: 'SCALP', label: 'SCALP', shortLabel: 'Scalp', pageTitle: 'Scalp Tarayıcı (K1–K5)', icon: Zap },
  { key: 'KALİBRASYON', label: 'KALİBRASYON', shortLabel: 'Kalibre', pageTitle: 'Kalibrasyon', icon: SlidersHorizontal },
  { key: 'MAKRO', label: 'MAKRO', shortLabel: 'Makro', pageTitle: 'Makro Piyasa', icon: Globe },
  { key: 'ANALİZ', label: 'ANALİZ', shortLabel: 'Analiz', pageTitle: 'Derin Analiz', icon: Activity },
  { key: 'AI', label: 'AI ANALİZ', shortLabel: 'AI', pageTitle: 'AI İndikatör Analizi', icon: Sparkles },
  { key: 'KOMUTAN', label: 'AI KOMUTAN', shortLabel: 'Komutan', pageTitle: 'NEXUS AI Komutan', icon: Bot },
  { key: 'QUANT', label: 'QUANT', shortLabel: 'Quant', pageTitle: 'Quant Intelligence', icon: Cpu },
  { key: 'AYAR', label: 'AYAR', shortLabel: 'Ayar', pageTitle: 'Ayarlar & Veri', icon: Settings },
];

export const TopNav: React.FC<TopNavProps> = React.memo(({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  wsConnected,
  latencyMs,
  mobileBottomNav,
  scanProgress,
  calibrationProgress,
  calibrationLocked,
  cloudUserEmail,
  cloudSyncing,
  onCloudAuthClick,
  notificationsActive,
  onNotificationClick,
}) => {
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const el = tabRefs.current[activeTab];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeTab]);

  const activeMeta = TABS.find((t) => t.key === activeTab);

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0b101b]/95 backdrop-blur-md pt-safe px-safe">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 sm:gap-3 px-3 sm:px-5 h-11 sm:h-12">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('DASHBOARD')}
            className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            NEXUS QE
          </button>

          {/* Zone 2: Desktop Tabs (or Mobile Active Title when Bottom Bar is Active) */}
          {mobileBottomNav && (
            <div className="md:hidden flex-1 min-w-0 text-center">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate block">
                {activeMeta?.pageTitle}
              </span>
            </div>
          )}

          <nav
            aria-label="Ana sekmeler"
            className={`${
              mobileBottomNav ? 'hidden md:flex' : 'flex'
            } flex-1 min-w-0 items-center gap-0.5 sm:gap-1 overflow-x-auto no-scrollbar scroll-x-smooth scroll-px-2 pr-2`}
          >
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  ref={(el) => {
                    tabRefs.current[t.key] = el;
                  }}
                  type="button"
                  onClick={() => onSelectTab(t.key)}
                  className={`relative px-1.5 sm:px-2.5 py-2 text-[10.5px] sm:text-xs font-semibold tracking-tight sm:tracking-wide whitespace-nowrap shrink-0 transition-colors cursor-pointer min-h-[40px] flex items-center gap-1.5 ${
                    active
                      ? 'text-sky-600 dark:text-sky-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 hidden lg:inline shrink-0" strokeWidth={active ? 2.2 : 1.75} />
                  <span className="sm:hidden">{t.shortLabel}</span>
                  <span className="hidden sm:inline">{t.label}</span>
                  {t.key === 'TARAYICI' && scanProgress.running && (
                    <span className="font-mono text-[10px] text-amber-500">
                      {scanProgress.done}/{scanProgress.total}
                    </span>
                  )}
                  {t.key === 'KALİBRASYON' && calibrationProgress?.running && (
                    <span className="font-mono text-[10px] text-emerald-500 animate-pulse">
                      {calibrationProgress.phase === 'FETCHING'
                        ? `${calibrationProgress.fetchDone}/${calibrationProgress.fetchTotal}`
                        : calibrationProgress.bestWinRate > 0
                        ? `%${Math.round(calibrationProgress.bestWinRate)} · T${calibrationProgress.round}`
                        : `T${calibrationProgress.round}/${calibrationProgress.maxRounds}`}
                    </span>
                  )}
                  {t.key === 'KALİBRASYON' && !calibrationProgress?.running && calibrationLocked && (
                    <Lock className="w-3 h-3 text-emerald-500 shrink-0" aria-label="Sinyal & kalibrasyon kilitli" />
                  )}
                  {active && (
                    <span className="absolute bottom-0 left-1 right-1 sm:left-1.5 sm:right-1.5 h-0.5 bg-sky-600 dark:bg-sky-400" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Theme + Real WS & Latency Status */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {(() => {
              const isHighDelay = latencyMs != null && latencyMs > 2500;
              const isLiveOk = wsConnected && !isHighDelay;
              const statusLabel = !wsConnected
                ? 'REST (5s)'
                : isHighDelay
                ? `GECİKMELİ (${(latencyMs! / 1000).toFixed(1)}s)`
                : latencyMs != null
                ? `CANLI (${Math.round(latencyMs)}ms)`
                : 'CANLI';
              return (
                <span
                  title={
                    wsConnected
                      ? `WebSocket Canlı Akış${latencyMs != null ? ` · Gecikme: ${Math.round(latencyMs)}ms` : ''}`
                      : 'REST 5sn Polling Modu'
                  }
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold font-mono whitespace-nowrap tabular-nums ${
                    isLiveOk
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isLiveOk ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span className="hidden sm:inline">{statusLabel}</span>
                </span>
              );
            })()}

            {onNotificationClick && (
              <button
                type="button"
                onClick={onNotificationClick}
                aria-label="Bildirim sekmesini aç"
                title="Özel Sinyal, Formasyon, Katman & Sesli Bildirim Merkezi"
                className={`inline-flex items-center gap-1 px-2 py-1.5 min-h-[34px] text-[11px] font-semibold border rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  notificationsActive
                    ? 'border-sky-500/45 bg-sky-500/12 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {notificationsActive ? (
                  <BellRing className="w-3.5 h-3.5" />
                ) : (
                  <Bell className="w-3.5 h-3.5" />
                )}
                <span className="hidden lg:inline">Bildirim</span>
              </button>
            )}

            {onCloudAuthClick && (
              <button
                type="button"
                onClick={onCloudAuthClick}
                title={
                  cloudUserEmail
                    ? `Firebase Bulut Senkron Aktif (${cloudUserEmail})`
                    : 'Google ile giriş yapıp indikatörleri ve sinyalleri buluta kaydet'
                }
                className={`inline-flex items-center gap-1 px-2 py-1.5 min-h-[34px] text-[11px] font-semibold border rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  cloudUserEmail
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {cloudUserEmail ? (
                  <Cloud className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-pulse' : ''}`} />
                ) : (
                  <CloudOff className="w-3.5 h-3.5" />
                )}
                <span className="hidden lg:inline">{cloudUserEmail ? 'Bulut' : 'Giriş'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Tema değiştir"
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{theme === 'dark' ? 'AÇIK' : 'SİYAH'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Thumb Navigation Bar with Crisp Icons */}
      {mobileBottomNav && (
        <nav
          aria-label="Mobil alt navigasyon"
          className="md:hidden [@media(orientation:landscape)_and_(max-height:430px)]:hidden fixed bottom-0 left-0 right-0 z-40 flex flex-nowrap overflow-x-auto no-scrollbar items-stretch border-t border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-[#0b101b]/95 backdrop-blur-lg pb-safe shadow-[0_-4px_20px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.35)]"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => onSelectTab(t.key)}
                className={`relative flex shrink-0 min-w-[56px] flex-1 flex-col items-center justify-center py-1.5 px-1 min-h-[54px] transition-colors cursor-pointer active:scale-95 ${
                  active
                    ? 'text-sky-600 dark:text-sky-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {active && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 w-5 h-[2.5px] rounded-full bg-sky-500 dark:bg-sky-400" />
                )}
                <span
                  className={`flex items-center justify-center w-7 h-6 rounded-lg transition-colors ${
                    active ? 'bg-sky-500/12 dark:bg-sky-400/15' : 'bg-transparent'
                  }`}
                >
                  <Icon className="w-[17px] h-[17px] shrink-0" strokeWidth={active ? 2.25 : 1.75} />
                </span>
                <span
                  className={`text-[9.5px] leading-none mt-1 truncate max-w-full tracking-tight ${
                    active ? 'font-bold' : 'font-medium'
                  }`}
                >
                  {t.shortLabel}
                </span>
                {t.key === 'TARAYICI' && scanProgress.running && (
                  <span className="absolute top-1.5 right-2 h-1.5 w-1.5 rounded-full bg-amber-500" />
                )}
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
});
