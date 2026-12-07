import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  KeyRound,
  LogOut,
  Radar,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { IndicatorParams, LayerWeights, SignalAssessment, Timeframe } from '../../types/nexus';
import {
  AiStatusResponse,
  ClientEngineContext,
  CommanderChatResponse,
  PositionRecord,
  ScanJobResult,
  changePassword,
  createPosition,
  fetchAiStatus,
  fetchAuthSession,
  fetchPerformance,
  fetchPositions,
  logoutSession,
  reviewPosition,
  runAiScan,
  sendCommanderChat,
  updatePosition,
} from '../../services/aiCommander';

interface AiCommanderViewProps {
  symbol: string;
  timeframe: Timeframe;
  currentPrice: number;
  assessment?: SignalAssessment | null;
  onApplyAiCalibration?: (patch: {
    weights: LayerWeights;
    indicatorParams: IndicatorParams;
    confidenceThreshold: number;
  }) => void;
  weakPasswordWarning?: boolean;
  onOpenCoinChart: (sym: string) => void;
}

type CommanderSubTab = 'CHAT' | 'RADAR' | 'POSITIONS' | 'PROVIDERS';

function formatMoney(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p) || p <= 0) return '—';
  if (p >= 1000) return `$${p.toFixed(2)}`;
  if (p >= 10) return `$${p.toFixed(3)}`;
  if (p >= 1) return `$${p.toFixed(4)}`;
  if (p >= 0.01) return `$${p.toFixed(5)}`;
  return `$${p.toFixed(6)}`;
}

function decisionHeadlineTr(decision: string): { label: string; tone: 'good' | 'watch' | 'warn' | 'info' } {
  switch (decision) {
    case 'AL_ADAYI':
      return { label: 'Alım İçin Uygun Görünüyor', tone: 'good' };
    case 'TAKIP':
      return { label: 'Yakından İzlemeye Uygun', tone: 'watch' };
    case 'POZISYONU_KORU_ADAYI':
      return { label: 'Elindekini Korumak Uygun', tone: 'good' };
    case 'KAR_ALMA_ADAYI':
      return { label: 'Kısmi Kâr Almak Mantıklı', tone: 'good' };
    case 'RISK_AZALTMA_ADAYI':
      return { label: 'Riski Azaltmak Güvenli', tone: 'warn' };
    case 'CIKIS_ADAYI':
      return { label: 'Çıkış Yapmak Güvenli', tone: 'warn' };
    case 'RESEARCH':
      return { label: 'Genel Piyasa Değerlendirmesi', tone: 'info' };
    case 'NO_TRADE':
    case 'BEKLE':
    default:
      return { label: 'Şu An Beklemek En Güvenlisi', tone: 'warn' };
  }
}

function directionLabelTr(dir: 'LONG' | 'SHORT' | 'NO_TRADE'): string {
  if (dir === 'LONG') return 'Yükseliş Beklentisi';
  if (dir === 'SHORT') return 'Düşüş Beklentisi';
  return 'Şu An İşlem Önerilmiyor';
}

function classificationLabelTr(c: string): string {
  switch (c) {
    case 'ACTIONABLE_RESEARCH':
      return 'Fırsat Uygun';
    case 'WATCH':
      return 'İzlemeye Uygun';
    case 'VETOED':
      return 'Beklemede Kal';
    case 'DATA_MISSING':
      return 'Veri Eksik';
    default:
      return 'Değerlendirildi';
  }
}

function horizonTr(h?: string): string {
  switch (h) {
    case 'YUKARI':
      return 'Yukarı';
    case 'AŞAĞI':
      return 'Aşağı';
    case 'YATAY':
      return 'Yatay';
    default:
      return 'Belirsiz';
  }
}

function posStatusLabelTr(status: string): string {
  return status === 'OPEN' ? 'Açık' : 'Kapandı';
}

function posModeLabelTr(mode: string): string {
  return mode === 'PAPER' ? 'Deneme İşlemi' : 'Gerçek İşlem';
}

