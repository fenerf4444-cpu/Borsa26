import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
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
import { Timeframe } from '../../types/nexus';
import {
  AiStatusResponse,
  CommanderChatResponse,
  PositionRecord,
  ScanJobResult,
  changePassword,
  createPosition,
  fetchAiStatus,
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
  weakPasswordWarning?: boolean;
  onOpenCoinChart: (sym: string) => void;
}

type CommanderSubTab = 'CHAT' | 'RADAR' | 'POSITIONS' | 'PROVIDERS';

const QUICK_PROMPTS = [
  'Şu anda en güçlü scalp işlem adayları hangileri?',
  'Bugün en yüksek risk ayarlı getiri potansiyeli hangi coinlerde?',
  'Hangi coinde dip dönüşü oluşuyor?',
  'Hangi coin kırılım yapmaya hazırlanıyor?',
  'Şimdi alım yapmak mı, beklemek mi daha mantıklı?',
  'Altcoin sezonu yaklaşıyor mu?',
  'Piyasada likidite tuzağı veya sert düşüş riski var mı?',
];

export const AiCommanderView: React.FC<AiCommanderViewProps> = ({
  symbol,
  timeframe,
  currentPrice,
  weakPasswordWarning,
  onOpenCoinChart,
}) => {
  const [subTab, setSubTab] = useState<CommanderSubTab>('CHAT');
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [question, setQuestion] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<Array<{ q: string; res: CommanderChatResponse }>>([]);

  // Radar state
  const [scanMode, setScanMode] = useState<'SCALP' | 'DAY' | 'SWING' | 'REVERSAL'>('SCALP');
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
      const [st, posRes, perfRes] = await Promise.all([fetchAiStatus(), fetchPositions(), fetchPerformance()]);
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
      const res = await sendCommanderChat({
        message: msg,
        symbol,
        activeSymbol: symbol,
        timeframe,
        activeTimeframe: timeframe,
      });
      setChatHistory((prev) => [{ q: msg, res }, ...prev]);
      if (!textOverride) setQuestion('');
      fetchAiStatus().then(setStatus).catch(() => {});
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Sorgu başarısız');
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
      setScanError(err instanceof Error ? err.message : 'Tarama başarısız');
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
      setPosMsg('Pozisyon kaydedildi.');
      await loadAll();
    } catch (err) {
      setPosMsg(err instanceof Error ? err.message : 'Pozisyon eklenemedi');
    }
  };

  const handleReviewPos = async (id: string) => {
    try {
      const r = await reviewPosition(id, timeframe);
      setPosReviewMap((prev) => ({ ...prev, [id]: r.review }));
    } catch (err) {
      setPosMsg(err instanceof Error ? err.message : 'Değerlendirme başarısız');
    }
  };

  const handleClosePos = async (pos: PositionRecord) => {
    const closePrice = posReviewMap[pos.id]?.currentPrice || currentPrice || pos.avgEntryPrice;
    try {
      await updatePosition(pos.id, { closeQuantity: pos.remainingQuantity, closePrice });
      await loadAll();
    } catch (err) {
      setPosMsg(err instanceof Error ? err.message : 'Kapatılamadı');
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
      setPwdResult({ ok: false, msg: err instanceof Error ? err.message : 'Şifre değiştirilemedi' });
    }
  };

  const configuredCount = status?.providers.filter((p) => p.keyConfigured).length ?? 0;

  return (
    <div className="mx-auto max-w-[1600px] px-3 sm:px-5 py-4 space-y-4">
      {weakPasswordWarning && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Başlangıç şifresi kısa/zayıf. Güvenliğiniz için <strong>Sağlayıcılar & Güvenlik</strong> sekmesinden en az 10 karakterli güçlü bir şifre belirleyin.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('PROVIDERS')}
            className="shrink-0 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
          >
            Şifreyi Güçlendir
          </button>
        </div>
      )}

      {/* Top Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500 border border-sky-500/30">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                NEXUS AI COMMANDER
              </h2>
              <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                FREE-ONLY ($0)
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              12 Uzman Ajan · Aktif Bağlam: <strong>{symbol}</strong> ({timeframe}) · Aktif Sağlayıcı: {configuredCount > 0 ? `${configuredCount} Ücretsiz API` : 'Yerel NEXUS Kurallı Motor'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {status && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-600 dark:text-slate-300">
              Kota: {status.budget.dailyCallsUsed}/{status.budget.dailyCallLimit} gün · {status.budget.minuteCallsUsed}/{status.budget.rpmLimit} dk
            </div>
          )}
          <button
            type="button"
            onClick={() => logoutSession().then(() => window.location.replace('/login'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Çıkış
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {[
          { key: 'CHAT' as const, label: 'Komutan Sohbet & 12 Ajan', icon: Bot },
          { key: 'RADAR' as const, label: 'Fırsat Radarı', icon: Radar },
          { key: 'POSITIONS' as const, label: 'Pozisyon Mentorü & Paper', icon: Wallet },
          { key: 'PROVIDERS' as const, label: 'Sağlayıcılar & Güvenlik', icon: KeyRound },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer transition ${
                active
                  ? 'bg-sky-500 text-white shadow-sm'
                  : 'bg-white dark:bg-[#0e1525] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-sky-500/40'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CHAT & 12 AGENTS */}
      {subTab === 'CHAT' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={chatLoading}
                  onClick={() => handleAsk(q)}
                  className="rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-300 hover:border-sky-500/50 cursor-pointer disabled:opacity-50"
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
                placeholder={`${symbol} (${timeframe}) veya piyasa hakkında sorunuzu yazın...`}
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={chatLoading || !question.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
              >
                {chatLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Sor
              </button>
            </form>

            {chatError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
                {chatError}
              </div>
            )}
          </div>

          {chatHistory.map((item, idx) => {
            const r = item.res;
            return (
              <div key={`${r.snapshot.id}_${idx}`} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Soru: {item.q}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-xs font-bold text-sky-600 dark:text-sky-400">
                        {r.narrative.decision}
                      </span>
                      <span className="rounded-md bg-slate-500/15 border border-slate-500/30 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        {r.intent} · {r.snapshot.classification}
                      </span>
                      {r.snapshot.plan.calibrationStatus === 'UNCALIBRATED' && (
                        <span className="rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          KALİBRASYON YOK
                        </span>
                      )}
                      <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                        {r.snapshot.symbol} ({r.decisionTimeframe}, {r.snapshot.venue}) · ${r.snapshot.price}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Kaynak: {r.provider.label} ({r.provider.model}) · {r.provider.latencyMs}ms
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      TF Gerekçesi: {r.timeframeReason}
                    </div>
                  </div>
                  {r.provider.fallbackBadge && (
                    <span className="rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                      {r.provider.fallbackBadge}
                    </span>
                  )}
                </div>

                <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-100">{r.narrative.summaryTr}</p>

                {r.snapshot.vetoes.length > 0 && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <ShieldAlert className="h-4 w-4" /> Risk Vetosu Aktif
                    </div>
                    {r.snapshot.vetoes.map((v) => (
                      <div key={v}>• {v}</div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                    <div className="font-bold text-slate-900 dark:text-white">Doğrulanmış İşlem Planı</div>
                    <div>Yön: <strong>{r.snapshot.plan.direction}</strong> ({r.snapshot.classification})</div>
                    <div>Giriş Bölgesi: {r.snapshot.plan.entryLow ? `$${r.snapshot.plan.entryLow} - $${r.snapshot.plan.entryHigh}` : 'Yok'}</div>
                    <div>Stop-Loss: {r.snapshot.plan.stop ? `$${r.snapshot.plan.stop}` : 'Yok'}</div>
                    <div>Hedefler: {r.snapshot.plan.tp1 ? `TP1 $${r.snapshot.plan.tp1} / TP2 $${r.snapshot.plan.tp2}` : 'Yok'}</div>
                    <div>
                      Brüt R/R: <strong>{r.snapshot.plan.grossRR ?? '—'}</strong> · Net R/R: <strong>{r.snapshot.plan.netRR ?? '—'}</strong> · Geçerlilik: {new Date(r.snapshot.plan.expiry).toLocaleTimeString('tr-TR')}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Kapalı RVOL: {r.snapshot.closedRvol !== null ? `${r.snapshot.closedRvol}x` : 'MISSING'}
                      {r.snapshot.openCandleRvolPreview !== null ? ` · Açık Mum Ön İzleme: ${r.snapshot.openCandleRvolPreview}x` : ''}
                      {' · '}Funding Z: {r.snapshot.derivatives.fundingZScore ?? 'MISSING'}
                      {' · '}OI Δ: {r.snapshot.derivatives.openInterestDeltaPct !== null ? `%${r.snapshot.derivatives.openInterestDeltaPct}` : 'MISSING'}
                    </div>
                    <div className="text-slate-500">İptal: {r.narrative.invalidationTr}</div>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                    <div className="font-bold text-slate-900 dark:text-white">Koşullu Tetik & Karşıt Senaryo</div>
                    <div><strong>Tetik:</strong> {r.narrative.conditionalTriggerTr}</div>
                    <div><strong>Alternatif / Risk:</strong> {r.narrative.alternativeScenarioTr}</div>
                    <div className="text-[11px] text-slate-500 pt-1">
                      Veri zamanı: {new Date(r.snapshot.asOf).toLocaleString('tr-TR')} · Snapshot: {r.snapshot.id}
                    </div>
                  </div>
                </div>

                {/* 12-Agent Dossier */}
                <div>
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
                    <Cpu className="h-3.5 w-3.5 text-sky-500" /> 12 Uzman Ajan Raporu
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {r.agentReports.map((ag) => (
                      <div key={ag.agent} className="rounded-lg border border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-900/40 p-2.5 text-[11px]">
                        <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white">
                          <span>{ag.agent}</span>
                          <span className="text-sky-600 dark:text-sky-400">{ag.verdict}</span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 mt-0.5">{ag.detail}</div>
                      </div>
                    ))}
                  </div>
                </div>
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
              {(['SCALP', 'DAY', 'SWING', 'REVERSAL'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setScanMode(m)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    scanMode === m
                      ? 'bg-sky-500 text-white'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {m}
                </button>
              ))}
              <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs">
                {(['SPOT', 'PERP_RESEARCH'] as const).map((mt) => (
                  <button
                    key={mt}
                    type="button"
                    onClick={() => setScanMarketType(mt)}
                    className={`px-2.5 py-1.5 font-semibold cursor-pointer ${
                      scanMarketType === mt
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {mt === 'SPOT' ? 'SPOT' : 'PERP'}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={handleScan}
              disabled={scanLoading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
            >
              {scanLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Radar className="h-3.5 w-3.5" />}
              {scanLoading ? 'TARANIYOR...' : 'Şimdi Canlı Tara'}
            </button>
          </div>

          {scanError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-500">
              {scanError}
            </div>
          )}

          {scanResult && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Evren: <strong>{scanResult.universeTotalCount}</strong> · Likit: <strong>{scanResult.scannedUniverseCount}</strong> · Kısa Liste Değerlendirilen: <strong>{scanResult.evaluatedCount}</strong> · Aday: <strong>{scanResult.passedCount}</strong> · İzleme: <strong>{scanResult.watchCount}</strong> · Veto: <strong>{scanResult.vetoedCount}</strong> · Hata: <strong>{scanResult.errorCount}</strong>
                </span>
                {scanResult.status === 'PARTIAL' && (
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                    KISMİ
                  </span>
                )}
              </div>
              {scanResult.noTradeMessage && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                  {scanResult.noTradeMessage}
                </div>
              )}
              {scanResult.candidates.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">Araştırma Adayları</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {scanResult.candidates.map((c) => (
                      <div key={c.candidateId} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3.5 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-sm text-slate-900 dark:text-white">{c.symbol}</span>
                          <span className="rounded bg-sky-500/15 px-2 py-0.5 font-semibold text-sky-600 dark:text-sky-400">
                            {c.classification} · {c.finalClass} ({c.unifiedScore})
                          </span>
                        </div>
                        <div className="font-mono text-slate-600 dark:text-slate-300">
                          ${c.price} · Brüt R/R: {c.grossRR ?? '—'} · Net R/R: {c.netRR ?? '—'} · RVOL: {c.closedRvol ?? '—'}x
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenCoinChart(c.symbol)}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 py-1.5 font-semibold text-slate-700 dark:text-slate-200 hover:border-sky-500 cursor-pointer"
                        >
                          Grafikte Aç
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {scanResult.watchCandidates.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-amber-600 dark:text-amber-400">İzleme Listesi (WATCH)</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {scanResult.watchCandidates.map((c) => (
                      <div key={c.candidateId} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 dark:text-white">{c.symbol}</span>
                          <span className="rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-600 dark:text-amber-400">
                            {c.classification} ({c.unifiedScore})
                          </span>
                        </div>
                        <div className="font-mono text-slate-500">${c.price} · Net R/R: {c.netRR ?? '—'} · RVOL: {c.closedRvol ?? '—'}x</div>
                        <button type="button" onClick={() => onOpenCoinChart(c.symbol)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 py-1 font-semibold hover:border-sky-500 cursor-pointer">
                          Grafikte Aç
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {scanResult.vetoedCandidates.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-rose-500">Veto Edilenler</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {scanResult.vetoedCandidates.slice(0, 6).map((c) => (
                      <div key={c.candidateId} className="rounded-xl border border-rose-500/20 bg-white dark:bg-[#0e1525] p-3 space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 dark:text-white">{c.symbol}</span>
                          <span className="rounded bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-500">{c.classification}</span>
                        </div>
                        <div className="text-[11px] text-rose-500">{c.vetoes[0] || 'Risk vetosu'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: POSITIONS & PAPER */}
      {subTab === 'POSITIONS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form onSubmit={handleAddPosition} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-3 text-xs">
            <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <TrendingUp className="h-4 w-4 text-sky-500" /> Pozisyon Kaydet
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={posSymbol} onChange={(e) => setPosSymbol(e.target.value)} placeholder="Sembol (BTCUSDT)" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" required />
              <select value={posMode} onChange={(e) => setPosMode(e.target.value as 'MANUAL' | 'PAPER')} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2">
                <option value="MANUAL">Gerçek / Manuel</option>
                <option value="PAPER">Paper Trading</option>
              </select>
              <input type="number" step="any" value={posQty} onChange={(e) => setPosQty(e.target.value)} placeholder="Adet" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" required />
              <input type="number" step="any" value={posEntry} onChange={(e) => setPosEntry(e.target.value)} placeholder="Giriş Fiyatı" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" required />
              <input type="number" step="any" value={posSl} onChange={(e) => setPosSl(e.target.value)} placeholder="Stop-Loss (ops.)" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" />
              <input type="number" step="any" value={posTp1} onChange={(e) => setPosTp1(e.target.value)} placeholder="TP1 (ops.)" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-2" />
            </div>
            <button type="submit" className="w-full rounded-lg bg-sky-600 py-2 font-semibold text-white hover:bg-sky-500 cursor-pointer">
              Pozisyonu Kaydet
            </button>
            {posMsg && <div className="text-sky-500">{posMsg}</div>}

            {perf && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold">Performans Özeti</div>
                <div>Açık Pozisyon: {perf.openCount}</div>
                <div>Paper: {perf.paper.count} işlem · Net PnL: ${perf.paper.totalRealizedPnlUsdt}</div>
                <div>Manuel: {perf.manual.count} işlem · Net PnL: ${perf.manual.totalRealizedPnlUsdt}</div>
              </div>
            )}
          </form>

          <div className="lg:col-span-2 space-y-3">
            {positions.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-6 text-center text-xs text-slate-500">
                Henüz kayıtlı pozisyon yok.
              </div>
            ) : (
              positions.map((p) => {
                const rev = posReviewMap[p.id];
                return (
                  <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-sm text-slate-900 dark:text-white">
                        {p.symbol} · {p.side} ({p.mode})
                      </div>
                      <span className={`rounded px-2 py-0.5 font-semibold ${p.status === 'OPEN' ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/15 text-slate-400'}`}>
                        {p.status}
                      </span>
                    </div>
                    <div className="font-mono text-slate-600 dark:text-slate-300">
                      Kalan: {p.remainingQuantity} @ ${p.avgEntryPrice} · SL: {p.stopLoss ?? '—'} · TP1: {p.tp1 ?? '—'} · Gerçekleşmiş PnL: ${p.realizedPnlUsdt}
                    </div>
                    {p.status === 'OPEN' && (
                      <div className="flex gap-2 pt-1">
                        <button type="button" onClick={() => handleReviewPos(p.id)} className="rounded-lg bg-sky-500/15 border border-sky-500/30 px-3 py-1.5 font-semibold text-sky-600 dark:text-sky-400 cursor-pointer">
                          AI ile Değerlendir
                        </button>
                        <button type="button" onClick={() => handleClosePos(p)} className="rounded-lg bg-rose-500/15 border border-rose-500/30 px-3 py-1.5 font-semibold text-rose-600 dark:text-rose-400 cursor-pointer">
                          Pozisyonu Kapat
                        </button>
                      </div>
                    )}
                    {rev && (
                      <div className="mt-2 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 space-y-1">
                        <div className="font-bold text-sky-600 dark:text-sky-400">
                          {rev.recommendation} · Güncel: ${rev.currentPrice} · Açık PnL: ${rev.unrealizedPnlUsdt} ({rev.pnlPct}%)
                        </div>
                        <div>{rev.explanation}</div>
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
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-3 text-xs">
            <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-emerald-500" /> Ücretsiz AI Sağlayıcı Durumu
            </div>
            {status?.providers.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">{p.label}</div>
                  <div className="text-slate-500">Model: {p.activeModel}</div>
                  <div className="text-[11px] text-slate-400">{p.notes}</div>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 font-semibold ${p.keyConfigured ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/15 text-slate-400'}`}>
                  {p.keyConfigured ? 'Anahtar Hazır' : 'Anahtar Yok'}
                </span>
              </div>
            ))}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
              <div className="font-semibold text-slate-700 dark:text-slate-300">Devre Dışı Sağlayıcılar (Ücretsiz Garanti Yok)</div>
              {status?.disabledProviders.map((d) => (
                <div key={d.id} className="text-[11px] text-slate-500">
                  • <strong>{d.label}:</strong> {d.reason}
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleChangePassword} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 space-y-3 text-xs">
            <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-sky-500" /> Terminal Şifresini Değiştir
            </div>
            <p className="text-slate-500">
              Başlangıç şifresi kısa olduğu için en az 10 karakterli (harf + rakam içeren) güçlü bir şifre belirleyin.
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
              placeholder="Yeni güçlü şifre (min 8 karakter)"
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
                {pwdResult.hash && (
                  <div className="font-mono text-[10px] break-all select-all bg-black/20 p-2 rounded">
                    APP_PASSWORD_HASH={pwdResult.hash}
                  </div>
                )}
              </div>
            )}
          </form>
        </div>
      )}
    </div>
  );
};
