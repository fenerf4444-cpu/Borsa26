import { Timeframe } from '../../src/types/nexus';

export type V2Intent =
  | 'SCALP'
  | 'DAY'
  | 'SWING'
  | 'POSITION'
  | 'REVERSAL'
  | 'BREAKOUT'
  | 'MARKET_REGIME'
  | 'COMPARE'
  | 'SYMBOL_REVIEW'
  | 'POSITION_REVIEW'
  | 'EXPLAIN'
  | 'CALIBRATION';

export interface ResolvedQuery {
  intent: V2Intent;
  decisionTimeframe: Timeframe;
  triggerTimeframe: Timeframe;
  htfTimeframes: Timeframe[];
  timeframeReason: string;
  symbols: string[];
  primarySymbol: string | null;
  marketType: 'SPOT' | 'PERP_RESEARCH';
  scanRequested: boolean;
  bidirectionalRequested: boolean;
  positionHint: {
    symbol: string | null;
    entryPrice: number | null;
    quantity: number | null;
    side: 'LONG' | 'SHORT';
  };
}

const KNOWN_TICKERS = new Set([
  'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'AVAX', 'DOGE', 'LINK', 'SUI',
  'TON', 'ARB', 'OP', 'DOT', 'MATIC', 'POL', 'NEAR', 'APT', 'ATOM', 'LTC',
  'UNI', 'AAVE', 'FIL', 'INJ', 'TIA', 'SEI', 'WIF', 'PEPE', 'SHIB', 'TRX',
  'ETC', 'BCH', 'XLM', 'HBAR', 'VET', 'ALGO', 'FTM', 'SAND', 'MANA', 'AXS',
  'GALA', 'FET', 'RENDER', 'RNDR', 'TAO', 'JUP', 'PYTH', 'WLD', 'ENA', 'ONDO',
  'ZEC', 'XAU', 'NVDA', 'SNDK', 'SOXL', 'SOXS', 'MKR', 'CRV', 'LDO', 'RUNE',
  'ICP', 'STX', 'IMX', 'GRT', 'THETA', 'XTZ', 'EOS', 'FLOW', 'KAVA', 'CHZ',
  'HYPE', 'BONK', 'PENGU', 'TRUMP', 'BERA', 'VIRTUAL', 'MOVE', 'PNUT', 'CAKE',
  'KAS', 'EIGEN', 'STRK', 'ZK', 'ARKM', 'ORDI', 'SATS', 'FLOKI', 'BOME',
  'NOT', 'DOGS', 'POPCAT', 'NEIRO', 'TURBO', 'APE', 'PIXEL', 'WOO', 'GMX',
]);

const NON_TICKER_WORDS = new Set([
  'AI', 'AL', 'SAT', 'VE', 'NE', 'BU', 'MI', 'DA', 'DE', 'EN', 'YA', 'KI',
  'SL', 'TP', 'RR', 'EV', 'OI', 'TF', 'HTF', 'LTF', 'BTC.D', 'USDT.D', 'DXY',
  'RSI', 'ADX', 'CVD', 'EMA', 'ATR', 'MACD', 'BOS', 'FVG', 'OB', 'NQ', 'QE',
  'SPOT', 'PERP', 'LONG', 'SHORT', 'USD', 'USDT', 'USDC', 'TRY', 'EUR',
]);

