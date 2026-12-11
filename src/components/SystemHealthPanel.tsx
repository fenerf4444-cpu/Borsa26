import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ClipboardCopy, Cpu, HardDrive, Server, Trash2, TriangleAlert } from 'lucide-react';
import { useServerHealth } from '../services/serverHealth';
import { ClientErrorEntry, clearErrorLog, getErrorLog, subscribeErrorLog } from '../utils/errorLog';

function fmtUptime(sec?: number): string {
  if (!Number.isFinite(sec)) return '—';
  const s = Number(sec);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} g ${h} sa`;
  if (h > 0) return `${h} sa ${m} dk`;
  return `${m} dk ${Math.floor(s % 60)} sn`;
}

function localStorageKb(): number {
  try {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || '';
      total += k.length + (localStorage.getItem(k)?.length || 0);
    }
    return Math.round((total * 2) / 1024);
  } catch {
    return 0;
  }
}

const SOURCE_LABEL: Record<ClientErrorEntry['source'], string> = {
  render: 'Arayüz',
  window: 'Script',
  promise: 'Async',
  chunk: 'Yükleme',
};

const Stat: React.FC<{ icon: React.ReactNode; label: string; value: string; tone?: 'ok' | 'warn' | 'bad' }> = ({
  icon,
  label,
  value,
  tone,
}) => (
  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] px-3 py-2.5">
    <div className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
      {icon}
      {label}
    </div>
    <div
      className={`mt-1 font-mono text-sm font-semibold ${
        tone === 'bad' ? 'text-rose-500' : tone === 'warn' ? 'text-amber-500' : tone === 'ok' ? 'text-emerald-500' : 'text-slate-900 dark:text-slate-100'
      }`}
    >
      {value}
    </div>
  </div>
);

/** Ayar → Sistem Durumu: server health, browser resource use and the client error journal. */
export const SystemHealthPanel: React.FC = () => {
  const link = useServerHealth();
  const [errors, setErrors] = useState<ClientErrorEntry[]>(() => getErrorLog());
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => subscribeErrorLog(setErrors), []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  const heapMb = useMemo(() => {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? Math.round(mem.usedJSHeapSize / 1048576) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);
  const lsKb = useMemo(() => localStorageKb(), [now]);

  const h = link.health;
  const rss = h?.memory?.rssMb;
  const stateLabel =
    link.state === 'online' ? 'Çevrimiçi' : link.state === 'waking' ? 'Uyanıyor' : link.state === 'offline' ? 'Ulaşılamıyor' : 'Kontrol ediliyor';

  const copyReport = async () => {
    const report = {
      at: new Date().toISOString(),
      userAgent: navigator.userAgent,
      server: h,
      latencyMs: link.latencyMs,
      errors: errors.slice(0, 20),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard not allowed */
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">Sunucu Sağlığı</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              45 sn'de bir otomatik kontrol edilir. Render Free 512 MB bellek sınırına yaklaşılırsa sunucu yeniden başlar.
            </p>
          </div>
          <button
            type="button"
            onClick={link.checkNow}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Şimdi kontrol et
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat
            icon={<Server className="w-3.5 h-3.5" />}
            label="Durum"
            value={stateLabel}
            tone={link.state === 'online' ? 'ok' : link.state === 'unknown' ? undefined : 'bad'}
          />
          <Stat
            icon={<Activity className="w-3.5 h-3.5" />}
            label="Gecikme"
            value={link.latencyMs != null ? `${link.latencyMs} ms` : '—'}
            tone={link.latencyMs != null && link.latencyMs > 1500 ? 'warn' : undefined}
          />
          <Stat icon={<Activity className="w-3.5 h-3.5" />} label="Çalışma süresi" value={fmtUptime(h?.uptime)} />
          <Stat
            icon={<Cpu className="w-3.5 h-3.5" />}
            label="Sunucu belleği"
            value={rss != null ? `${rss} MB / 512` : '—'}
            tone={rss != null ? (rss > 430 ? 'bad' : rss > 330 ? 'warn' : 'ok') : undefined}
          />
          <Stat icon={<HardDrive className="w-3.5 h-3.5" />} label="Proxy önbellek" value={h?.cacheEntries != null ? `${h.cacheEntries} kayıt` : '—'} />
          <Stat icon={<Activity className="w-3.5 h-3.5" />} label="Aktif istek" value={h?.activeUpstreamCount != null ? String(h.activeUpstreamCount) : '—'} />
          <Stat
            icon={<Cpu className="w-3.5 h-3.5" />}
            label="Tarayıcı belleği"
            value={heapMb != null ? `${heapMb} MB` : 'Desteklenmiyor'}
            tone={heapMb != null && heapMb > 700 ? 'warn' : undefined}
          />
          <Stat
            icon={<HardDrive className="w-3.5 h-3.5" />}
            label="Yerel depolama"
            value={`${lsKb} KB`}
            tone={lsKb > 4000 ? 'warn' : undefined}
          />
        </div>
        {h?.strategyVersion && (
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">Strateji sürümü: {h.strategyVersion}</div>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <TriangleAlert className="w-4 h-4 text-amber-500" /> Hata Günlüğü ({errors.length})
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Bir modül çökerse ya da arka planda beklenmeyen bir hata olursa burada görünür. Sorun bildirirken "Raporu kopyala" ile paylaşabilirsiniz.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={copyReport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 text-sky-600 dark:text-sky-400 text-xs font-semibold hover:bg-sky-500/10 cursor-pointer"
            >
              <ClipboardCopy className="w-3.5 h-3.5" /> {copied ? 'Kopyalandı' : 'Raporu kopyala'}
            </button>
            <button
              type="button"
              onClick={clearErrorLog}
              disabled={errors.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5" /> Temizle
            </button>
          </div>
        </div>
        {errors.length === 0 ? (
          <div className="rounded-lg border border-dashed border-emerald-500/40 bg-emerald-500/5 p-4 text-center text-xs text-emerald-700 dark:text-emerald-300">
            Kayıtlı hata yok. Uygulama sorunsuz çalışıyor.
          </div>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
            {errors.map((e, i) => (
              <li key={`${e.at}-${i}`} className="px-3 py-2 text-xs space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-500 text-[10px] font-bold">{SOURCE_LABEL[e.source]}</span>
                  {e.module && <span className="font-semibold">{e.module}</span>}
                  <span className="font-mono text-[10.5px] text-slate-500">{new Date(e.at).toLocaleString('tr-TR')}</span>
                  {e.count > 1 && <span className="text-[10.5px] text-amber-500">×{e.count}</span>}
                </div>
                <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-words">{e.message}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
