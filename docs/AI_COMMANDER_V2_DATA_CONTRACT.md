# NEXUS AI Commander V2 — Veri Sözleşmesi

## 1. Veri Kaynakları ve Market Ayrımı
- **SPOT**: `binance_spot` (`data-api.binance.vision/api/v3/klines` + `api.binance.com/api/v3/ticker/24hr`)
- **PERP_RESEARCH**: `binance_futures` (`fapi.binance.com/fapi/v1/klines` + `fapi.binance.com/fapi/v1/ticker/24hr`)
- **Türev Telemetrisi (yalnızca gerçek veri; yoksa `null`)**:
  - Funding Rate & 30-örneklem Z-Skoru: `fapi.binance.com/fapi/v1/fundingRate?limit=30` (<5 örneklemde `fundingZScore = null`)
  - Açık Faiz (OI) ve 1h Değişim: `fapi.binance.com/fapi/v1/openInterest` + `futures/data/openInterestHist`
  - Long/Short Oranı: `futures/data/globalLongShortAccountRatio`
  - Taker Buy/Sell Oranı: `futures/data/takerlongshortRatio`
  - Basis %: `fapi.binance.com/fapi/v1/premiumIndex`

## 2. Paylaşılan Makro Bağlam (`getSharedMacroContext`, 5 dk TTL)
- **Fear & Greed**: `alternative.me/fng`
- **Gerçek BTC.D / ETH.D / USDT.D (%)**: CoinGecko `/api/v3/global` (`BTC_DOM_PCT`, `ETH_DOM_PCT`, `USDT_DOM_PCT`, `TOTAL_MCAP_USD`)
- **BTCDOM Vadeli Endeksi (puan)**: `fapi.binance.com/fapi/v1/ticker/price?symbol=BTCDOMUSDT` (BTC.D yüzdesinden ayrı gösterilir)
- **ETH/BTC & Çoklu Ufuk BTC (1D / 1W / 1M)**: `binance_spot` (`1M` verisi yalnızca tamamlanmış UTC takvim aylarından üretilir)

## 3. Kapalı Mum ve Kalibrasyon İlkeleri
- `closedRvol` yalnızca kapanmış son mum ile önceki 20 kapanmış mum medyanını karşılaştırır.
- Açık mum hacmi ayrı olarak `openCandleRvolPreview` alanında etiketlenir.
- `calibrationStatus = 'UNCALIBRATED'` iken `expectedValueR = null`, `probabilityInterval = null` ve `classification` en fazla `'WATCH'` olur.
- `grossRR` ve `netRR` ayrı hesaplanır; işlem maliyeti yalnızca bir kez düşülür.
