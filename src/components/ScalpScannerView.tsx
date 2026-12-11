import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Bell, BellOff, Clock, ExternalLink, Play, RefreshCw, Timer, Trash2, Volume2, VolumeX, Zap } from 'lucide-react';
import { Timeframe } from '../types/nexus';
import { formatPrice } from '../utils/format';
import { unlockAlertAudio } from '../utils/soundAlert';
import {
  clearScalpLedger,
  getScalpState,
  runScalpScan,
  ScalpFilters,
  setupPassesFilters,
  subscribeScalp,
  tfLabel,
  updateScalpFilters,
  updateScalpSettings,
} from '../scalp/scalpScanner';
import { SCALP_TFS, ScalpSetup, summarizeR } from '../scalp/scalpPlan';
import { CoinLogo } from './CoinLogo';

interface ScalpScannerViewProps {
  onOpenCoin: (symbol: string) => void;
}

const chip = (active: boolean) =>
  `px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
    active
      ? 'bg-sky-500/15 border-sky-500/50 text-sky-700 dark:text-sky-300'
      : 'bg-transparent border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
  }`;

const card = 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1625]';

function fmtR(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}R`;
}

function rColor(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'text-slate-500';
  return v > 0 ? 'text-emerald-600 dark:text-emerald-400' : v < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500';
}

function costBadge(level: ScalpSetup['costLevel']): { text: string; cls: string } {
  if (level === 'OK') return { text: 'Maliyet OK', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' };
  if (level === 'YUKSEK') return { text: 'Maliyet yüksek', cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30' };
  return { text: 'MALİYET DUVARI', cls: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30' };
}

function minutesLeft(ts: number, now: number): string {
  const m = Math.round((ts - now) / 60_000);
  if (m <= 0) return 'süre doldu';
  if (m < 90) return `${m} dk`;
  return `${(m / 60).toFixed(1)} sa`;
}

function sortSetups(list: ScalpSetup[], sort: ScalpFilters['sort']): ScalpSetup[] {
  const tfRank = (tf: Timeframe) => SCALP_TFS.indexOf(tf);
  return [...list].sort((a, b) => {
    switch (sort) {
      case 'RR':
        return b.rrNet - a.rrNet;
      case 'MALIYET':
        return a.costR - b.costR;
      case 'HACIM':
        return b.quoteVolume24h - a.quoteVolume24h;
      case 'MTF':
        return b.mtfSameSide - a.mtfSameSide || b.rrNet - a.rrNet;
      case 'YAS':
      default:
        return a.ageMin - b.ageMin || tfRank(a.tf) - tfRank(b.tf);
    }
  });
}

const SetupCard: React.FC<{ s: ScalpSetup; now: number; onOpenCoin: (sym: string) => void }> = ({ s, now, onOpenCoin }) => {
  const isBuy = s.side === 'AL';
  const cb = costBadge(s.costLevel);
  const statusText = s.status === 'TAZE' ? 'TAZE' : s.status === 'AKTIF' ? `AKTİF · ${s.ageBars} mum` : 'KAÇTI';
  return (
    <div className={`${card} p-3 space-y-2`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CoinLogo symbol={s.symbol} size={22} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-sm text-slate-900 dark:text-white truncate">{s.symbol.replace(/USDT$/, '')}</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">{tfLabel(s.tf)}</span>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                  isBuy ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                }`}
              >
                {isBuy ? 'AL (LONG)' : 'SAT (SHORT)'}
              </span>
            </div>
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
              {statusText} · sinyal {s.ageMin} dk önce kapandı · {s.primary ?? '—'} tetik
              {s.supporting.length > 0 ? ` + ${s.supporting.join(', ')}` : ''}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenCoin(s.symbol)}
          className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
        >
          Grafik <ExternalLink className="w-3 h-3" />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 text-[11px]">
        <div>
          <div className="text-slate-500">Giriş ({s.priceSource === 'DEFTER' ? (isBuy ? 'ask' : 'bid') : s.priceSource === 'TICKER' ? 'son' : 'kapanış'})</div>
          <div className="font-mono font-semibold text-slate-900 dark:text-white">{formatPrice(s.livePrice)}</div>
          <div className={`text-[10px] ${s.driftR > 0.25 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
            sinyal kapanışından {fmtR(s.driftR)}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Stop</div>
          <div className="font-mono font-semibold text-rose-600 dark:text-rose-400">{formatPrice(s.stop)}</div>
          <div className="text-[10px] text-slate-500">%{s.stopPct.toFixed(2)} uzak</div>
        </div>
        <div>
          <div className="text-slate-500">R:R brüt / net</div>
          <div className="font-mono font-semibold text-slate-900 dark:text-white">
            {s.rrGross.toFixed(2)} / <span className={rColor(s.rrNet)}>{s.rrNet.toFixed(2)}</span>
          </div>
          <div className="text-[10px] text-slate-500">hedef {formatPrice(s.target)}</div>
        </div>
      </div>

      <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-2">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-1">Vur-kaç hedef merdiveni (maliyet sonrası)</div>
        <div className="flex flex-wrap gap-1.5">
          {s.ladder.map((l) => (
            <span
              key={l.label}
              className={`text-[10.5px] font-mono px-1.5 py-0.5 rounded border ${
                l.isModeTarget ? 'border-sky-500/50 bg-sky-500/10' : 'border-slate-200 dark:border-slate-700'
              }`}
              title="Net R = brüt R − gidiş-dönüş maliyeti (R cinsinden)"
            >
              {l.label}: {formatPrice(l.price)} <span className={rColor(l.netR)}>({fmtR(l.netR)} net)</span>
            </span>
          ))}
        </div>
        <div className="text-[10px] text-slate-500 mt-1">
          Kural (test edilmiş strateji değildir): TP1'de kısmi kâr + stopu girişe çek · TP2/hedefte kalanı kapat.
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
        <span className={`px-1.5 py-0.5 rounded border font-semibold ${cb.cls}`}>
          {cb.text}: {s.costR.toFixed(2)}R (%{s.costPct.toFixed(3)})
        </span>
        {s.spreadPct !== null && (
          <span className={`px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 ${s.spreadPct > 0.05 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
            spread %{s.spreadPct.toFixed(3)}
          </span>
        )}
        <span className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
          <Timer className="w-3 h-3" /> zaman-stop {s.timeStopBars} mum · {minutesLeft(s.timeStopAt, now)}
        </span>
        {s.htf.map((h) => (
          <span
            key={h.tf}
            className={`px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 ${
              h.side && h.side !== s.side ? 'text-rose-600 dark:text-rose-400' : h.side === s.side ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'
            }`}
            title="Üst zaman diliminin birleşik K1–K5 durumu ve yön oyu"
          >
            {tfLabel(h.tf)}: {h.state.replace('_', ' ')} ({h.score > 0 ? '+' : ''}{h.score.toFixed(2)})
          </span>
        ))}
        {s.htfAgainst && <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400 font-semibold">Üst TF ters</span>}
        {s.mtfSameSide > 0 && (
          <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold">+{s.mtfSameSide} TF aynı yönde</span>
        )}
      </div>

      {(s.primaryReasons.length > 0 || s.opposing.length > 0) && (
        <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
          {s.primaryReasons.length > 0 && <span>Neden: {s.primaryReasons.join(' · ')}</span>}
          {s.opposing.length > 0 && <span className="text-rose-500"> · Ters oy: {s.opposing.join(', ')}</span>}
        </div>
      )}
    </div>
  );
};