export function normalizeTr(input: string): string {
  return input
    .toLocaleLowerCase('tr-TR')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractExplicitTimeframe(norm: string): Timeframe | null {
  const tfRegex = /\b(1m|5m|15m|30m|1h|4h|1d|1w|1dk|5dk|15dk|30dk|1s|4s|1g|1hft)\b/i;
  const m = norm.match(tfRegex);
  if (!m) return null;
  const raw = m[1].toLowerCase();
  if (raw === '1dk' || raw === '1m') return '1m';
  if (raw === '5dk' || raw === '5m') return '5m';
  if (raw === '15dk' || raw === '15m') return '15m';
  if (raw === '30dk' || raw === '30m') return '30m';
  if (raw === '1s' || raw === '1h') return '1h';
  if (raw === '4s' || raw === '4h') return '4h';
  if (raw === '1g' || raw === '1d') return '1d';
  if (raw === '1hft' || raw === '1w') return '1w';
  return null;
}

export function extractSymbolsFromMessage(message: string): string[] {
  const upper = message.toUpperCase();
  const found: string[] = [];
  const seen = new Set<string>();

  // Match explicit *USDT pairs first
  const usdtMatches = upper.match(/\b([A-Z0-9]{2,12})USDT\b/g) || [];
  for (const sym of usdtMatches) {
    if (!seen.has(sym)) {
      seen.add(sym);
      found.push(sym);
    }
  }

  // Match standalone known tickers
  const words = upper.split(/[^A-Z0-9.]+/).filter(Boolean);
  for (const w of words) {
    if (NON_TICKER_WORDS.has(w)) continue;
    if (KNOWN_TICKERS.has(w)) {
      const sym = `${w}USDT`;
      if (!seen.has(sym)) {
        seen.add(sym);
        found.push(sym);
      }
    }
  }

  return found;
}

export function resolveCommanderQuery(params: {
  message: string;
  activeSymbol?: string;
  activeTimeframe?: Timeframe;
  explicitSymbol?: string;
  explicitTimeframe?: Timeframe;
  explicitMarketType?: 'SPOT' | 'PERP_RESEARCH';
  positionId?: string;
  positionSymbol?: string;
  positionTimeframe?: Timeframe;
  positionMarketType?: 'SPOT' | 'PERP_RESEARCH';
}): ResolvedQuery {
  const norm = normalizeTr(params.message);
  const msgSymbols = extractSymbolsFromMessage(params.message);
  const explicitTf = params.explicitTimeframe || extractExplicitTimeframe(norm);

  const bidirectionalRequested =
    /\b(long\s*(?:ve|yada|ya\s*da|veya|\/|-)?\s*short|short\s*(?:ve|yada|ya\s*da|veya|\/|-)?\s*long|farketmez|fark\s*etmez|cift\s*yon|iki\s*yon|vadeli|futures|perp|kaldirac|short|long)\b/.test(
      norm
    );

  const marketType: 'SPOT' | 'PERP_RESEARCH' =
    params.explicitMarketType || (bidirectionalRequested ? 'PERP_RESEARCH' : 'SPOT');

  // Extract position hints like "SOL aldim 150"
  const entryMatch = params.message.match(/(?:aldım|aldim|giris|giriş|maliyet|@)\s*[:=]?\s*\$?(\d+(?:[.,]\d+)?)/i);
  const qtyMatch = params.message.match(/(\d+(?:[.,]\d+)?)\s*(?:adet|tane|lot|coin)\b/i);
  const entryPrice = entryMatch ? Number(entryMatch[1].replace(',', '.')) : null;
  const quantity = qtyMatch ? Number(qtyMatch[1].replace(',', '.')) : null;

  const asksScalp =
    /\b(scalp|skalp|vur\s*-?\s*kac|vurkac|girip\s*cik\w*|g[i]?rip\s*kar\s*al\w*|kar\s*al\w*\s*cik\w*|hizli\s*(?:bir\s*)?(?:sekilde|sekilide)?\s*(?:al\s*sat|islem|firsat|gir\w*)|kisa\s*vade(?:li)?|dakikalik)\b/.test(
      norm
    );

  const asksAllMarketScan =
    /\b(tum\s*(?:token|coin|piyasa)\w*|butun\s*(?:token|coin)\w*|hepsini\s*tara|piyasayi\s*tara|tokenleri\w*|coinleri\w*|altcoinleri\w*|listele|sirala|guven\s*sira\w*|en\s*uygun|en\s*ugun|en\s*iyi\s*(?:token|coin|islem|firsat)|en\s*guclu\s*(?:coin|token)|hangi\s*coin|hangi\s*token|ne\s*alayim|ne\s*alinir|takip\s*etmeliyim|tarama|tara|onerin\s*ne)\b/.test(
      norm
    );

  const asksPositionReview =
    Boolean(params.positionId) ||
    /\b(aldim|tutmali|pozisyonum|stop.*degistir|kar.*koru|kapatayim|satayim mi|zarar.*kes|maliyetim|elimde var)\b/.test(
      norm
    );

  let intent: V2Intent = 'SYMBOL_REVIEW';

  if (asksPositionReview && !asksAllMarketScan && !asksScalp) {
    intent = 'POSITION_REVIEW';
  } else if (/\b(karsilastir|hangisi daha|mi yoksa|vs)\b/.test(norm) && msgSymbols.length >= 2) {
    intent = 'COMPARE';
  } else if (/\b(kalibrasyon|basari orani|son 30 gun|walk-forward|gecmis performans)\b/.test(norm) && !asksAllMarketScan) {
    intent = 'CALIBRATION';
  } else if (asksScalp || (asksAllMarketScan && (bidirectionalRequested || explicitTf === '1m' || explicitTf === '5m'))) {
    intent = 'SCALP';
  } else if (/\b(dip donusu|dip|tepe|reversal|donus|ucuz kalmis)\b/.test(norm) && (msgSymbols.length === 0 || asksAllMarketScan)) {
    intent = 'REVERSAL';
  } else if (/\b(kirilim|breakout|sikisma|patlama)\b/.test(norm) && (msgSymbols.length === 0 || asksAllMarketScan)) {
    intent = 'BREAKOUT';
  } else if (/\b(swing|haftalik|birkac gun|orta vade)\b/.test(norm) && (msgSymbols.length === 0 || asksAllMarketScan)) {
    intent = 'SWING';
  } else if (asksAllMarketScan && msgSymbols.length === 0) {
    intent = 'DAY';
  } else if (asksAllMarketScan) {
    // e.g. user mentioned macro/BTC context while explicitly asking to scan & list all tokens
    intent = 'DAY';
  } else if (/\b(neden|acikla|hangi indikator|karsi cikiyor|sebep)\b/.test(norm)) {
    intent = 'EXPLAIN';
  } else if (
    /\b(altcoin sezonu|piyasa.*nasil|genel piyasa|bu hafta|bu ay|bugun piyasa|likidite tuzagi|sert dusus|makro|dominans|yon neresi)\b/.test(
      norm
    )
  ) {
    intent = 'MARKET_REGIME';
  } else if (/\b(uzun vade|hodl|aylik|yatirim)\b/.test(norm)) {
    intent = 'POSITION';
  } else if (msgSymbols.length >= 2) {
    intent = 'COMPARE';
  }

  const scanRequested =
    intent === 'SCALP' ||
    intent === 'DAY' ||
    intent === 'REVERSAL' ||
    intent === 'BREAKOUT' ||
    intent === 'SWING' ||
    asksAllMarketScan;

  // Timeframe selection: explicit > intent default > activeTimeframe (never let chart 1h override SCALP 5m!)
  let decisionTimeframe: Timeframe = '1h';
  let triggerTimeframe: Timeframe = '15m';
  let htfTimeframes: Timeframe[] = ['4h', '1d'];
  let timeframeReason = 'Seçili coin için standart 1 saatlik görünüm incelendi.';

  if (intent === 'SCALP') {
    decisionTimeframe = explicitTf || '5m';
    triggerTimeframe = '1m';
    htfTimeframes = ['15m', '1h', '4h'];
    timeframeReason = explicitTf
      ? `İstediğin ${explicitTf} kısa vade görünümü makro, formasyon ve indikatörlerle birlikte incelendi.`
      : 'Hızlı al-sat (scalp / vur-kaç) taraması için 5 dakikalık tetik ile 15 dk / 1 sa / 4 sa yön, grafik formasyonları ve makro veri birlikte kontrol edildi.';
  } else if (intent === 'DAY' || intent === 'BREAKOUT') {
    decisionTimeframe = explicitTf || '15m';
    triggerTimeframe = '5m';
    htfTimeframes = ['1h', '4h', '1d'];
    timeframeReason = `Gün içi hareketler için ${decisionTimeframe} görünümü, genel yön için 1 saat, 4 saat ve günlük grafikler birlikte kontrol edildi.`;
  } else if (intent === 'SWING') {
    decisionTimeframe = explicitTf || '4h';
    triggerTimeframe = '1h';
    htfTimeframes = ['1d', '1w'];
    timeframeReason = `Birkaç günlük görünüm için ${decisionTimeframe} grafiği ile günlük ve haftalık yön birlikte değerlendirildi.`;
  } else if (intent === 'POSITION') {
    decisionTimeframe = explicitTf || '1d';
    triggerTimeframe = '4h';
    htfTimeframes = ['1w'];
    timeframeReason = `Uzun vadeli değerlendirme için ${decisionTimeframe} ve haftalık görünüm esas alındı.`;
  } else if (intent === 'MARKET_REGIME') {
    decisionTimeframe = explicitTf || '1d';
    triggerTimeframe = '4h';
    htfTimeframes = ['1w'];
    timeframeReason = 'Genel piyasa yönü için 4 saatlik, günlük, haftalık ve aylık tablo birlikte incelendi.';
  } else if (intent === 'POSITION_REVIEW') {
    decisionTimeframe = explicitTf || params.positionTimeframe || '1h';
    triggerTimeframe = '15m';
    htfTimeframes = ['4h', '1d'];
    timeframeReason = `Açık işlemini korumak için ${decisionTimeframe} grafiği ve 4 saatlik / günlük ana yön kontrol edildi.`;
  } else {
    decisionTimeframe = explicitTf || params.activeTimeframe || '1h';
    triggerTimeframe = decisionTimeframe === '1h' ? '15m' : '5m';
    htfTimeframes = ['4h', '1d'];
    timeframeReason = explicitTf
      ? `İstediğin ${explicitTf} zaman dilimi incelendi.`
      : `Ekrandaki ${decisionTimeframe} zaman dilimi ile 4 saatlik / günlük büyük tablo birlikte kontrol edildi.`;
  }

  // Symbol resolution: for multi-token scan queries keep symbols empty unless user explicitly forced one
  const refersToActiveCoin = /\b(bu coin|bu parite|aktif coin|ekrandaki)\b/.test(norm);
  let symbols: string[] = [];
  if (intent === 'POSITION_REVIEW' && params.positionSymbol) {
    symbols = [params.positionSymbol];
  } else if (params.explicitSymbol) {
    symbols = [params.explicitSymbol.toUpperCase().replace(/[^A-Z0-9]/g, '')];
  } else if (scanRequested && asksAllMarketScan) {
    symbols = [];
  } else if (msgSymbols.length > 0) {
    symbols = msgSymbols;
  } else if (
    (intent === 'SYMBOL_REVIEW' || intent === 'EXPLAIN' || intent === 'POSITION_REVIEW') &&
    (refersToActiveCoin || params.activeSymbol)
  ) {
    symbols = [params.activeSymbol || 'BTCUSDT'];
  }

  return {
    intent,
    decisionTimeframe,
    triggerTimeframe,
    htfTimeframes,
    timeframeReason,
    symbols,
    primarySymbol: symbols[0] || null,
    marketType,
    scanRequested,
    bidirectionalRequested,
    positionHint: {
      symbol: params.positionSymbol || msgSymbols[0] || null,
      entryPrice: Number.isFinite(entryPrice) ? entryPrice : null,
      quantity: Number.isFinite(quantity) ? quantity : null,
      side: /\bshort\b/.test(norm) && !/\blong\b/.test(norm) ? 'SHORT' : 'LONG',
    },
  };
}
