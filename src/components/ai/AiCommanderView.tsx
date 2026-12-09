import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellRing,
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
  ShieldCheck,
  Trash2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  CommanderTrackedTrade,
  IndicatorParams,
  LayerWeights,
  SignalAssessment,
  TfDirectionSignal,
  Timeframe,
} from '../../types/nexus';
import {
  AiStatusResponse,
  ClientEngineContext,
  CommanderChatResponse,
  PositionRecord,
  ScanCandidate,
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
import {
  clearCommanderChatHistory,
  loadCommanderChatHistory,
  loadCommanderScanResult,
  saveCommanderChatHistory,
  saveCommanderScanResult,
} from '../../utils/storage';

export type CommanderTradeDraft = Omit<
  CommanderTrackedTrade,
  'id' | 'status' | 'createdAt' | 'lastPrice' | 'lastCheckedAt'
> & { currentPrice?: number };

interface AiCommanderViewProps {
  symbol: string;
  timeframe: Timeframe;
  currentPrice: number;
  assessment?: SignalAssessment | null;
  trackedTrades?: CommanderTrackedTrade[];
  onTrackTrade?: (draft: CommanderTradeDraft) => CommanderTrackedTrade;
  onCloseTrackedTrade?: (id: string) => void;
  onRemoveTrackedTrade?: (id: string) => void;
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

function renderColoredDirectionText(text: string): React.ReactNode {
  if (!text) return null;
  const regex =
    /(?<![A-ZÇĞİÖŞÜa-zçğıöşü])(GÜÇLÜ AL|ERKEN AL|GÜÇLÜ SAT|ERKEN SAT|LONG|SHORT|AL|SAT)(?![A-ZÇĞİÖŞÜa-zçğıöşü])/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let k = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const isGreen = token === 'AL' || token === 'LONG' || token === 'GÜÇLÜ AL' || token === 'ERKEN AL';
    parts.push(
      <span
        key={`tok-${k++}`}
        className={isGreen ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}
      >
        {token}
      </span>
    );
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function calcStopRiskPct(entry: number | null | undefined, stop: number | null | undefined): number | null {
  if (!entry || !stop || entry <= 0 || stop <= 0) return null;
  return Number(((Math.abs(entry - stop) / entry) * 100).toFixed(2));
}

function renderTfStrip(tfSignals?: TfDirectionSignal[]) {
  if (!tfSignals || tfSignals.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono tabular-nums">
      <span className="text-slate-500 dark:text-slate-400 font-sans font-semibold">Zamansallık:</span>
      {tfSignals.map((item) => {
        const cls =
          item.signal === 'AL'
            ? 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10'
            : item.signal === 'SAT'
            ? 'text-rose-500 border-rose-500/30 bg-rose-500/10'
            : 'text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-slate-700 bg-slate-100/60 dark:bg-slate-800/40';
        return (
          <span key={item.tf} className={`px-1.5 py-0.5 rounded border font-bold ${cls}`}>
            {item.tf} {item.signal}
          </span>
        );
      })}
    </div>
  );
}

function decisionHeadlineTr(decision: string): { label: string; tone: 'good' | 'watch' | 'warn' | 'info' } {
  switch (decision) {
    case 'AL_ADAYI':
      return { label: 'AL (LONG) İçin Uygun Görünüyor', tone: 'good' };
    case 'SAT_ADAYI':
      return { label: 'SAT (SHORT) İçin Uygun Görünüyor', tone: 'warn' };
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
  trackedTrades = [],
  onTrackTrade,
  onCloseTrackedTrade,
  onRemoveTrackedTrade,
  onApplyAiCalibration,
  weakPasswordWarning,
  onOpenCoinChart,
}) => {
  const shortCoin = symbol.replace('USDT', '');

  const QUICK_PROMPTS = [
    'Tüm tokenleri makro, formasyon ve indikatörlerle tara; Long/Short farketmez en uygun vur-kaç scalp fırsatlarını güven sıralamasına göre listele',
    `${shortCoin} şu an alınır mı, yoksa beklemek mi iyi?`,
    'Bugün genel piyasa nasıl, yön nereye gidiyor?',
    'Şu anda yükselme potansiyeli en güçlü coinler hangileri?',
    'Hızlı kısa vadeli işlem fırsatı var mı?',
    'Dipten dönüş sinyali veren coin var mı?',
  ];

  const [subTab, setSubTab] = useState<CommanderSubTab>('CHAT');
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [question, setQuestion] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<
    Array<{ q: string; createdAt?: number; res?: CommanderChatResponse; trackedNotice?: CommanderTrackedTrade }>
  >(() => loadCommanderChatHistory());
  const [expandedExperts, setExpandedExperts] = useState<Record<number, boolean>>({});

  // Radar state
  const [scanMode, setScanMode] = useState<'SCALP' | 'DAY' | 'SWING' | 'REVERSAL'>('SCALP');
  const [scanMarketType, setScanMarketType] = useState<'SPOT' | 'PERP_RESEARCH'>('PERP_RESEARCH');
  const [scanLoading, setScanLoading] = useState(false);
  const [scanResult, setScanResult] = useState<ScanJobResult | null>(() => loadCommanderScanResult());
  const [scanError, setScanError] = useState<string | null>(null);

  useEffect(() => {
    saveCommanderChatHistory(chatHistory);
  }, [chatHistory]);

  useEffect(() => {
    saveCommanderScanResult(scanResult);
  }, [scanResult]);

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

  const buildDraftFromCandidate = (c: ScanCandidate): CommanderTradeDraft => {
    const entry =
      c.plan.entryLow && c.plan.entryHigh
        ? Number(((c.plan.entryLow + c.plan.entryHigh) / 2).toFixed(6))
        : c.plan.entryLow || c.price;
    const isLong = c.direction !== 'SHORT';
    const tp1 = c.plan.tp1 || Number((entry * (isLong ? 1.012 : 0.988)).toFixed(6));
    const stopLoss = c.plan.stop || Number((entry * (isLong ? 0.992 : 1.008)).toFixed(6));
    const conf = Math.round(c.confidence);
    return {
      symbol: c.symbol,
      side: isLong ? 'LONG' : 'SHORT',
      timeframe: c.timeframe,
      marketType: c.marketType,
      entryPrice: entry,
      tp1,
      tp2: c.plan.tp2 || null,
      stopLoss,
      confidence: conf,
      riskPct: c.riskPct ?? Math.max(4, Math.min(95, 100 - conf)),
      currentPrice: c.price,
      note: c.topFormation || undefined,
    };
  };

  const handleTrackCandidate = (c: ScanCandidate) => {
    if (!onTrackTrade) return;
    const created = onTrackTrade(buildDraftFromCandidate(c));
    setChatHistory((prev) => [
      { q: `${c.symbol.replace('USDT', '')} ${created.side} işleme girdim`, createdAt: Date.now(), trackedNotice: created },
      ...prev,
    ]);
  };

  const handleTrackSnapshot = (snap: CommanderChatResponse['snapshot']) => {
    if (!onTrackTrade) return;
    const entry =
      snap.plan.entryLow && snap.plan.entryHigh
        ? Number(((snap.plan.entryLow + snap.plan.entryHigh) / 2).toFixed(6))
        : snap.plan.entryLow || snap.price;
    const isLong =
      snap.plan.direction === 'LONG'
        ? true
        : snap.plan.direction === 'SHORT'
        ? false
        : !(assessment?.symbol === snap.symbol && assessment.finalClass.includes('SAT'));
    const tp1 = snap.plan.tp1 || Number((entry * (isLong ? 1.012 : 0.988)).toFixed(6));
    const stopLoss = snap.plan.stop || Number((entry * (isLong ? 0.992 : 1.008)).toFixed(6));
    const conf = snap.confidence ?? Math.round(assessment?.confidence ?? 65);
    const created = onTrackTrade({
      symbol: snap.symbol,
      side: isLong ? 'LONG' : 'SHORT',
      timeframe: snap.timeframe,
      marketType: snap.marketType,
      entryPrice: entry,
      tp1,
      tp2: snap.plan.tp2 || null,
      stopLoss,
      confidence: conf,
      riskPct: snap.riskPct ?? Math.max(4, Math.min(95, 100 - conf)),
      currentPrice: snap.price,
    });
    setChatHistory((prev) => [
      { q: `${snap.symbol.replace('USDT', '')} ${created.side} işleme girdim`, createdAt: Date.now(), trackedNotice: created },
      ...prev,
    ]);
  };

  const tryHandleGirdimCommand = (msg: string): CommanderTrackedTrade | null => {
    if (!onTrackTrade) return null;
    const lower = msg.toLowerCase();
    const isEntryIntent = /\b(girdim|işleme girdim|islem girdim|aldım|aldim|işlem açtım|islem actim|short açtım|long açtım|takip et)\b/i.test(
      lower
    );
    if (!isEntryIntent) return null;

    // Collect candidates from latest scan in chat or radar
    const latestChatWithScan = chatHistory.find((h) => h.res?.scan);
    const scanObj = latestChatWithScan?.res?.scan || scanResult;
    const allCands: ScanCandidate[] = scanObj
      ? [
          ...scanObj.candidates,
          ...scanObj.watchCandidates.filter((w) => w.direction !== 'NO_TRADE'),
        ]
      : [];

    // 1. Rank reference (#1, #2, 1., 2.)
    const rankMatch = msg.match(/(?:#|no\.?\s*|sıra\s*)(\d+)|^(\d+)\s*[.)]?\s*(?:girdim|aldım)/i);
    if (rankMatch && allCands.length > 0) {
      const idx = Number(rankMatch[1] || rankMatch[2]) - 1;
      if (idx >= 0 && idx < allCands.length) {
        return onTrackTrade(buildDraftFromCandidate(allCands[idx]));
      }
    }

    // 2. Symbol token in message
    const stopWords = new Set([
      'GIRDIM', 'GİRDİM', 'ISLEM', 'İŞLEM', 'ISLEME', 'İŞLEME', 'ALDIM', 'ACTIM', 'AÇTIM',
      'LONG', 'SHORT', 'AL', 'SAT', 'TAKIP', 'TAKİP', 'ET', 'BEN', 'SU', 'ŞU', 'AN',
      'DOLARDAN', 'DOLAR', 'USDT', 'FİYATTAN', 'FIYATTAN', 'NE', 'YAPAYIM',
    ]);
    const rawTokens = msg.toUpperCase().match(/\b[A-Z0-9]{2,12}\b/g) || [];
    const matchedTickerToken = rawTokens.find((t) => !stopWords.has(t) && !/^\d+$/.test(t));
    const parsedSym = matchedTickerToken
      ? matchedTickerToken.endsWith('USDT')
        ? matchedTickerToken
        : `${matchedTickerToken}USDT`
      : null;

    if (parsedSym) {
      const candMatch = allCands.find((c) => c.symbol === parsedSym);
      if (candMatch) {
        const draft = buildDraftFromCandidate(candMatch);
        // Check if user specified explicit price or side
        if (/\b(short|sat)\b/i.test(lower)) draft.side = 'SHORT';
        else if (/\b(long|al)\b/i.test(lower)) draft.side = 'LONG';
        const pxMatch = msg.match(/(?:^|\s)(\d+(?:[.,]\d+)?)(?:\s*(?:usd|usdt|dolar|dolardan|\$))?(?:\s|$)/i);
        const explicitPx = pxMatch ? Number(pxMatch[1].replace(',', '.')) : NaN;
        if (Number.isFinite(explicitPx) && explicitPx > 0) {
          draft.entryPrice = explicitPx;
        }
        return onTrackTrade(draft);
      }
    }

    // 3. Fallback to latest chat snapshot or active chart coin
    const latestSnap = chatHistory.find((h) => h.res?.snapshot)?.res?.snapshot;
    const targetSym = parsedSym || (allCands[0]?.symbol ?? latestSnap?.symbol ?? symbol);
    const matchingCand = allCands.find((c) => c.symbol === targetSym);
    if (matchingCand && !parsedSym) {
      return onTrackTrade(buildDraftFromCandidate(matchingCand));
    }

    const explicitSide: 'LONG' | 'SHORT' | null = /\b(short|sat|düşüş)\b/i.test(lower)
      ? 'SHORT'
      : /\b(long|al|yükseliş)\b/i.test(lower)
      ? 'LONG'
      : null;

    const pxMatch = msg.match(/(?:^|\s)(\d+(?:[.,]\d+)?)(?:\s*(?:usd|usdt|dolar|dolardan|\$))?(?:\s|$)/i);
    const explicitPx = pxMatch ? Number(pxMatch[1].replace(',', '.')) : NaN;

    const refSnap = latestSnap && latestSnap.symbol === targetSym ? latestSnap : null;
    const refPx =
      Number.isFinite(explicitPx) && explicitPx > 0
        ? explicitPx
        : refSnap?.price || (targetSym === symbol && currentPrice > 0 ? currentPrice : 0);

    if (refPx <= 0) return null;

    const side: 'LONG' | 'SHORT' =
      explicitSide ||
      (refSnap?.plan.direction === 'SHORT'
        ? 'SHORT'
        : refSnap?.plan.direction === 'LONG'
        ? 'LONG'
        : assessment?.symbol === targetSym && assessment.finalClass.includes('SAT')
        ? 'SHORT'
        : 'LONG');

    const tp1 =
      refSnap?.plan.tp1 && !explicitPx
        ? refSnap.plan.tp1
        : Number((refPx * (side === 'LONG' ? 1.012 : 0.988)).toFixed(6));
    const stopLoss =
      refSnap?.plan.stop && !explicitPx
        ? refSnap.plan.stop
        : Number((refPx * (side === 'LONG' ? 0.992 : 1.008)).toFixed(6));
    const conf = refSnap?.confidence ?? Math.round(assessment?.confidence ?? 68);

    return onTrackTrade({
      symbol: targetSym,
      side,
      timeframe: refSnap?.timeframe || timeframe,
      marketType: side === 'SHORT' ? 'PERP_RESEARCH' : 'SPOT',
      entryPrice: refPx,
      tp1,
      tp2: refSnap?.plan.tp2 || Number((refPx * (side === 'LONG' ? 1.022 : 0.978)).toFixed(6)),
      stopLoss,
      confidence: conf,
      riskPct: refSnap?.riskPct ?? Math.max(4, Math.min(95, 100 - conf)),
      currentPrice: refPx,
    });
  };

  const handleAsk = async (textOverride?: string) => {
    const msg = (textOverride ?? question).trim();
    if (!msg || chatLoading) return;

    const trackedNow = tryHandleGirdimCommand(msg);
    const alsoAsksQuestion = /\?|ne yapay|durum|analiz|nasıl|nasil|öner|oneri/i.test(msg);
    if (trackedNow && !alsoAsksQuestion) {
      setChatHistory((prev) => [{ q: msg, createdAt: Date.now(), trackedNotice: trackedNow }, ...prev]);
      if (!textOverride) setQuestion('');
      return;
    }

    setChatLoading(true);
    setChatError(null);
    try {
      let clientContext: ClientEngineContext | undefined;
      if (assessment && assessment.symbol === symbol) {
        const htfMatch4h = assessment.htfAlignmentLabel?.match(/4H\s+(AL|SAT|NÖTR)/);
        const htfMatch1d = assessment.htfAlignmentLabel?.match(/1D\s+(AL|SAT|NÖTR)/);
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
          activeSymbol: assessment.symbol,
          activeTimeframe: assessment.timeframe,
          finalClass: assessment.finalClass,
          action: assessment.simpleVerdict?.action,
          netDirectionalEdge: assessment.directionalEvidence?.netDirectionalEdge,
          htfAligned: assessment.htfAligned,
          htfDir4H: (htfMatch4h?.[1] as 'AL' | 'SAT' | 'NÖTR' | undefined) ?? undefined,
          htfDir1D: (htfMatch1d?.[1] as 'AL' | 'SAT' | 'NÖTR' | undefined) ?? undefined,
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
      setChatHistory((prev) => [
        { q: msg, createdAt: Date.now(), res, trackedNotice: trackedNow || undefined },
        ...prev,
      ]);
      if (!textOverride) setQuestion('');
      if (
        res.calibrationUpdate &&
        res.calibrationUpdate.source !== 'KOMUTAN_LOOP' &&
        onApplyAiCalibration
      ) {
        onApplyAiCalibration({
          weights: res.calibrationUpdate.weights,
          indicatorParams: res.calibrationUpdate.indicatorParams,
          confidenceThreshold: res.calibrationUpdate.confidenceThreshold,
        });
      }
      fetchAiStatus().then(setStatus).catch(() => {});
    } catch (err) {
      if (trackedNow) {
        setChatHistory((prev) => [{ q: msg, createdAt: Date.now(), trackedNotice: trackedNow }, ...prev]);
      } else {
        setChatError(err instanceof Error ? err.message : 'Şu an yanıt alınamadı, lütfen tekrar deneyin.');
      }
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

      {/* Live Background Trade Tracker Strip (TP1 & Stop Alerts across browser) */}
      {trackedTrades.length > 0 && (subTab === 'CHAT' || subTab === 'RADAR' || subTab === 'POSITIONS') && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
              <BellRing className="h-4 w-4 text-emerald-500" />
              <span>Arka Plan İşlem Takipçisi ({trackedTrades.filter((t) => t.status === 'OPEN').length} Aktif)</span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Tarayıcı arka planında 10 sn aralıkla izlenir · TP1 ve Stop yaklaşımında sesli + push uyarı verir
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {trackedTrades.slice(0, 9).map((t) => {
              const isLong = t.side === 'LONG';
              const pnlPct =
                t.entryPrice > 0 && t.lastPrice > 0
                  ? ((isLong ? t.lastPrice - t.entryPrice : t.entryPrice - t.lastPrice) / t.entryPrice) * 100
                  : 0;
              const statusLabel =
                t.status === 'TP1_HIT'
                  ? 'TP1 Hedefine Ulaşıldı'
                  : t.status === 'STOP_HIT'
                  ? 'Stop Tetiklendi'
                  : t.status === 'CLOSED'
                  ? 'Kapatıldı'
                  : t.stopApproachingWarned
                  ? 'Stop Yaklaştı · Uyarı'
                  : t.tp1ApproachingWarned
                  ? 'TP1 Yaklaştı · Kâr Al'
                  : 'İzleniyor';
              const statusTone =
                t.status === 'TP1_HIT' || t.tp1ApproachingWarned
                  ? 'text-emerald-500'
                  : t.status === 'STOP_HIT' || t.stopApproachingWarned
                  ? 'text-rose-500'
                  : 'text-sky-500';

              const fullSpan = Math.abs(t.tp1 - t.stopLoss);
              const progressRatio =
                fullSpan > 0
                  ? Math.max(
                      0,
                      Math.min(
                        100,
                        Math.round(
                          ((isLong ? t.lastPrice - t.stopLoss : t.stopLoss - t.lastPrice) / fullSpan) * 100
                        )
                      )
                    )
                  : 50;

              return (
                <div
                  key={t.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-2.5 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenCoinChart(t.symbol)}
                        className="font-bold text-slate-900 dark:text-white hover:underline cursor-pointer"
                      >
                        {t.symbol.replace('USDT', '')}
                      </button>
                      <span className={isLong ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                        {isLong ? 'AL (LONG)' : 'SAT (SHORT)'}
                      </span>
                      <span className="text-[10px] text-slate-400">· {t.timeframe}</span>
                    </div>
                    <span className={`text-[11px] font-semibold ${statusTone}`}>{statusLabel}</span>
                  </div>

                  <div className="grid grid-cols-4 gap-1 tabular-nums text-[11px]">
                    <div>
                      <div className="text-[10px] text-slate-500">Giriş</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{formatMoney(t.entryPrice)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Anlık</div>
                      <div className={`font-bold ${pnlPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {formatMoney(t.lastPrice)} ({pnlPct >= 0 ? '+' : ''}
                        {pnlPct.toFixed(2)}%)
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Satış (TP1)</div>
                      <div className="font-semibold text-emerald-500">{formatMoney(t.tp1)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Zarar Kes</div>
                      <div className="font-semibold text-rose-500">{formatMoney(t.stopLoss)}</div>
                    </div>
                  </div>

                  <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        progressRatio >= 50 ? 'bg-emerald-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${progressRatio}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      Güven %{t.confidence} · Risk %{t.riskPct}
                    </span>
                    <div className="flex items-center gap-2">
                      {t.status === 'OPEN' && onCloseTrackedTrade && (
                        <button
                          type="button"
                          onClick={() => onCloseTrackedTrade(t.id)}
                          className="text-slate-600 dark:text-slate-300 hover:text-sky-500 font-semibold cursor-pointer"
                        >
                          Kapat
                        </button>
                      )}
                      {onRemoveTrackedTrade && (
                        <button
                          type="button"
                          onClick={() => onRemoveTrackedTrade(t.id)}
                          className="inline-flex items-center text-slate-400 hover:text-rose-500 cursor-pointer"
                          title="Takibi Sil"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 1: CHAT */}
      {subTab === 'CHAT' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Merak ettiğin coini veya piyasanın genel durumunu günlük dille sor; verdiğim tüm yanıtlar tarayıcıda kalıcı olarak saklanır.
              </span>
              {chatHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearCommanderChatHistory();
                    setChatHistory([]);
                    setExpandedExperts({});
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:text-rose-500 hover:border-rose-500/40 cursor-pointer shrink-0"
                >
                  <Trash2 className="h-3 w-3" />
                  Geçmişi Temizle ({chatHistory.length})
                </button>
              )}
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
                placeholder={`Örn: "${shortCoin} güvenli mi?", "#1 girdim" veya "ETH short girdim" (TP1/Stop otomatik takip edilir)`}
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
            if (!item.res && item.trackedNotice) {
              const tr = item.trackedNotice;
              const isLong = tr.side === 'LONG';
              return (
                <div
                  key={`tracked_${tr.id}_${idx}`}
                  className="rounded-xl border border-emerald-500/35 bg-white dark:bg-[#0e1525] p-4 space-y-2 text-xs"
                >
                  <div className="text-slate-500 dark:text-slate-400">Komut: {item.q}</div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <BellRing className="h-4 w-4 text-emerald-500" />
                      <span>
                        {tr.symbol.replace('USDT', '')}{' '}
                        <span className={isLong ? 'text-emerald-500' : 'text-rose-500'}>
                          {isLong ? 'AL (LONG)' : 'SAT (SHORT)'}
                        </span>{' '}
                        Arka Plan Takibine Alındı
                      </span>
                    </div>
                    <span className="tabular-nums text-slate-500">
                      Güven %{tr.confidence} · Risk %{tr.riskPct}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-500">Giriş</div>
                      <div className="font-bold text-slate-900 dark:text-white">{formatMoney(tr.entryPrice)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Satış (TP1)</div>
                      <div className="font-bold text-emerald-500">{formatMoney(tr.tp1)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Zarar Kes (Stop)</div>
                      <div className="font-bold text-rose-500">{formatMoney(tr.stopLoss)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Uyarı Sistemi</div>
                      <div className="font-semibold text-emerald-500">TP1 &amp; Stop Bildirimi Açık</div>
                    </div>
                  </div>
                </div>
              );
            }

            const r = item.res!;
            const verdict = decisionHeadlineTr(r.narrative.decision);
            const verdictColor =
              verdict.tone === 'good'
                ? 'text-emerald-500'
                : verdict.tone === 'warn'
                ? 'text-rose-500'
                : verdict.tone === 'watch'
                ? 'text-sky-500'
                : 'text-slate-700 dark:text-slate-200';
            const expertsOpen = Boolean(expandedExperts[idx]);
            const macroH = r.snapshot.macroContext.horizons;
            const snapConf = r.snapshot.confidence ?? Math.round(assessment?.confidence ?? 65);
            const snapRisk = r.snapshot.riskPct ?? Math.max(4, Math.min(95, 100 - snapConf));
            const snapStopRisk =
              r.snapshot.stopRiskPct ?? calcStopRiskPct(r.snapshot.plan.entryLow || r.snapshot.price, r.snapshot.plan.stop);
            const snapAlreadyTracked = trackedTrades.some(
              (t) => t.symbol === r.snapshot.symbol && t.status === 'OPEN'
            );

            const savedTimeStr = item.createdAt
              ? new Date(item.createdAt).toLocaleString('tr-TR', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : null;

            return (
              <div key={`${r.snapshot.id}_${idx}`} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-4 sm:p-5 space-y-3.5">
                {/* Clean Concise Header */}
                <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="truncate">Soru: {item.q}</span>
                    {savedTimeStr && <span className="shrink-0 tabular-nums">{savedTimeStr} · Kayıtlı</span>}
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className={`text-base sm:text-lg font-bold ${verdictColor}`}>
                      {renderColoredDirectionText(verdict.label)}
                    </div>
                    <div className="text-xs tabular-nums font-medium text-slate-600 dark:text-slate-300">
                      {r.snapshot.symbol.replace('USDT', '')} · {formatMoney(r.snapshot.price)} · {r.decisionTimeframe} Grafik ·{' '}
                      <span className="text-emerald-500 font-semibold">Güven %{snapConf}</span> ·{' '}
                      <span className="text-rose-500 font-semibold">Risk %{snapRisk}</span>
                    </div>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-snug">
                    {renderColoredDirectionText(r.narrative.summaryTr)}
                  </p>
                </div>

                {/* Primary Coin Multi-Timeframe AL / SAT Row */}
                {r.snapshot.tfSignals && r.snapshot.tfSignals.length > 0 && !r.scan && (
                  <div className="py-1">{renderTfStrip(r.snapshot.tfSignals)}</div>
                )}

                {/* Macro 4-Horizon Glance when available */}
                {macroH && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 border-y border-slate-100 dark:border-slate-800/80 py-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Genel Piyasa Yönü:</span>
                    <span>
                      4 Saatlik:{' '}
                      <strong className={macroH.fourHour?.direction === 'YUKARI' ? 'text-emerald-500' : macroH.fourHour?.direction === 'AŞAĞI' ? 'text-rose-500' : ''}>
                        {horizonTr(macroH.fourHour?.direction)}
                      </strong>
                    </span>
                    <span>
                      Günlük:{' '}
                      <strong className={macroH.daily?.direction === 'YUKARI' ? 'text-emerald-500' : macroH.daily?.direction === 'AŞAĞI' ? 'text-rose-500' : ''}>
                        {horizonTr(macroH.daily?.direction)}
                      </strong>
                    </span>
                    <span>
                      Haftalık:{' '}
                      <strong className={macroH.weekly?.direction === 'YUKARI' ? 'text-emerald-500' : macroH.weekly?.direction === 'AŞAĞI' ? 'text-rose-500' : ''}>
                        {horizonTr(macroH.weekly?.direction)}
                      </strong>
                    </span>
                    <span>
                      Aylık:{' '}
                      <strong className={macroH.monthly?.direction === 'YUKARI' ? 'text-emerald-500' : macroH.monthly?.direction === 'AŞAĞI' ? 'text-rose-500' : ''}>
                        {horizonTr(macroH.monthly?.direction)}
                      </strong>
                    </span>
                  </div>
                )}

                {/* Ranked multi-token scan list with Zamansallık AL/SAT, Giriş, Satış, Güven%, Risk%, and Track Button */}
                {r.scan && (() => {
                  const rankedItems = [
                    ...r.scan.candidates.map((c) => ({ ...c, _tier: 'ONAYLI' as const })),
                    ...r.scan.watchCandidates
                      .filter((w) => w.direction !== 'NO_TRADE')
                      .slice(0, Math.max(0, 8 - r.scan.candidates.length))
                      .map((c) => ({ ...c, _tier: 'KOSULLU' as const })),
                  ].sort((a, b) => {
                    if (a._tier !== b._tier) return a._tier === 'ONAYLI' ? -1 : 1;
                    return b.confidence - a.confidence || b.researchRank - a.researchRank;
                  });

                  if (rankedItems.length === 0) return null;

                  return (
                    <div className="space-y-2.5 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                        <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <Radar className="h-4 w-4 text-sky-500" />
                          Zamansallık, Giriş / Satış, Güven &amp; Risk Sıralaması
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {r.scan.evaluatedCount} token · {r.scan.timeframe} ·{' '}
                          {r.scan.marketType === 'PERP_RESEARCH' ? 'Long & Short Vadeli' : 'Spot'}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {rankedItems.map((c, cIdx) => {
                          const isLong = c.direction === 'LONG';
                          const riskPct = c.riskPct ?? Math.max(4, Math.min(95, 100 - c.confidence));
                          const stopRiskPct =
                            c.stopRiskPct ?? calcStopRiskPct(c.plan.entryLow || c.price, c.plan.stop);
                          const isTracked = trackedTrades.some(
                            (t) => t.symbol === c.symbol && t.side === (isLong ? 'LONG' : 'SHORT') && t.status === 'OPEN'
                          );
                          return (
                            <div
                              key={c.candidateId}
                              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-mono font-bold text-slate-500 dark:text-slate-400">
                                    #{cIdx + 1}
                                  </span>
                                  <span className="font-bold text-sm text-slate-900 dark:text-white">
                                    {c.symbol.replace('USDT', '')}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-bold text-[11px] ${
                                      isLong
                                        ? 'bg-emerald-500/15 text-emerald-500'
                                        : 'bg-rose-500/15 text-rose-500'
                                    }`}
                                  >
                                    {isLong ? 'AL · LONG' : 'SAT · SHORT'}
                                  </span>
                                  <span
                                    className={`text-[10px] font-semibold ${
                                      c._tier === 'ONAYLI' ? 'text-emerald-500' : 'text-amber-500'
                                    }`}
                                  >
                                    {c._tier === 'ONAYLI' ? 'Onaylı' : 'Koşullu'}
                                  </span>
                                </div>
                                <div className="text-right tabular-nums shrink-0 font-mono">
                                  <span className="font-bold text-emerald-500">Güven %{c.confidence}</span>
                                  <span className="text-slate-400 mx-1">·</span>
                                  <span className="font-bold text-rose-500">Risk %{riskPct}</span>
                                </div>
                              </div>

                              {/* Multi-timeframe AL / SAT strip */}
                              {renderTfStrip(c.tfSignals)}

                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-2 tabular-nums">
                                <div>
                                  <div className="text-[10px] text-slate-500">Giriş</div>
                                  <div className="font-semibold text-slate-900 dark:text-white">
                                    {c.plan.entryLow ? formatMoney(c.plan.entryLow) : formatMoney(c.price)}
                                  </div>
                                </div>
                                <div>
                                  <div className="text-[10px] text-slate-500">Satış / Kâr Al (TP1)</div>
                                  <div className="font-semibold text-emerald-500">
                                    {c.plan.tp1 ? formatMoney(c.plan.tp1) : '—'}
                                  </div>
                                </div>
                                <div>
                                  <div className="text-[10px] text-slate-500">Zarar Kes (Stop)</div>
                                  <div className="font-semibold text-rose-500">
                                    {c.plan.stop ? formatMoney(c.plan.stop) : '—'}
                                    {stopRiskPct !== null ? ` (-%${stopRiskPct})` : ''}
                                  </div>
                                </div>
                                <div>
                                  <div className="text-[10px] text-slate-500">R:R · Süre</div>
                                  <div className="font-semibold text-slate-900 dark:text-white">
                                    {c.netRR ? `${c.netRR}x` : '—'} · {c.scalpHoldTr || '10–35 dk'}
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                                {c.topFormation && (
                                  <div>
                                    <span className="font-semibold text-slate-800 dark:text-slate-200">Formasyon:</span>{' '}
                                    {renderColoredDirectionText(c.topFormation)}
                                  </div>
                                )}
                                {c.indicatorSummaryTr && (
                                  <div>
                                    <span className="font-semibold text-slate-800 dark:text-slate-200">İndikatör:</span>{' '}
                                    {renderColoredDirectionText(c.indicatorSummaryTr)}
                                  </div>
                                )}
                                {c.cautionNote && (
                                  <div className="text-amber-500">Not: {renderColoredDirectionText(c.cautionNote)}</div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                                <span className="tabular-nums text-slate-500">
                                  Anlık: {formatMoney(c.price)}
                                  {c.plan.tp2 ? ` · TP2: ${formatMoney(c.plan.tp2)}` : ''}
                                </span>
                                <div className="flex items-center gap-2">
                                  {onTrackTrade && (
                                    <button
                                      type="button"
                                      onClick={() => handleTrackCandidate(c)}
                                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold cursor-pointer ${
                                        isTracked
                                          ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/35'
                                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                                      }`}
                                    >
                                      <BellRing className="h-3 w-3" />
                                      {isTracked ? 'Takipte' : 'Girdim · Takip Et'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onOpenCoinChart(c.symbol)}
                                    className="font-semibold text-sky-500 hover:underline cursor-pointer"
                                  >
                                    Grafik →
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Single-Coin Structured Plan Card (when not a multi-token scan) */}
                {!r.scan && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-slate-900 dark:text-white">
                          İşlem Planı ({r.snapshot.symbol.replace('USDT', '')})
                        </span>
                        <span
                          className={`font-bold ${
                            r.snapshot.plan.direction === 'LONG'
                              ? 'text-emerald-500'
                              : r.snapshot.plan.direction === 'SHORT'
                              ? 'text-rose-500'
                              : 'text-slate-400'
                          }`}
                        >
                          {r.snapshot.plan.direction === 'LONG'
                            ? 'AL · LONG'
                            : r.snapshot.plan.direction === 'SHORT'
                            ? 'SAT · SHORT'
                            : 'BEKLE'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 tabular-nums">
                        <div>
                          <div className="text-[10px] text-slate-500">Giriş</div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {r.snapshot.plan.entryLow ? formatMoney(r.snapshot.plan.entryLow) : formatMoney(r.snapshot.price)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">Satış (TP1)</div>
                          <div className="font-semibold text-emerald-500">
                            {r.snapshot.plan.tp1 ? formatMoney(r.snapshot.plan.tp1) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">Zarar Kes (Stop)</div>
                          <div className="font-semibold text-rose-500">
                            {r.snapshot.plan.stop ? formatMoney(r.snapshot.plan.stop) : '—'}
                            {snapStopRisk !== null ? ` (-%${snapStopRisk})` : ''}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">Güven / Risk</div>
                          <div className="font-semibold">
                            <span className="text-emerald-500">%{snapConf}</span> /{' '}
                            <span className="text-rose-500">%{snapRisk}</span>
                          </div>
                        </div>
                      </div>
                      {r.snapshot.vetoes.length > 0 && (
                        <div className="text-[11px] text-amber-500">
                          Uyarı: {renderColoredDirectionText(r.snapshot.vetoes[0])}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        {onTrackTrade && (
                          <button
                            type="button"
                            onClick={() => handleTrackSnapshot(r.snapshot)}
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-semibold cursor-pointer ${
                              snapAlreadyTracked
                                ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/35'
                                : 'bg-emerald-600 text-white hover:bg-emerald-500'
                            }`}
                          >
                            <BellRing className="h-3.5 w-3.5" />
                            {snapAlreadyTracked ? 'Arka Planda Takipte' : 'Girdim · TP1/Stop Takip Et'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenCoinChart(r.snapshot.symbol)}
                          className="font-semibold text-sky-500 hover:underline cursor-pointer"
                        >
                          Grafiği Aç →
                        </button>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                      <div className="font-bold text-sm text-slate-900 dark:text-white">Şartlar &amp; Risk Kuralı</div>
                      <div>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">Tetik: </span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {renderColoredDirectionText(r.narrative.conditionalTriggerTr)}
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">İptal: </span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {renderColoredDirectionText(r.narrative.invalidationTr)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        TP2: {r.snapshot.plan.tp2 ? formatMoney(r.snapshot.plan.tp2) : '—'} · Net R:R:{' '}
                        {r.snapshot.plan.netRR ? `${r.snapshot.plan.netRR}x` : '—'}
                      </div>
                    </div>
                  </div>
                )}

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
                          Puan: <strong>{cmp.unifiedScore}/100</strong> · {cmp.vetoes.length > 0 ? 'Beklemek Güvenli' : 'İzlemeye Uygun'}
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
                            <span className="text-sky-500 shrink-0">{renderColoredDirectionText(ag.verdict)}</span>
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                            {renderColoredDirectionText(ag.detail)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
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
                    {mt === 'SPOT' ? 'Spot Piyasa' : 'Vadeli (Long & Short)'}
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
                  İncelenen Token: <strong>{scanResult.evaluatedCount}</strong> · Onaylı Aday: <strong>{scanResult.passedCount}</strong> · Koşullu İzleme:{' '}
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
                  <div className="text-xs font-bold text-emerald-500">Güven Sırasına Göre Öne Çıkan Adaylar</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {scanResult.candidates.map((c, idx) => {
                      const isLong = c.direction === 'LONG';
                      const riskPct = c.riskPct ?? Math.max(4, Math.min(95, 100 - c.confidence));
                      const stopRiskPct = c.stopRiskPct ?? calcStopRiskPct(c.plan.entryLow || c.price, c.plan.stop);
                      const isTracked = trackedTrades.some(
                        (t) => t.symbol === c.symbol && t.side === (isLong ? 'LONG' : 'SHORT') && t.status === 'OPEN'
                      );
                      return (
                        <div key={c.candidateId} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3.5 space-y-2 text-xs">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-bold text-sm text-slate-900 dark:text-white">
                              #{idx + 1} {c.symbol.replace('USDT', '')} ·{' '}
                              <span className={isLong ? 'text-emerald-500' : 'text-rose-500'}>
                                {isLong ? 'AL · LONG' : 'SAT · SHORT'}
                              </span>
                            </span>
                            <span className="font-mono font-bold tabular-nums">
                              <span className="text-emerald-500">Güven %{c.confidence}</span> ·{' '}
                              <span className="text-rose-500">Risk %{riskPct}</span>
                            </span>
                          </div>
                          {renderTfStrip(c.tfSignals)}
                          <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2 tabular-nums">
                            <div>
                              <div className="text-[10px] text-slate-500">Giriş</div>
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {formatMoney(c.plan.entryLow || c.price)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-500">Satış (TP1)</div>
                              <div className="font-semibold text-emerald-500">{formatMoney(c.plan.tp1)}</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-500">Zarar Kes</div>
                              <div className="font-semibold text-rose-500">
                                {formatMoney(c.plan.stop)}
                                {stopRiskPct !== null ? ` (-%${stopRiskPct})` : ''}
                              </div>
                            </div>
                          </div>
                          {c.topFormation && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-300">
                              Formasyon: <strong>{renderColoredDirectionText(c.topFormation)}</strong>
                            </div>
                          )}
                          <div className="flex items-center gap-2 pt-0.5">
                            {onTrackTrade && (
                              <button
                                type="button"
                                onClick={() => handleTrackCandidate(c)}
                                className={`flex-1 inline-flex items-center justify-center gap-1 rounded-lg py-1.5 font-semibold cursor-pointer ${
                                  isTracked
                                    ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/35'
                                    : 'bg-emerald-600 text-white hover:bg-emerald-500'
                                }`}
                              >
                                <BellRing className="h-3.5 w-3.5" />
                                {isTracked ? 'Takipte' : 'Girdim · Takip Et'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenCoinChart(c.symbol)}
                              className="px-3 rounded-lg border border-slate-200 dark:border-slate-700 py-1.5 font-semibold text-slate-700 dark:text-slate-200 hover:border-sky-500 cursor-pointer"
                            >
                              Grafik
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {scanResult.watchCandidates.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-sky-600 dark:text-sky-400">Koşullu Yakın İzleme (Güven Sıralı)</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {scanResult.watchCandidates.map((c, idx) => (
                      <div key={c.candidateId} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1525] p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 dark:text-white">
                            #{idx + 1} {c.symbol.replace('USDT', '')}{' '}
                            {c.direction !== 'NO_TRADE' && (
                              <span className={c.direction === 'LONG' ? 'text-emerald-500' : 'text-rose-500'}>
                                ({c.direction})
                              </span>
                            )}
                          </span>
                          <span className="font-semibold text-sky-600 dark:text-sky-400 tabular-nums">Güven %{c.confidence}</span>
                        </div>
                        <div className="tabular-nums text-slate-500 dark:text-slate-400">
                          {formatMoney(c.price)}
                          {c.plan.tp1 ? ` · TP1: ${formatMoney(c.plan.tp1)}` : ''}
                          {c.netRR ? ` · ${c.netRR}x` : ''}
                        </div>
                        {c.cautionNote && (
                          <div className="text-[11px] text-amber-600 dark:text-amber-400 leading-snug">
                            {c.cautionNote}
                          </div>
                        )}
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