export const ScalpScannerView: React.FC<ScalpScannerViewProps> = ({ onOpenCoin }) => {
  const st = useSyncExternalStore(subscribeScalp, getScalpState, getScalpState);
  const [now, setNow] = useState(() => Date.now());
  const [showWatch, setShowWatch] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const { settings, filters } = st;
  const visible = useMemo(() => sortSetups(st.setups.filter((s) => setupPassesFilters(s, filters)), filters.sort), [st.setups, filters]);
  const hiddenByFilter = st.setups.length - visible.length;
  const totalCells = Object.keys(st.results).length;
  const errorCells = Object.values(st.results).filter((r) => r.error).length;

  const ledgerStats = useMemo(() => {
    const closed = st.ledger.filter((e) => e.status === 'KAPANDI' && typeof e.netR === 'number');
    const byTf = SCALP_TFS.map((tf) => ({ tf, ...summarizeR(closed.filter((e) => e.tf === tf).map((e) => e.netR!)) })).filter((x) => x.n > 0);
    return {
      all: summarizeR(closed.map((e) => e.netR!)),
      okCost: summarizeR(closed.filter((e) => e.costLevel === 'OK').map((e) => e.netR!)),
      aligned: summarizeR(closed.filter((e) => !e.htfAgainst).map((e) => e.netR!)),
      byTf,
      open: st.ledger.filter((e) => e.status === 'ACIK').length,
      recent: [...st.ledger].reverse().slice(0, 12),
    };
  }, [st.ledger]);

  const toggleTf = (tf: Timeframe) => {
    const has = settings.tfs.includes(tf);
    updateScalpSettings({ tfs: has ? settings.tfs.filter((t) => t !== tf) : [...settings.tfs, tf] });
  };
  const toggleFilterTf = (tf: Timeframe) => {
    const has = filters.tfs.includes(tf);
    updateScalpFilters({ tfs: has ? filters.tfs.filter((t) => t !== tf) : [...filters.tfs, tf] });
  };

  const requestSystemAlerts = async () => {
    if (settings.systemAlerts) {
      updateScalpSettings({ systemAlerts: false });
      return;
    }
    if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission();
      if (p !== 'granted') return;
    }
    updateScalpSettings({ systemAlerts: true });
  };

  const pct = st.total > 0 ? Math.round((st.done / st.total) * 100) : 0;
  const pausedSec = Math.max(0, Math.round((st.fetcher.pausedUntil - now) / 1000));

  return (
    <div className="space-y-3">
      {/* Header + controls */}
      <div className={`${card} p-3 sm:p-4 space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-amber-500" /> Scalp Tarayıcı · K1–K5
            </h2>
            <p className="text-[11.5px] text-slate-500 dark:text-slate-400 max-w-3xl">
              Binance Futures'ta 24 saatlik hacme göre ilk {settings.topN} coin, seçili tüm zaman dilimlerinde K1–K5 birleşik sinyaliyle taranır.
              Yalnızca kapanmış mumlar kullanılır; canlı giriş fiyatı emir defterinden (ask/bid) alınır.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={st.running}
              onClick={() => {
                void unlockAlertAudio();
                void runScalpScan({ forceUniverse: st.universe.length === 0 });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold px-3 py-2 cursor-pointer"
            >
              {st.running ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {st.running ? `Taranıyor %${pct}` : st.universe.length ? 'Yenile' : 'Taramayı başlat'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-500 mr-1">Zaman dilimleri:</span>
          {SCALP_TFS.map((tf) => (
            <button key={tf} type="button" className={chip(settings.tfs.includes(tf))} onClick={() => toggleTf(tf)}>
              {tfLabel(tf)}
            </button>
          ))}
          <span className="text-[11px] text-slate-500 ml-2 mr-1">Coin:</span>
          {[50, 100].map((n) => (
            <button key={n} type="button" className={chip(settings.topN === n)} onClick={() => updateScalpSettings({ topN: n })}>
              İlk {n}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-500 mr-1">Hedef:</span>
          {(
            [
              ['KOMBO', 'Kombo hedefi'],
              ['R1', 'Hızlı 1R'],
              ['R15', '1,5R'],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" className={chip(settings.targetMode === k)} onClick={() => updateScalpSettings({ targetMode: k })}>
              {label}
            </button>
          ))}
          <span className="text-[11px] text-slate-500 ml-2 mr-1">Zaman-stop:</span>
          {[5, 10, 20].map((n) => (
            <button key={n} type="button" className={chip(settings.timeStopBars === n)} onClick={() => updateScalpSettings({ timeStopBars: n })}>
              {n} mum
            </button>
          ))}
          <span className="text-[11px] text-slate-500 ml-2 mr-1">Canlı:</span>
          <button type="button" className={chip(settings.autoRefresh)} onClick={() => updateScalpSettings({ autoRefresh: !settings.autoRefresh })}>
            <Clock className="w-3 h-3 inline mr-0.5" /> Mum kapanışında otomatik
          </button>
          <button
            type="button"
            className={chip(settings.soundAlerts)}
            onClick={() => {
              void unlockAlertAudio();
              updateScalpSettings({ soundAlerts: !settings.soundAlerts });
            }}
          >
            {settings.soundAlerts ? <Volume2 className="w-3 h-3 inline" /> : <VolumeX className="w-3 h-3 inline" />} Ses
          </button>
          <button type="button" className={chip(settings.systemAlerts)} onClick={() => void requestSystemAlerts()}>
            {settings.systemAlerts ? <Bell className="w-3 h-3 inline" /> : <BellOff className="w-3 h-3 inline" />} Bildirim
          </button>
        </div>

        {st.running && (
          <div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div className="h-full bg-sky-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="text-[10.5px] text-slate-500 mt-1">
              {st.phase} {st.done}/{st.total} coin · {st.fetcher.requests} istek · son 1 dk ağırlık {st.fetcher.weightLastMin}/900
              {pausedSec > 0 ? ` · Binance sınırı nedeniyle ${pausedSec} sn bekleniyor` : ''}
            </div>
          </div>
        )}
        {!st.running && st.finishedAt && (
          <div className="text-[10.5px] text-slate-500">
            Son tarama {new Date(st.finishedAt).toLocaleTimeString('tr-TR')} · {st.universe.length} coin × {st.computedTfs.length} TF = {totalCells} hesap
            {errorCells > 0 ? ` (${errorCells} yetersiz veri)` : ''} · veri yolu {st.fetcher.transport === 'DOGRUDAN' ? 'tarayıcıdan doğrudan Binance' : 'sunucu proxy'} ·{' '}
            {settings.autoRefresh ? 'otomatik yenileme açık (sadece yeni kapanan mumlar çekilir)' : 'otomatik yenileme kapalı'}
          </div>
        )}
        {st.errors.length > 0 && (
          <div className="text-[10.5px] text-amber-700 dark:text-amber-400 space-y-0.5">
            {st.errors.slice(0, 3).map((e) => (
              <div key={e}>⚠ {e}</div>
            ))}
          </div>
        )}
      </div>

      {/* Honesty banner */}
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[11.5px] text-amber-800 dark:text-amber-200 flex gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div>
            <b>Kazanma oranı / olasılık gösterilmez.</b> K1–K5 ağırlıkları{' '}
            {st.calibratedTfs.length > 0 ? `yalnız ${st.calibratedTfs.map(tfLabel).join(', ')} için Katkı Matrisi ile ölçüldü` : 'hiçbir TF için kalibre edilmedi (kanıt öncülü)'}.
            Aralık 2026 sinyal denetiminde 1s birleşik sinyal maliyet sonrası negatif ölçüldü; daha küçük TF'lerde ölçülmüş bir avantaj yoktur.
          </div>
          <div>
            <b>Maliyet duvarı:</b> gidiş-dönüş komisyon %0,10 + kayma + spread, stop mesafesi küçüldükçe R cinsinden büyür. 1–5 dk'da stop çoğu zaman
            %0,2–0,5 olduğu için maliyet tek başına 0,2–0,5R yiyebilir. Aşağıdaki "geçmiş tetik" tablosu bunu bu coinler üzerinde ölçer.
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className={`${card} p-3 flex flex-wrap items-center gap-1.5`}>
        <span className="text-[11px] text-slate-500 mr-1">Yön:</span>
        {(['HEPSI', 'AL', 'SAT'] as const).map((k) => (
          <button key={k} type="button" className={chip(filters.side === k)} onClick={() => updateScalpFilters({ side: k })}>
            {k === 'HEPSI' ? 'Hepsi' : k}
          </button>
        ))}
        <span className="text-[11px] text-slate-500 ml-2 mr-1">Göster:</span>
        {SCALP_TFS.filter((t) => settings.tfs.includes(t)).map((tf) => (
          <button key={tf} type="button" className={chip(filters.tfs.includes(tf))} onClick={() => toggleFilterTf(tf)}>
            {tfLabel(tf)}
          </button>
        ))}
        <span className="text-[11px] text-slate-500 ml-2 mr-1">Maliyet:</span>
        {(
          [
            ['OK', '≤0,15R'],
            ['YUKSEK', '≤0,30R'],
            ['HEPSI', 'Hepsi'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} type="button" className={chip(filters.maxCost === k)} onClick={() => updateScalpFilters({ maxCost: k })}>
            {l}
          </button>
        ))}
        <span className="text-[11px] text-slate-500 ml-2 mr-1">Net R:R ≥</span>
        {[0, 1, 1.5].map((v) => (
          <button key={v} type="button" className={chip(filters.minRrNet === v)} onClick={() => updateScalpFilters({ minRrNet: v })}>
            {v === 0 ? 'Hepsi' : v.toString().replace('.', ',')}
          </button>
        ))}
        <span className="text-[11px] text-slate-500 ml-2 mr-1">Sinyal yaşı:</span>
        {(
          [
            [0, 'Sadece taze'],
            [3, '≤3 mum'],
            [10, '≤10 mum'],
            [999, 'Hepsi'],
          ] as const
        ).map(([v, l]) => (
          <button key={v} type="button" className={chip(filters.maxAgeBars === v)} onClick={() => updateScalpFilters({ maxAgeBars: v })}>
            {l}
          </button>
        ))}
        <button type="button" className={chip(filters.hideChased)} onClick={() => updateScalpFilters({ hideChased: !filters.hideChased })}>
          Kaçanları gizle
        </button>
        <button type="button" className={chip(filters.htfAligned)} onClick={() => updateScalpFilters({ htfAligned: !filters.htfAligned })}>
          Üst TF ters değil
        </button>
        <span className="text-[11px] text-slate-500 ml-2 mr-1">Sırala:</span>
        <select
          value={filters.sort}
          onChange={(e) => updateScalpFilters({ sort: e.target.value as ScalpFilters['sort'] })}
          className="text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-transparent px-1.5 py-1 text-slate-700 dark:text-slate-200"
        >
          <option value="YAS">En yeni sinyal</option>
          <option value="RR">Net R:R</option>
          <option value="MALIYET">En düşük maliyet</option>
          <option value="HACIM">24s hacim</option>
          <option value="MTF">Çoklu TF uyumu</option>
        </select>
      </div>

      {/* Setups */}
      {st.universe.length === 0 && !st.running ? (
        <div className={`${card} p-6 text-center text-sm text-slate-500`}>
          Henüz tarama yapılmadı. "Taramayı başlat" ile ilk {settings.topN} coin × {settings.tfs.length} zaman dilimi taranır
          (ilk tarama kota bütçesi nedeniyle 1–3 dk sürebilir; sonraki yenilemeler yalnız yeni kapanan mumları çeker).
        </div>
      ) : visible.length === 0 ? (
        <div className={`${card} p-5 text-sm text-slate-600 dark:text-slate-300 space-y-1`}>
          <div className="font-semibold">Şu an kriterleri karşılayan scalp kurulumu yok.</div>
          <div className="text-[12px] text-slate-500">
            {totalCells} coin/TF hesabında açık AL/SAT tetiği: {st.setups.length}
            {hiddenByFilter > 0 ? ` (${hiddenByFilter} tanesi filtrelerinizle gizlendi)` : ''} · elenen: stop geçilmiş {st.exclusions.STOP_GECILDI}, hedef
            geçilmiş {st.exclusions.HEDEF_GECILDI}, bayat veri {st.exclusions.BAYAT_VERI} · tetik bekleyen (İZLE) {st.watch.length}.
            Zorla kurulum üretilmez; bir sonraki mum kapanışını bekleyin.
          </div>
        </div>
      ) : (
        <>
          <div className="text-[11px] text-slate-500 px-1">
            {visible.length} kurulum{hiddenByFilter > 0 ? ` · ${hiddenByFilter} tanesi filtreyle gizli` : ''}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3">
            {visible.map((s) => (
              <SetupCard key={s.id} s={s} now={now} onOpenCoin={onOpenCoin} />
            ))}
          </div>
        </>
      )}

      {/* Watch list */}
      {st.watch.length > 0 && (
        <div className={`${card} p-3`}>
          <button type="button" className="text-[12px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer" onClick={() => setShowWatch((v) => !v)}>
            {showWatch ? '▾' : '▸'} Hazırlanan kurulumlar (İZLE: yön oyu var, tetik yok) · {st.watch.length}
          </button>
          {showWatch && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {st.watch
                .filter((w) => filters.tfs.includes(w.tf) && (filters.side === 'HEPSI' || filters.side === w.side))
                .sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
                .slice(0, 60)
                .map((w) => (
                  <button
                    key={`${w.symbol}|${w.tf}`}
                    type="button"
                    onClick={() => onOpenCoin(w.symbol)}
                    className={`text-[10.5px] px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 cursor-pointer ${
                      w.side === 'AL' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                    }`}
                    title={w.reasons.join(' · ')}
                  >
                    {w.symbol.replace(/USDT$/, '')} {tfLabel(w.tf)} {w.side} ({w.score > 0 ? '+' : ''}
                    {w.score.toFixed(2)})
                  </button>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Replay per TF */}
      {Object.keys(st.replayByTf).length > 0 && (
        <div className={`${card} p-3 overflow-x-auto`}>
          <div className="text-[12px] font-semibold text-slate-800 dark:text-slate-100">Geçmiş tetik yeniden oynatma (bu taramanın penceresi, maliyet dahil)</div>
          <div className="text-[10.5px] text-slate-500 mb-2">
            Her coin/TF'nin son ~500 kapanmış mumunda birleşik sinyalin verdiği her AL/SAT: giriş sonraki mumun açılışı, aynı mumda stop önce, hedef =
            seçili mod, zaman-stop {settings.timeStopBars} mum. Parametre ayarı yok; tek pencere olduğu için kalıcı avantaj kanıtı değildir.
          </div>
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-slate-500 text-left">
                <th className="py-1 pr-2">TF</th>
                <th className="py-1 pr-2">Coin</th>
                <th className="py-1 pr-2">İşlem</th>
                <th className="py-1 pr-2">Ort. net R</th>
                <th className="py-1 pr-2">%95 aralık</th>
                <th className="py-1 pr-2">Kârlı işlem</th>
              </tr>
            </thead>
            <tbody>
              {SCALP_TFS.filter((tf) => st.replayByTf[tf]).map((tf) => {
                const r = st.replayByTf[tf]!;
                return (
                  <tr key={tf} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1 pr-2 font-semibold">{tfLabel(tf)}</td>
                    <td className="py-1 pr-2">{r.coins}</td>
                    <td className="py-1 pr-2">{r.n}</td>
                    <td className={`py-1 pr-2 font-mono font-semibold ${rColor(r.meanR)}`}>{fmtR(r.meanR, 3)}</td>
                    <td className="py-1 pr-2 font-mono">{r.ci95 ? `${fmtR(r.ci95[0], 3)} … ${fmtR(r.ci95[1], 3)}` : '—'}</td>
                    <td className="py-1 pr-2">{r.n >= 30 && r.positivePct !== null ? `%${r.positivePct.toFixed(1)}` : 'yetersiz örneklem'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Forward ledger */}
      <div className={`${card} p-3 overflow-x-auto`}>
        <div className="flex items-center justify-between">
          <div className="text-[12px] font-semibold text-slate-800 dark:text-slate-100">Scalp defteri (canlı ileri test, bu cihazda)</div>
          {st.ledger.length > 0 && (
            <button type="button" onClick={clearScalpLedger} className="text-[10.5px] text-slate-500 hover:text-rose-500 inline-flex items-center gap-1 cursor-pointer">
              <Trash2 className="w-3 h-3" /> Temizle
            </button>
          )}
        </div>
        <div className="text-[10.5px] text-slate-500 mb-2">
          Tarayıcının gösterdiği her kurulum ilk görüldüğü canlı fiyatla kaydedilir ve sonraki kapanmış mumlarla kapatılır (giriş mumu dahil, stop önce,
          maliyet düşülür). 30 işlemden azında sonuç yorumlanmamalıdır.
        </div>
        {st.ledger.length === 0 ? (
          <div className="text-[11px] text-slate-500">Henüz kayıt yok.</div>
        ) : (
          <>
            <div className="flex flex-wrap gap-3 text-[11px] mb-2">
              <span>
                Kapanan {ledgerStats.all.n} · açık {ledgerStats.open} · ort. <span className={rColor(ledgerStats.all.meanR)}>{fmtR(ledgerStats.all.meanR, 3)}</span>
                {ledgerStats.all.n < 30 ? ' (yetersiz örneklem)' : ''}
              </span>
              <span>
                Maliyet OK olanlar: {ledgerStats.okCost.n} · <span className={rColor(ledgerStats.okCost.meanR)}>{fmtR(ledgerStats.okCost.meanR, 3)}</span>
              </span>
              <span>
                Üst TF ters değil: {ledgerStats.aligned.n} · <span className={rColor(ledgerStats.aligned.meanR)}>{fmtR(ledgerStats.aligned.meanR, 3)}</span>
              </span>
              {ledgerStats.byTf.map((x) => (
                <span key={x.tf}>
                  {tfLabel(x.tf)}: {x.n} · <span className={rColor(x.meanR)}>{fmtR(x.meanR, 3)}</span>
                </span>
              ))}
            </div>
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-slate-500 text-left">
                  <th className="py-1 pr-2">Zaman</th>
                  <th className="py-1 pr-2">Coin</th>
                  <th className="py-1 pr-2">TF</th>
                  <th className="py-1 pr-2">Yön</th>
                  <th className="py-1 pr-2">Giriş</th>
                  <th className="py-1 pr-2">Durum</th>
                  <th className="py-1 pr-2">Net R</th>
                </tr>
              </thead>
              <tbody>
                {ledgerStats.recent.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1 pr-2">{new Date(e.seenAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</td>
                    <td className="py-1 pr-2">{e.symbol.replace(/USDT$/, '')}</td>
                    <td className="py-1 pr-2">{tfLabel(e.tf)}</td>
                    <td className={`py-1 pr-2 font-semibold ${e.side === 'AL' ? 'text-emerald-600' : 'text-rose-600'}`}>{e.side}</td>
                    <td className="py-1 pr-2 font-mono">{formatPrice(e.entry)}</td>
                    <td className="py-1 pr-2">{e.status === 'ACIK' ? 'açık' : e.status === 'VERI_YOK' ? 'veri yok' : e.exitReason}</td>
                    <td className={`py-1 pr-2 font-mono ${rColor(e.netR)}`}>{fmtR(e.netR, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
};
