import React from 'react';
import { CheckCircle2, Loader2, WifiOff } from 'lucide-react';
import type { ServerHealthState } from '../services/serverHealth';

/** Thin status strip: shows only when the server is unreachable, waking up, or just came back. */
export const ConnectionBanner: React.FC<{ link: ServerHealthState }> = ({ link }) => {
  if (link.recovered) {
    return (
      <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        Sunucu bağlantısı geri geldi. Veriler yenileniyor.
      </div>
    );
  }
  if (link.state !== 'waking' && link.state !== 'offline') return null;
  const waking = link.state === 'waking';
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/45 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200"
    >
      <div className="flex items-center gap-2 min-w-0">
        {waking ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" /> : <WifiOff className="w-4 h-4 shrink-0" />}
        <span>
          {waking
            ? 'Sunucu uyanıyor ya da yeniden başlıyor (genelde 30-60 sn). Grafikler doğrudan borsadan çalışmaya devam ediyor.'
            : 'Sunucuya ulaşılamıyor. İnternet bağlantınızı kontrol edin; otomatik olarak tekrar deneniyor.'}
        </span>
      </div>
      <button
        type="button"
        onClick={link.checkNow}
        className="px-2.5 py-1 rounded-md border border-amber-500/50 hover:bg-amber-500/15 cursor-pointer font-semibold"
      >
        Şimdi dene
      </button>
    </div>
  );
};