export const AiCommanderView: React.FC<AiCommanderViewProps> = ({
  symbol,
  timeframe,
  currentPrice,
  assessment,
  onApplyAiCalibration,
  weakPasswordWarning,
  onOpenCoinChart,
}) => {
  const shortCoin = symbol.replace('USDT', '');

  const QUICK_PROMPTS = [
    `${shortCoin} şu an alınır mı, yoksa beklemek mi iyi?`,
    'Bugün genel piyasa nasıl, yön nereye gidiyor?',
    'Şu anda yükselme potansiyeli en güçlü coinler hangileri?',
    'Hızlı kısa vadeli işlem fırsatı var mı?',
    'Dipten dönüş sinyali veren coin var mı?',
    'Sert düşüş veya tuzak riski var mı?',
  ];

  const [subTab, setSubTab] = useState<CommanderSubTab>('CHAT');
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [question, setQuestion] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<Array<{ q: string; res: CommanderChatResponse }>>([]);
  const [expandedExperts, setExpandedExperts] = useState<Record<number, boolean>>({});

  // Radar state
  const [scanMode, setScanMode] = useState<'SCALP' | 'DAY' | 'SWING' | 'REVERSAL'>('DAY');
  const [scanMarketType, setScanMarketType] = useState<'SPOT' | 'PERP_RESEARCH'>('SPOT');
  const [scanLoading, setScanLoading] = useState(false);
  const [scanResult, setScanResult] = useState<ScanJobResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  // Positions state
  const [positions, setPositions] = useState<PositionRecord[]>([]);
  const [perf, setPerf] = useState<Awaited<ReturnType<typeof fetchPerformance>>['performance'] | null>(null);
  const [posSymbol, setPosSymbol] = useState(symbol);
  const [posQty, setPosQty] = useState('1');
  const [posEntry, setPosEntry] = useState(currentPrice ? String(currentPrice) : '');
  const [posSl, setPosSl] = useState('');
  const [posTp1, setPosTp1] = useState('');
  const [posMode, setPosMode] = useState<'MANUAL' | 'PAPER'>('MANUAL');
  const [posReviewMap, setPosReviewMap] = useState<Record<string, Awaited<ReturnType<typeof reviewPosition>>['review']>>({});
  const [posMsg, setPosMsg] = useState<string | null>(null);

  // Password change state
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [pwdResult, setPwdResult] = useState<{ ok: boolean; msg: string; hash?: string } | null>(null);

  useEffect(() => {
    setPosSymbol(symbol);
    if (currentPrice > 0 && !posEntry) setPosEntry(String(currentPrice));
  }, [symbol, currentPrice]);

  const loadAll = async () => {
    try {
      const [sess, st, posRes, perfRes] = await Promise.all([
        fetchAuthSession().catch(() => ({ ok: true, authRequired: false, authenticated: true })),
        fetchAiStatus(),
        fetchPositions(),
        fetchPerformance(),
      ]);
      setAuthRequired(Boolean(sess.authRequired));
      setStatus(st);
      setPositions(posRes.positions);
      setPerf(perfRes.performance);
    } catch {
      // handled individually
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleAsk = async (textOverride?: string) => {
    const msg = (textOverride ?? question).trim();
    if (!msg || chatLoading) return;
    setChatLoading(true);
    setChatError(null);
    try {
      let clientContext: ClientEngineContext | undefined;
      if (assessment && assessment.symbol === symbol) {
        clientContext = {
          temporalTopIndicators: assessment.temporalTopIndicators?.slice(0, 6),
          formations: assessment.formations?.slice(0, 4).map((f) => ({
            name: f.name,
            direction: f.predictedDirection === 'YUKARI' ? ('AL' as const) : f.predictedDirection === 'AŞAĞI' ? ('SAT' as const) : ('NÖTR' as const),
            confidence: f.confidence,
            status: f.stage,
          })),
          fibSummary: assessment.fibAlignmentSummary,
          utNadarayaHeadline: assessment.utNadarayaCombo?.headline,
          nqSuiteSummary: assessment.nqSuite
            ? `${assessment.nqSuite.vectorTrend.currentPhase} (${assessment.nqSuite.utFusionX.slowDir > 0 ? 'Yukarı' : 'Aşağı'})`
            : undefined,
          unifiedScore: assessment.unifiedScore,
          confidence: assessment.confidence,
        };
      }

      const res = await sendCommanderChat({
        message: msg,
        symbol,
        activeSymbol: symbol,
        timeframe,
        activeTimeframe: timeframe,
        clientContext,
      });
      setChatHistory((prev) => [{ q: msg, res }, ...prev]);
      if (!textOverride) setQuestion('');
      if (res.calibrationUpdate && onApplyAiCalibration) {
        onApplyAiCalibration({
          weights: res.calibrationUpdate.weights,
          indicatorParams: res.calibrationUpdate.indicatorParams,
          confidenceThreshold: res.calibrationUpdate.confidenceThreshold,
        });
      }
      fetchAiStatus().then(setStatus).catch(() => {});
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Şu an yanıt alınamadı, lütfen tekrar deneyin.');
    } finally {
      setChatLoading(false);
    }
  };

  const handleScan = async () => {
    setScanLoading(true);
    setScanError(null);
    try {
      const res = await runAiScan(scanMode, 6, scanMarketType);
      setScanResult(res.scan);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Piyasa taraması yapılamadı, lütfen tekrar deneyin.');
    } finally {
      setScanLoading(false);
    }
  };

  const handleAddPosition = async (e: React.FormEvent) => {
    e.preventDefault();
    setPosMsg(null);
    try {
      await createPosition({
        symbol: posSymbol,
        marketType: 'SPOT',
        side: 'LONG',
        mode: posMode,
        quantity: Number(posQty),
        entryPrice: Number(posEntry),
        stopLoss: posSl ? Number(posSl) : null,
        tp1: posTp1 ? Number(posTp1) : null,
      });
      setPosMsg('İşleminiz kaydedildi.');
      await loadAll();
    } catch (err) {
      setPosMsg(err instanceof Error ? err.message : 'İşlem kaydedilemedi.');
    }
  };

  const handleReviewPos = async (id: string) => {
    try {
      const r = await reviewPosition(id, timeframe);
      setPosReviewMap((prev) => ({ ...prev, [id]: r.review }));
    } catch (err) {
      setPosMsg(err instanceof Error ? err.message : 'Değerlendirme şu an yapılamadı.');
    }
  };

  const handleClosePos = async (pos: PositionRecord) => {
    const closePrice = posReviewMap[pos.id]?.currentPrice || currentPrice || pos.avgEntryPrice;
    try {
      await updatePosition(pos.id, { closeQuantity: pos.remainingQuantity, closePrice });
      await loadAll();
    } catch (err) {
      setPosMsg(err instanceof Error ? err.message : 'İşlem kapatılamadı.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdResult(null);
    try {
      const res = await changePassword(curPwd, newPwd);
      setPwdResult({ ok: true, msg: res.note, hash: res.newHash });
      setCurPwd('');
      setNewPwd('');
    } catch (err) {
      setPwdResult({ ok: false, msg: err instanceof Error ? err.message : 'Şifre değiştirilemedi.' });
    }
  };

  const configuredCount = status?.providers.filter((p) => p.keyConfigured).length ?? 0;

  return (
    <div className="mx-auto max-w-[1440px] px-3 sm:px-5 py-4 space-y-4">
      {authRequired && weakPasswordWarning && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Güvenliğiniz için <strong>Sistem & Ayarlar</strong> sekmesinden en az 10 karakterli daha güçlü bir giriş şifresi belirleyin.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('PROVIDERS')}
            className="shrink-0 whitespace-nowrap rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
          >
            Şifreyi Güçlendir
          </button>
        </div>
      )}

      {/* Header Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500 border border-sky-500/30">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
              KOMUTAN · Akıllı Piyasa Rehberi
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              İncelenen Coin: <strong className="text-slate-800 dark:text-slate-200">{shortCoin}</strong> · Grafik Aralığı: {timeframe} ·{' '}
              {configuredCount > 0 ? 'Yapay Zekâ Destekli Sade Anlatım' : 'Akıllı Karar Motoru Aktif'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {status && (
            <div className="text-xs tabular-nums text-slate-500 dark:text-slate-400 px-2">
              Günlük kullanım: {status.budget.dailyCallsUsed} / {status.budget.dailyCallLimit}
            </div>
          )}
          {authRequired && (
            <button
              type="button"
              onClick={() => logoutSession().then(() => window.location.replace('/login'))}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Çıkış
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {[
          { key: 'CHAT' as const, label: 'Komutana Sor', icon: Bot },
          { key: 'RADAR' as const, label: 'Fırsat Radarı', icon: Radar },
          { key: 'POSITIONS' as const, label: 'İşlemlerim & Koç', icon: Wallet },
          { key: 'PROVIDERS' as const, label: 'Sistem & Bağlantı', icon: KeyRound },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubTab(t.key)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer transition ${
                active
                  ? 'bg-sky-600 text-white'
                  : 'bg-white dark:bg-[#0e1525] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-sky-500/40'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CHAT */}
      {subTab === 'CHAT' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3.5 sm:p-4 space-y-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Merak ettiğin coini veya piyasanın genel durumunu günlük dille sor; karmaşık terimler olmadan net yanıt al.
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={chatLoading}
                  onClick={() => handleAsk(q)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-300 hover:border-sky-500/50 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer disabled:opacity-50 transition"
                >
                  {q}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAsk();
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={`Örn: "${shortCoin} güvenli mi?" veya "SOL aldım 150 dolardan, ne yapayım?"`}
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={chatLoading || !question.trim()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl bg-sky-600 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
              >
                {chatLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {chatLoading ? 'İnceleniyor...' : 'Sor'}
              </button>
            </form>

            {chatError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
                {chatError}
              </div>
            )}
          </div>

          {chatHistory.length === 0 && !chatLoading && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-6 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                Sorunu yaz ya da yukarıdaki hazır sorulardan birine dokun
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto leading-relaxed">
                Komutan; kısa ve uzun vadeli fiyat hareketlerini, alıcı-satıcı gücünü, işlem hacmini ve genel piyasa havasını
                arka planda kontrol eder, sonucu herkesin anlayacağı sade Türkçe ile özetler.
              </p>
            </div>
          )}

          {chatHistory.map((item, idx) => {
            const r = item.res;
            const verdict = decisionHeadlineTr(r.narrative.decision);
            const verdictColor =
              verdict.tone === 'good'
                ? 'text-emerald-600 dark:text-emerald-400'
                : verdict.tone === 'warn'
                ? 'text-amber-600 dark:text-amber-400'
                : verdict.tone === 'watch'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-700 dark:text-slate-200';
            const expertsOpen = Boolean(expandedExperts[idx]);
            const macroH = r.snapshot.macroContext.horizons;

            return (
              <div key={`${r.snapshot.id}_${idx}`} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 sm:p-5 space-y-4">
                {/* Clean Header without pill clutter */}
                <div className="border-b border-slate-200 dark:border-slate-800 pb-3 space-y-1.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Sorun: {item.q}</div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className={`text-base sm:text-lg font-bold ${verdictColor}`}>
                      {verdict.label}
                    </div>
                    <div className="text-xs tabular-nums font-medium text-slate-600 dark:text-slate-300">
                      {r.snapshot.symbol.replace('USDT', '')} · {formatMoney(r.snapshot.price)} · {r.decisionTimeframe} Grafik ·{' '}
                      {classificationLabelTr(r.snapshot.classification)}
                    </div>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {r.timeframeReason}
                  </div>
                </div>

                {/* Plain Summary */}
                <p className="text-sm sm:text-[15px] leading-relaxed text-slate-800 dark:text-slate-100">
                  {r.narrative.summaryTr}
                </p>

                {/* Macro 4-Horizon Glance when available */}
                {macroH && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 border-y border-slate-100 dark:border-slate-800/80 py-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Genel Piyasa Yönü:</span>
                    <span>4 Saatlik: <strong>{horizonTr(macroH.fourHour?.direction)}</strong></span>
                    <span>Günlük: <strong>{horizonTr(macroH.daily?.direction)}</strong></span>
                    <span>Haftalık: <strong>{horizonTr(macroH.weekly?.direction)}</strong></span>
                    <span>Aylık: <strong>{horizonTr(macroH.monthly?.direction)}</strong></span>
                  </div>
                )}

                {/* Safety warnings in plain Turkish */}
                {r.snapshot.vetoes.length > 0 && (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <ShieldAlert className="h-4 w-4 shrink-0" /> Dikkat Edilmesi Gerekenler
                    </div>
                    {r.snapshot.vetoes.map((v) => (
                      <div key={v}>• {v}</div>
                    ))}
                  </div>
                )}

                {/* Actionable Plain-Language Plan & Risks */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                    <div className="font-bold text-sm text-slate-900 dark:text-white">Örnek Yol Haritası</div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Durum</span>
                      <span className="font-semibold text-slate-900 dark:text-white">{directionLabelTr(r.snapshot.plan.direction)}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Uygun Alış Aralığı</span>
                      <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                        {r.snapshot.plan.entryLow ? `${formatMoney(r.snapshot.plan.entryLow)} - ${formatMoney(r.snapshot.plan.entryHigh)}` : 'Beklemede'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Zarar Durdurma Sınırı</span>
                      <span className="font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        {r.snapshot.plan.stop ? formatMoney(r.snapshot.plan.stop) : 'Yok'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Kâr Hedefleri</span>
                      <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {r.snapshot.plan.tp1 ? `1. Hedef ${formatMoney(r.snapshot.plan.tp1)} · 2. Hedef ${formatMoney(r.snapshot.plan.tp2)}` : 'Yok'}
                      </span>
                    </div>
                    {r.snapshot.plan.netRR !== null && (
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400">Kazanç / Risk Dengesi</span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                          Kazanç, riskin {r.snapshot.plan.netRR} katı
                        </span>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                      {r.snapshot.plan.costBreakdown}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                    <div className="font-bold text-sm text-slate-900 dark:text-white">Hangi Şartta Ne Yapmalı?</div>
                    <div>
                      <span className="font-semibold text-slate-700 dark:text-slate-200">Harekete Geçme Şartı: </span>
                      <span className="text-slate-600 dark:text-slate-300">{r.narrative.conditionalTriggerTr}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-700 dark:text-slate-200">Plan Ne Zaman İptal Olur: </span>
                      <span className="text-slate-600 dark:text-slate-300">{r.narrative.invalidationTr}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-700 dark:text-slate-200">B Planı: </span>
                      <span className="text-slate-600 dark:text-slate-300">{r.narrative.alternativeScenarioTr}</span>
                    </div>
                    <div className="pt-1 flex items-center justify-between text-[11px] text-slate-500">
                      <span>Güncelleme: {new Date(r.snapshot.asOf).toLocaleTimeString('tr-TR')}</span>
                      <button
                        type="button"
                        onClick={() => onOpenCoinChart(r.snapshot.symbol)}
                        className="font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        Grafiği Aç →
                      </button>
                    </div>
                  </div>
                </div>

                {/* Comparison list if present */}
                {r.comparison && r.comparison.length >= 2 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    {r.comparison.map((cmp) => (
                      <div key={cmp.symbol} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                        <div className="flex items-center justify-between font-bold text-slate-900 dark:text-white">
                          <span>{cmp.symbol.replace('USDT', '')}</span>
                          <span className="tabular-nums">{formatMoney(cmp.price)}</span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">
                          Uyum Puanı: <strong>{cmp.unifiedScore}/100</strong> · {cmp.vetoes.length > 0 ? 'Beklemek Güvenli' : 'İzlemeye Uygun'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Collapsible 12 Expert Checks */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setExpandedExperts((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-sky-500 cursor-pointer"
                  >
                    <Cpu className="h-3.5 w-3.5 text-sky-500" />
                    12 Kontrol Noktasının Ayrıntısı
                    {expertsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>

                  {expertsOpen && (
                    <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {r.agentReports.map((ag) => (
                        <div key={ag.agent} className="rounded-lg border border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-900/40 p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2 font-semibold text-slate-900 dark:text-white">
                            <span>{ag.agent}</span>
                            <span className="text-sky-600 dark:text-sky-400 shrink-0">{ag.verdict}</span>
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 mt-1 leading-snug">{ag.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {r.calibrationUpdate && (
                  <div className="border-t border-slate-100 dark:border-slate-800/80 pt-2 text-[11px] text-slate-500 dark:text-slate-400">
                    Akıllı Öğrenme (#{r.calibrationUpdate.learningCount}): {r.calibrationUpdate.noteTr}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: RADAR */}
      {subTab === 'RADAR' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'SCALP', label: 'Hızlı (5 dk)' },
                  { id: 'DAY', label: 'Gün İçi (15 dk)' },
                  { id: 'SWING', label: 'Birkaç Günlük (4 sa)' },
                  { id: 'REVERSAL', label: 'Dönüş Arayanlar (1 sa)' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setScanMode(m.id)}
                  className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    scanMode === m.id
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {m.label}
                </button>
              ))}
              <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs">
                {(['SPOT', 'PERP_RESEARCH'] as const).map((mt) => (
                  <button
                    key={mt}
                    type="button"
                    onClick={() => setScanMarketType(mt)}
                    className={`px-2.5 py-1.5 font-semibold whitespace-nowrap cursor-pointer ${
                      scanMarketType === mt
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {mt === 'SPOT' ? 'Spot Piyasa' : 'Vadeli Piyasa'}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={handleScan}
              disabled={scanLoading}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
            >
              {scanLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Radar className="h-3.5 w-3.5" />}
              {scanLoading ? 'Piyasa Taranıyor...' : 'Piyasayı Şimdi Tara'}
            </button>
          </div>

          {scanError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-500">
              {scanError}
            </div>
          )}

          {scanResult && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span>
                  İncelenen Coin: <strong>{scanResult.evaluatedCount}</strong> · Uygun Aday: <strong>{scanResult.passedCount}</strong> · İzlemede:{' '}
                  <strong>{scanResult.watchCount}</strong> · Beklemeye Alınan: <strong>{scanResult.vetoedCount}</strong>
                </span>
              </div>

              {scanResult.noTradeMessage && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200">
                  {scanResult.noTradeMessage}
                </div>
              )}

              {scanResult.candidates.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">Öne Çıkan Uygun Adaylar</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {scanResult.candidates.map((c) => (
                      <div key={c.candidateId} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3.5 space-y-2.5 text-xs">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-bold text-sm text-slate-900 dark:text-white">{c.symbol.replace('USDT', '')}</span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {c.direction === 'LONG' ? 'Yükseliş Adayı' : 'Düşüş Adayı'} · Puan {c.unifiedScore}/100
                          </span>
                        </div>
                        <div className="tabular-nums text-slate-600 dark:text-slate-300">
                          Fiyat: <strong>{formatMoney(c.price)}</strong>
                          {c.netRR ? ` · Kazanç/Risk: ${c.netRR} kat` : ''}
                        </div>
                        {c.reasons[0] && (
                          <div className="text-slate-500 dark:text-slate-400 leading-snug">{c.reasons[0]}</div>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenCoinChart(c.symbol)}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 py-1.5 font-semibold text-slate-700 dark:text-slate-200 hover:border-sky-500 cursor-pointer"
                        >
                          Grafikte İncele
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {scanResult.watchCandidates.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-sky-600 dark:text-sky-400">Yakından İzlenebilecekler</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {scanResult.watchCandidates.map((c) => (
                      <div key={c.candidateId} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 dark:text-white">{c.symbol.replace('USDT', '')}</span>
                          <span className="font-semibold text-sky-600 dark:text-sky-400 tabular-nums">Puan {c.unifiedScore}/100</span>
                        </div>
                        <div className="tabular-nums text-slate-500 dark:text-slate-400">
                          {formatMoney(c.price)} {c.netRR ? `· Kazanç/Risk: ${c.netRR} kat` : ''}
                        </div>
                        <button type="button" onClick={() => onOpenCoinChart(c.symbol)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 py-1 font-semibold hover:border-sky-500 cursor-pointer">
                          Grafikte İncele
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {scanResult.vetoedCandidates.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-amber-600 dark:text-amber-400">Şu An Beklemeye Alınanlar</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {scanResult.vetoedCandidates.slice(0, 6).map((c) => (
                      <div key={c.candidateId} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3 space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 dark:text-white">{c.symbol.replace('USDT', '')}</span>
                          <span className="font-medium text-amber-600 dark:text-amber-400">Beklemede</span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 leading-snug">
                          {c.vetoes[0] || 'Koşullar henüz olgunlaşmadı.'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: POSITIONS & COACH */}
      {subTab === 'POSITIONS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form onSubmit={handleAddPosition} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-3 text-xs">
            <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <TrendingUp className="h-4 w-4 text-sky-500" /> İşlemini Kaydet
            </div>
            <p className="text-slate-500 dark:text-slate-400 leading-snug">
              Aldığın coini ve fiyatını ekle; Komutan kârını koruman veya zararı durdurman gerektiğinde sana haber versin.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input value={posSymbol} onChange={(e) => setPosSymbol(e.target.value)} placeholder="Coin (örn: BTCUSDT)" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" required />
              <select value={posMode} onChange={(e) => setPosMode(e.target.value as 'MANUAL' | 'PAPER')} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2">
                <option value="MANUAL">Gerçek İşlemim</option>
                <option value="PAPER">Deneme İşlemi</option>
              </select>
              <input type="number" step="any" value={posQty} onChange={(e) => setPosQty(e.target.value)} placeholder="Adet" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" required />
              <input type="number" step="any" value={posEntry} onChange={(e) => setPosEntry(e.target.value)} placeholder="Alış Fiyatın ($)" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" required />
              <input type="number" step="any" value={posSl} onChange={(e) => setPosSl(e.target.value)} placeholder="Zarar Sınırı (isteğe bağlı)" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" />
              <input type="number" step="any" value={posTp1} onChange={(e) => setPosTp1(e.target.value)} placeholder="Hedef Fiyat (isteğe bağlı)" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" />
            </div>
            <button type="submit" className="w-full rounded-lg bg-sky-600 py-2 font-semibold text-white hover:bg-sky-500 cursor-pointer">
              İşlemi Kaydet
            </button>
            {posMsg && <div className="text-sky-600 dark:text-sky-400">{posMsg}</div>}

            {perf && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1 tabular-nums">
                <div className="font-bold text-slate-800 dark:text-slate-200">Genel Durum</div>
                <div>Açık İşlem: {perf.openCount}</div>
                <div>Deneme Sonucu: {perf.paper.count} işlem · Net ${perf.paper.totalRealizedPnlUsdt}</div>
                <div>Gerçek İşlem Sonucu: {perf.manual.count} işlem · Net ${perf.manual.totalRealizedPnlUsdt}</div>
              </div>
            )}
          </form>

          <div className="lg:col-span-2 space-y-3">
            {positions.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-6 text-center text-xs text-slate-500">
                Henüz kayıtlı işlemin yok. Soldaki formdan ekleyebilirsin.
              </div>
            ) : (
              positions.map((p) => {
                const rev = posReviewMap[p.id];
                const revTitle = rev ? decisionHeadlineTr(rev.recommendation).label : '';
                return (
                  <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-sm text-slate-900 dark:text-white">
                        {p.symbol.replace('USDT', '')} · {posModeLabelTr(p.mode)}
                      </div>
                      <span className={`font-semibold ${p.status === 'OPEN' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
                        {posStatusLabelTr(p.status)}
                      </span>
                    </div>
                    <div className="tabular-nums text-slate-600 dark:text-slate-300">
                      Miktar: {p.remainingQuantity} · Alış: {formatMoney(p.avgEntryPrice)} · Koruma Sınırı: {p.stopLoss ? formatMoney(p.stopLoss) : 'Belirlenmedi'} · Hedef: {p.tp1 ? formatMoney(p.tp1) : 'Belirlenmedi'}
                    </div>
                    {p.status === 'OPEN' && (
                      <div className="flex gap-2 pt-1">
                        <button type="button" onClick={() => handleReviewPos(p.id)} className="rounded-lg bg-sky-500/15 border border-sky-500/30 px-3 py-1.5 font-semibold text-sky-600 dark:text-sky-400 cursor-pointer">
                          Komutana Danış
                        </button>
                        <button type="button" onClick={() => handleClosePos(p)} className="rounded-lg bg-rose-500/15 border border-rose-500/30 px-3 py-1.5 font-semibold text-rose-600 dark:text-rose-400 cursor-pointer">
                          İşlemi Kapat
                        </button>
                      </div>
                    )}
                    {rev && (
                      <div className="mt-2 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 space-y-1">
                        <div className="font-bold text-sky-600 dark:text-sky-400 tabular-nums">
                          {revTitle} · Güncel Fiyat: {formatMoney(rev.currentPrice)} · Durum: {rev.pnlPct >= 0 ? '+' : ''}%{rev.pnlPct} (${rev.unrealizedPnlUsdt})
                        </div>
                        <div className="text-slate-700 dark:text-slate-200 leading-relaxed">{rev.explanation}</div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 4: PROVIDERS & SECURITY */}
      {subTab === 'PROVIDERS' && (
        <div className={`grid grid-cols-1 ${authRequired ? 'lg:grid-cols-2' : ''} gap-4`}>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-3 text-xs">
            <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-emerald-500" /> Akıllı Analiz Bağlantı Durumu
            </div>
            <p className="text-slate-500 dark:text-slate-400">
              Komutan yalnızca ücretsiz ve güvenli bağlantıları kullanır; ek maliyet oluşturmaz.
            </p>
            {status?.providers.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">{p.label}</div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">{p.notes}</div>
                </div>
                <span className={`shrink-0 font-semibold ${p.keyConfigured ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
                  {p.keyConfigured ? 'Bağlı' : 'Hazır Değil'}
                </span>
              </div>
            ))}
          </div>

          {authRequired && (
            <form onSubmit={handleChangePassword} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-3 text-xs">
              <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-sky-500" /> Giriş Şifresini Değiştir
              </div>
              <p className="text-slate-500">
                En az 10 karakterli (harf + rakam içeren) güçlü bir şifre belirleyin.
              </p>
              <input
                type="password"
                value={curPwd}
                onChange={(e) => setCurPwd(e.target.value)}
                placeholder="Mevcut şifre"
                required
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-2"
              />
              <input
                type="password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                placeholder="Yeni şifre (en az 8 karakter)"
                minLength={8}
                required
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-2"
              />
              <button type="submit" className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 cursor-pointer">
                Şifreyi Güncelle
              </button>
              {pwdResult && (
                <div className={`rounded-lg p-3 space-y-1.5 ${pwdResult.ok ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/30' : 'bg-rose-500/10 text-rose-500 border border-rose-500/30'}`}>
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4" /> {pwdResult.msg}
                  </div>
                </div>
              )}
            </form>
          )}
        </div>
      )}
    </div>
  );
};
