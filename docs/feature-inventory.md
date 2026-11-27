# NEXUS QE 4.0 — Özellik Envanteri

## 1. Ana Grafik Katmanları (Overlays)
- **NQ-KernelFusion PRO (`nqKernelFusion`)**: Nedensel Rational Quadratic Nadaraya-Watson (hızlı/yavaş) + KAMA + `TempoClock` + bir adım öngörü (`pred_t`) + asimetrik geçmiş artık (`Q90`/`Q97`) bantları ve dönüş (`KF DİP` / `KF TEPE`) işaretleri.
- **NQ-UT Fusion X (`nqUtFusionX`)**: Çift adaptif UT Bot (ATR 10 / 21) + monoton Chandelier Exit + deadband histerezis + teyitli `UTX AL` / `UTX SAT` işaretleri.
- **NQ-VectorTrend (`nqVectorTrend`)**: EMA (9/21/50/200) + HMA + KAMA + Supertrend + DI + nedensel AVWAP birleşik vektör trend skoru `T ∈ [-1,+1]`, çekilme koridoru ve faz etiketi (`BAŞLANGIÇ` / `OLGUN` / `ZAYIFLAMA` / `YATAY`).
- **NQ-Structure & Liquidity Atlas (`nqStructureAtlas`)**: Kapanmış onaylı pivotlar (`confirmedAt = pivotAt + R`), likidite süpürmeleri (`SWEEP+`/`SWEEP-`), BOS/CHoCH olayları, nedensel AVWAP ve 120 mumluk deterministik Hacim Profili (`NQ POC` / `VAH` / `VAL`).
- **NQ-Compression Breakout Corridor (`nqCompressionCorridor`)**: BB içi KC + yüzdelik sıkışma, önceki N mumluk Donchian koridoru (mevcut mum hariç) ve RVOL genişleme ayrımı (`KIRILIM↑`/`↓` vs `SAHTE`).
- **Klasik Katmanlar (19 adet korunur)**: `nwEnvelope`, `markers`, `tradePlan`, `ema`, `supertrend`, `utBot`, `hullSuite`, `sslHybrid`, `avwap`, `keltner`, `bollinger`, `ichimoku`, `vwap`, `volumeProfile`, `supportResistance`, `fibonacci`, `trendlines`, `obFvg`, `orderBookWalls`.
- **Hızlı Katman Önayarları**: `Sade`, `Trend`, `Tepe/Dip`, `NQ Pro`, `Uzman`.

## 2. Alt Panel İndikatörleri (Sub-Panels)
- **NQ-Reversal Matrix (`NQ_REVERSAL_MATRIX`)**: Ayrı kalibresiz `topScore` ve `bottomScore` (0–100) + 5 kanıt ailesi; karşı-trend kapısı `≥ 82 + CHoCH`.
- **NQ-FlowPulse (`NQ_FLOW_PULSE`)**: Nedensel taker/quote hacim deltası, rolling CVD, RVOL, efor-sonuç emilimi ve gerçek/yaklaşık akış etiketi.
- **NQ-Momentum Vector (`NQ_MOMENTUM_VECTOR`)**: 5 normalize momentum ailesinin medyan füzyonu (`m ∈ [-1,+1]`), hız (`velocity`), ivme (`accel`) ve dinamik yüzdelik bantlar.
- **NQ-Divergence Graph (`NQ_DIVERGENCE_GRAPH`)**: Yalnızca onaylı pivotlarda Regular & Hidden + CVD uyumsuzlukları (`lagBars` gecikme etiketiyle).
- **NQ-Pressure Radar (`NQ_PRESSURE_RADAR`)**: `ln(OI_t / OI_prev)`, 4-durumlu OI/Fiyat rejimi, funding bps, basis % ve canlı veri tamlık oranı.
- **NQ-Impulse & Compression (`NQ_IMPULSE_COMPRESSION`)**: İmpuls, ivme, volatilite ivmesi (`ln(ATR_fast/ATR_slow)`), 10-bar ATR eğimi ve sıkışma fazı.
- **NQ-Probability Compass (`NQ_PROBABILITY_COMPASS`)**: Yalnızca olgunlaşmış geçmiş mumlar (`j ≤ t - H`) üzerinden nedensel Lorentzian kNN; `< minSamples` durumunda `YETERSİZ ÖRNEKLEM` ile çekimser kalır.
- **Klasik Alt Paneller (17 adet korunur)**: `COMPOSITE_REVERSAL`, `QQE_MOD`, `STC`, `TDI_PRO`, `SMART_FLOW`, `QUANTUM_TREND`, `EARLY_PULSE`, `MARKET_REGIME`, `NEXUS_POWER`, `BUB3`, `RSI`, `STOCHRSI`, `MACD`, `OBV_CVD`, `WAVETREND`, `SQUEEZE`, `VOLUME`.
