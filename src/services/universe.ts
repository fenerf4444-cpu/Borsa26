// Statik 200 Vadeli Sembol Yedeği (Binance USDT-M Perpetual)
export const FALLBACK_TOP_200_SYMBOLS: string[] = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT', 'ADAUSDT', 'SUIUSDT', 'PEPEUSDT', 'AVAXUSDT',
  'LINKUSDT', 'TRXUSDT', 'WIFUSDT', 'SHIBUSDT', 'LTCUSDT', 'DOTUSDT', 'NEARUSDT', 'TONUSDT', 'APTUSDT', 'BCHUSDT',
  'UNIUSDT', 'FETUSDT', 'AAVEUSDT', 'OPUSDT', 'ARBUSDT', 'INJUSDT', 'TIAUSDT', 'FILUSDT', 'ETCUSDT', 'RENDERUSDT',
  'WLDUSDT', 'BONKUSDT', 'FLOKIUSDT', 'ATOMUSDT', 'ORDIUSDT', 'STXUSDT', 'IMXUSDT', 'SEIUSDT', 'HBARUSDT', 'TAOUSDT',
  'ENAUSDT', 'ONDOUSDT', 'JUPUSDT', 'PENGUUSDT', 'TRUMPUSDT', 'VIRTUALUSDT', 'AIXBTUSDT', 'FARTCOINUSDT', 'PNUTUSDT', 'ACTUSDT',
  'POPCATUSDT', 'MEWUSDT', 'NEIROUSDT', 'TURBOUSDT', 'BOMEUSDT', 'NOTUSDT', 'DOGSUSDT', 'HMSTRUSDT', 'CATIUSDT', 'EIGENUSDT',
  'ETHFIUSDT', 'ZROUSDT', 'STRKUSDT', 'ZKUSDT', 'IOUSDT', 'LISTAUSDT', 'BBUSDT', 'REZUSDT', 'OMNIUSDT', 'SAGAUSDT',
  'TNSRUSDT', 'WUSDT', 'ENAUSDT', 'AEVOUSDT', 'PORTALUSDT', 'PIXELUSDT', 'DYMUSDT', 'ALTUSDT', 'MANTAUSDT', 'XAIUSDT',
  'ACEUSDT', 'JTOUSDT', 'PYTHUSDT', 'MEMEUSDT', 'BIGTIMEUSDT', 'GASUSDT', 'LOOMUSDT', 'BONDUSDT', 'RIFUSDT', 'POLYXUSDT',
  'PENDLEUSDT', 'ARKMUSDT', 'WLDUSDT', 'MAVUSDT', 'CFXUSDT', 'AGIXUSDT', 'RNDRUSDT', 'MINAUSDT', 'FLOWUSDT', 'SANDUSDT',
  'MANAUSDT', 'AXSUSDT', 'GALAUSDT', 'APEUSDT', 'GMTUSDT', 'CHZUSDT', 'ENJUSDT', 'CRVUSDT', 'LDOUSDT', 'MKRUSDT',
  'SNXUSDT', 'COMPUSDT', 'RUNEUSDT', 'DYDXUSDT', 'GMXUSDT', '1INCHUSDT', 'SUSHIUSDT', 'YFIUSDT', 'BALUSDT', 'KNCUSDT',
  'GRTUSDT', 'OCEANUSDT', 'LPTUSDT', 'ANKRUSDT', 'STORJUSDT', 'ROSEUSDT', 'KAVAUSDT', 'CELOUSDT', 'ONEUSDT', 'ZILUSDT',
  'QTUMUSDT', 'ICXUSDT', 'ONTUSDT', 'IOTAUSDT', 'VETUSDT', 'THETAUSDT', 'TFUELUSDT', 'EGLDUSDT', 'ALGOUSDT', 'XTZUSDT',
  'EOSUSDT', 'XLMUSDT', 'XMRUSDT', 'ZECUSDT', 'DASHUSDT', 'KLAYUSDT', 'ICPUSDT', 'KASUSDT', 'BANANAUSDT', 'RAREUSDT',
  'SYNUSDT', 'SYSUSDT', 'VOXELUSDT', 'ALPACAUSDT', 'SUNUSDT', 'VIDTUSDT', 'QUICKUSDT', 'FLUXUSDT', 'BNXUSDT', 'HIGHUSDT',
  'PEOPLEUSDT', 'SPELLUSDT', 'JASMYUSDT', 'ACHUSDT', 'SSVUSDT', 'CKBUSDT', 'TRUUSDT', 'LQTYUSDT', 'IDUSDT', 'ARPAUSDT',
  'CELRUSDT', 'CTSIUSDT', 'DUSKUSDT', 'MASKUSDT', 'LRCUSDT', 'SKLUSDT', 'MTLUSDT', 'BANDUSDT', 'RLCUSDT', 'NMRUSDT',
  'OGNUSDT', 'NKNUSDT', 'HOTUSDT', 'DENTUSDT', 'WINUSDT', 'BTTCUSDT', 'COTIUSDT', 'CHRUSDT', 'SFPUSDT', 'BAKEUSDT',
  'CAKEUSDT', 'TWTUSDT', 'BELUSDT', 'DEGOUSDT', 'ALPHAUSDT', 'ATAUSDT', 'LITUSDT', 'REEFUSDT', 'ALICEUSDT', 'TLMUSDT'
].filter((v, i, a) => a.indexOf(v) === i);

const STABLE_OR_INVALID_PREFIXES = [
  'USDC', 'BUSD', 'TUSD', 'USDP', 'FDUSD', 'DAI', 'USTC', 'EUR', 'GBP', 'AUD', 'BTCDOM', 'DEFI',
];

export function isValidTradingSymbol(symbol: string): boolean {
  if (!symbol.endsWith('USDT')) return false;
  const base = symbol.slice(0, -4);
  if (!base) return false;
  if (base.endsWith('UP') || base.endsWith('DOWN') || base.endsWith('BULL') || base.endsWith('BEAR')) {
    return false;
  }
  if (STABLE_OR_INVALID_PREFIXES.includes(base)) return false;
  return true;
}

export function extractBaseAsset(symbol: string): string {
  const clean = symbol.replace(/USDT$|BUSD$|USDC$/i, '');
  return clean.replace(/^1000+/, '');
}

const BRAND_COLORS = [
  '#0284c7', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0d9488', '#2563eb', '#db2777',
];

export function getSymbolBadgeColor(symbol: string): string {
  let hash = 0;
  for (let i = 0; i < symbol.length; i++) {
    hash = symbol.charCodeAt(i) + ((hash << 5) - hash);
  }
  return BRAND_COLORS[Math.abs(hash) % BRAND_COLORS.length];
}

export function getCoinLogoUrls(symbol: string): string[] {
  const base = extractBaseAsset(symbol).toLowerCase();
  return [
    `https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/128/color/${base}.png`,
    `https://assets.coincap.io/assets/icons/${base}@2x.png`,
    `https://cdn.jsdelivr.net/gh/atomiclabs/cryptocurrency-icons@1a63530be6e374711a8554f31b17e4cb92c25fa5/128/color/${base}.png`,
  ];
}
