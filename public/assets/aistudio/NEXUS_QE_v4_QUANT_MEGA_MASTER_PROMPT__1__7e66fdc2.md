# NEXUS QE 4.0 — QUANT INTELLIGENCE / REVERSAL & MACRO LAB
## MEGA MASTER GELİŞTİRME PROMPTU · 26 Kasım 2026

**Hedef ortam:** Mevcut Google AI Studio NEXUS QE projesi, React/TypeScript, mevcut grafik kütüphanesi, Firebase/Firestore. Bu metin bir geliştirme talimatıdır; ölçülmüş strateji sonucu veya yatırım tavsiyesi değildir. Mevcut projenin kaynak kodu bu araştırmada görülmedi; dosya isimleri ve entegrasyon noktaları önce depoda doğrulanacaktır. V2 master promptunun tüm gereksinimleri bu belgenin sonunda ek olarak korunmuştur. Çelişkilerde bu belgenin daha sıkı, güncel kuralları geçerlidir.

## 0. Görev ve değiştirilemez sözleşme

Sen kıdemli kantitatif araştırmacı, zaman serisi mühendisi, piyasa mikro yapısı uzmanı, istatistikçi, risk yöneticisi ve TypeScript/Firebase mimarısın. NEXUS QE'yi basit indikatör oylaması olmaktan çıkarıp **olay → bağımsız kanıt → rejim → zaman hassasiyeti → kalibre olasılık → maliyet sonrası EV → veto → işlem planı → değişmez sinyal defteri → ölçülmüş sonuç → yeni aday kalibrasyon** sistemine dönüştür.

- Dashboard, Grafik, Tarayıcı, Kalibrasyon, Makro, Analiz, AI Analiz, Ayar; bütün mevcut göstergeler, açık/koyu tema, panel seçimi, favoriler, parite/zaman dilimi, yakınlaştırma, çizimler, Firebase giriş ve ayar senkronizasyonu korunacak. Yeni özellikler eklemeli olacak, eski hesaplamalar karşılaştırma için `legacy` kimliğiyle çalışacak. Hiçbir özelliği sessizce kaldırma.
- Hedef net kazanma oranı %70 veya üstü, fakat **kanıtlanmadıkça gösterme**. Sinyal sayısı, risk-getiri, maliyet, belirsizlik, maksimum düşüş, canlı performans da zorunlu. %70'e ulaşılamıyorsa doğru çıktı DOĞRULANMADI. Gelecekteki %70 hiçbir şekilde garanti edilemez.
- Varsayılan analiz / alarm / paper trading. Otomatik gerçek emir, API işlem anahtarları ve kaldıraç otomasyonu kapsam dışı. Tüm fiyatlar, olasılıklar ve geçmiş sonuçlar gerçek girdilerden hesaplanır. Canlı üretimde demo/mock yok; yapay seriler yalnızca birim testlerinde ve açıkça etiketli.
- Açık mum sadece ön uyarı. Kapanışta kilitlenen karar geçmişte değişmez. Pivotun oluştuğu zaman ile bilinebildiği zaman farklıdır. Geçmiş sinyalleri daha iyi görünsün diye kaydırma/silme yok.
- Geçmişte hesaplanan sinyal `RESEARCH_REPLAY`, o anda gerçekten kaydedilmiş sinyal `LIVE_RECORDED`. İkisini aynı istatistiğe karıştırma. Parametre değişince eski sinyalleri yeniden etiketleme.
- Veri kapsamı, kaynak, yaş, gecikme, model sürümü, doğrulama kapsamı görünür. Eksik değer `null` ve gerekçe; bilinmeyen veri nötr değildir. Üretimde beklenen veri eksikse ilgili profil devre dışı; ancak ayrıca doğrulanmış düşük kapsamlı profil varsa ona geç.
- Her modül için gerçek hesaplama, test, UI ve veri bağlantısı teslim et. Sadece plan, buton veya sahte grafik ekleme. Fazları küçük commit/checkpoint'lerle sırayla uygula; kırıcı değişiklikte dur ve onay al, olağan güvenli geliştirmelerde bir sonraki faza geç. Yapılamayanı açık raporla; API ve servis erişimlerini var sayma.

## 1. Mevcut ekran ve v2 denetimi

Ekranlarda BTCUSDT 15m, REST, GECİKMELİ, BEKLE %31, Supertrend AL %91, UT SAT %75, RANGE ve 4 teyit/7 çelişki, STC 98.8 ve STC %96 etiketleri görülüyor. Bunların aynı anda bulunması tek başına yazılım hatası değildir: farklı ufukları ve görevleri ölçüyor olabilirler. Ancak yüzdeler, gerçekten kalibre edilmediyse olasılık diye sunulmamalı. STC 98.8 aşırı bölgedir; dönüş gerçekleştiğini tek başına kanıtlamaz. Kırmızı trend çizgisi yön kararı değil yapısal kanıttır. Ekrandan geçmiş işlem başarısı çıkarılamaz.

1. `src/App.tsx`, `src/engine/adaptiveV3/adaptiveEngine.ts`, `src/types/nexus.ts`, Firebase kuralları ve ekranlarda görülen dosya adlarını önce doğrula; tüm depoyu tara. `SignalManager`, veri adaptörleri, hesaplayan fonksiyonlar, UI tüketicileri, localStorage/IndexedDB/Firestore yolları, mevcut kalibrasyon ve makro hesaplarının envanterini oluştur. `docs/feature-inventory.md` ve eski/yeni özellik eşleştirme matrisi yaz.
2. Ekteki v2'nin 14 hata maddesini tek tek yeniden üret. Sadece ekrana bakarak kök neden kesinleştirme. Ham veri ve test logu ile ispat et. Özellikle BTC.D yerine BTCDOM fiyatı, kısa geçmiş, tutarsız OOS, %100 küçük örneklem, gecikmeli veri, farklı panel sonuçları.
3. Ekrandaki bütün katmanları koru: NW Zarfı, sinyal işaretleri, SL/TP, EMA 9/21/50/200, Supertrend, UT Bot, HMA, SSL, Auto Swing AVWAP, Keltner/McGinley, Bollinger, Ichimoku, VWAP, hacim profili, destek/direnç/pivot, Fibonacci, trend, mum formasyonları, para hafızası.
4. Alt panellerin tamamı korunacak: Bileşik Tepe/Dip (RSI/MACD/WT/OBV), QQE, STC, TDI Pro, Akıllı Para Akışı (MFI/CMF/CVD), Kuantum Momentum (WT/Squeeze/Fisher), Öncü Erken Uyarı, Rejim Radarı (ADX/DI/CHOP), NEXUS Güç, BUB3, RSI, StochRSI, MACD, CVD, WaveTrend, Squeeze, Hacim/SMA/RVOL. Yeni ailelere bağla ama legacy ile bire bir karşılaştırılabilir kıl.
5. Göstergeleri gizlemek yalnızca görünümü etkiler; motoru değiştirmez. Motorun bileşeni ayrı ayardan kapatılırsa yeni profil kimliği ve yeniden doğrulama zorunlu.

## 2. Referans mimari ve veri zaman sözleşmesi

```text
src/engine/                   # saf deterministik matematik, ağ ve DOM yok
  core/                       # candle, time, math, feature graph, registry
  indicators/                 # legacy + v4
  structure/                  # confirmed pivots, levels, AVWAP
  orderflow/                  # delta, absorption, basis, OFI
  regime/                     # trend/range/shock, time sensitivity
  macro/                      # as-of veriler, BTC/ALT ayrımı
  experts/                    # reversal/trend/breakout/squeeze
  signals/                    # state machine, risk, conflict, evidence
  backtest/                   # execution, labeling, portfolio
  calibration/                # nested WF, bootstrap, model registry
src/workers/                  # hesaplama, optimizasyon, iptal/ilerleme
src/services/                 # UI adapters, cache, signal repository
server/                       # API proxy, ingestion, scheduler, authoring
shared/                       # runtime schema and immutable types
```

Mevcut yapıya uyarla; paralel, tutarsız motor yaratma. `evaluateAt(snapshot, profile): Decision` tek giriş noktası; grafik/tarayıcı/backtest/live replay aynı fonksiyonu çağırır. Her `FeatureValue` birim, değer, `observedAt`, `availableAt`, `source`, `quality`, `version`, `coverage` içerir. Karar zamanında yalnızca `availableAt <= decisionAt`; kapanış verisi tamamlanmadan karar alma. Canlı veri gecikmesi ölçülür, geçmişte ideal sıfır gecikme varsayımı ayrıca etiketlenir. UTC milisaniye kanonik, ekranda kullanıcı yerel saati; haftalık ve aylık mumlar takvim temelli UTC. REST ve WS çakışmalarını exchange/symbol/interval/openTime ile tekilleştir. Veri revizyonu yeni dataset sürümü yaratır.

```ts
type FeatureValue = { value: number|null; unit: string; observedAt: number;
  availableAt: number; source: string; quality: 'ok'|'stale'|'missing'|'suspect'; version: string; coverage: number };
type Side = 'LONG'|'SHORT';
type Regime = 'TREND_UP'|'TREND_DOWN'|'RANGE'|'SQUEEZE'|'SHOCK'|'UNKNOWN';
type DecisionState = 'WATCH'|'SETUP'|'TRIGGERED'|'VETOED'|'WAIT';
interface Decision {
  id: string; state: DecisionState; side: Side|null; strategy: string|null;
  asOf: number; score: number|null; pNetWin: number|null; pTpFirst: number|null;
  expectedR: number|null; regime: Regime; macroVersion: string|null;
  evidence: Evidence[]; vetoes: string[]; plan: TradePlan|null;
  dataHash: string; profileHash: string; engineVersion: string;
}
```

`Evidence` ve `TradePlan` tiplerini gerçek ihtiyaçlara göre tanımla; JSON schema/zod ile dış sınırları doğrula. NaN/Infinity JSON'a çıkmaz. `clip`, RMA, EMA, rolling quantile, MAD, ATR, slope, warmup ve zaman birleştirme tek kütüphaneden.

## 3. Veri kaynakları, erişim ve tarihsel kapsam

Araştırma tarihi 26.11.2026. Aşağıdakiler dokümantasyon/referans adresleridir; her uç için kurulumda gerçek HTTP yanıtı, lisans, kota, geçmiş başlangıcı, şema ve bölgesel erişim test edilecek. Bu belge API çağrılarının canlı çalıştığını iddia etmez. Anahtar yoksa ücretli veriye geçme, kullanıcı onayı olmadan abonelik açma. Sunucu proxy yalnızca izinli kaynaklara, süre/ağırlık sınırlarıyla; tarayıcıya gizli anahtar gönderme.

### 3.1 Binance ana veri sağlayıcısı

Resmi doküman: https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api ; güncel ürün dizini: https://developers.binance.com/ . REST base `https://fapi.binance.com`.

| Uç | Kullanım | Geçmiş / kısıt |
|---|---|---|
| `/fapi/v1/exchangeInfo`, `/fapi/v1/time` | evren, filtreler, saat | anlık; evren snapshot sakla |
| `/fapi/v1/klines` | OHLCV, taker buy, trade count | sayfala, limit en fazla 1500 doğrula |
| `/fapi/v1/markPriceKlines`, `/fapi/v1/indexPriceKlines` | mark/index risk ve basis | kapsamı doğrula |
| `/fapi/v1/premiumIndexKlines`, `/fapi/v1/premiumIndex` | premium, güncel funding | farklı frekansları karıştırma |
| `/fapi/v1/fundingRate` | gerçekleşen funding | sayfalı; işleme denk gelen zaman |
| `/fapi/v1/openInterest`, `/futures/data/openInterestHist` | OI adet/notional | REST geçmişi yaklaşık son 1 ay |
| `/futures/data/globalLongShortAccountRatio`, `/futures/data/topLongShortAccountRatio`, `/futures/data/topLongShortPositionRatio` | kalabalık pozisyon | hesap/pozisyon oranı farklı |
| `/futures/data/takerlongshortRatio`, `/futures/data/basis` | agresif akış / basis | dönem ve sözleşme türü doğrula |
| `/fapi/v1/depth`, `/fapi/v1/aggTrades`, `/fapi/v1/ticker/24hr` | defter, footprint, evren | derinlik snapshot geçmiş değildir |

**Tarihsel arşiv:** https://data.binance.vision/ ve https://github.com/binance/binance-public-data . REST ile yalnız 500 mum çekip optimizasyon yapma. Örnek arşiv yolları (her dosyanın gerçekten var olduğunu kontrol et):

```text
https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/15m/BTCUSDT-15m-2025-01.zip
https://data.binance.vision/data/futures/um/monthly/aggTrades/BTCUSDT/BTCUSDT-aggTrades-2025-01.zip
https://data.binance.vision/data/futures/um/daily/metrics/BTCUSDT/BTCUSDT-metrics-2025-01-01.zip
https://data.binance.vision/data/futures/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-2025-01.zip
```

Arşivdeki metrics dosyalarında varsa OI ve long/short geçmişini başlık/birim denetimiyle kullan. Her sembol/tarih için varlığını manifestte kanıtla. REST 30 gün sınırı bütün tarihsel verinin yok olduğu anlamına gelmez. ZIP checksum varsa doğrula, streaming unzip/parse, zaman damgası birimleri ms/us kontrolü. Ayın tamamını belleğe yükleme. Günlük/aylık örtüşmeleri tekilleştir, arşiv → REST tamamla. Gerçek boşluğu interpolasyonla mum yapma; güncel karar öncesi warmup yeniden oluştur.

**2026 WS değişikliği:** Binance'in 6 Mart 2026 duyurusu, eski URL'lerden `/public`, `/market`, `/private` kategorilerine geçişi belirtir (23 Nisan 2026 son tarih olarak duyurulmuş). Resmi güncel stream tablosundan kline, aggTrade, markPrice, forceOrder, depth için doğru kategoriyi çöz; legacy `fstream` adresini körlemesine kullanma. Duyuru: https://www.binance.com/en/support/announcement/detail/ebf9b0aa9eca4ff3804eef6fb09ba32a . Snapshot+diff `U/u/pu` sırası, gap halinde yeniden snapshot, heartbeat, jitter backoff. `forceOrder` yayını örneklenmiş olabilir, tüm likidasyon hacmi diye sunma. Sunucuda kalıcı collector yoksa tarayıcı kapalıyken veri toplandığını iddia etme.

### 3.2 Yedek ve çapraz piyasa

| Sağlayıcı | Doküman / uçlar | Kullanım |
|---|---|---|
| Binance Spot | https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints ; `https://api.binance.com/api/v3/klines` | spot/perp akış farkı, ETHBTC |
| Bybit | https://bybit-exchange.github.io/docs/v5/market/market ; `https://api.bybit.com/v5/market/kline`, `/open-interest`, `/funding/history` (tam yollar `/v5/market/...`) | çapraz teyit; category=linear, contract units kontrol |
| OKX | https://www.okx.com/docs-v5/en/ ; `https://www.okx.com/api/v5/market/history-candles`, `/api/v5/public/open-interest`, `/api/v5/public/funding-rate-history` | yedek ayrı venue, instId eşleştir |
| Deribit | https://docs.deribit.com/ ; `https://www.deribit.com/api/v2/public/get_volatility_index_data` aday uç, güncel resmi şema kontrolü | BTC/ETH DVOL, opsiyon volatilite rejimi; skew geçmişi yoksa snapshot arşivi |
| Coin Metrics Community | https://docs.coinmetrics.io/getting-started ; https://github.com/coinmetrics/data ; `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics` aday uç | on-chain, yalnız katalogda erişilen metrikler |

Binance kesilince Bybit mumlarını Binance geçmişine ekleme. `venue` farklı seri, farklı spread/funding, kendi kalibrasyonu. Çapraz teyit as-of join ile; veri kaynağı değişimi UI'da. Opsiyon OI'dan net dealer gamma yönü çıkarma; taraf bilgisi yoksa proxy etiketi.

### 3.3 Makro kaynak haritası

| Veri | Kaynak / endpoint | Kullanım |
|---|---|---|
| Global cap, BTC.D, ETH.D, USDT.D | https://docs.coingecko.com/ ; `https://api.coingecko.com/api/v3/global` | anlık, dominance yüzdesi; plan/kota kontrolü |
| Global cap geçmişi | `https://pro-api.coingecko.com/api/v3/global/market_cap_chart` ; https://www.coingecko.com/learn/import-crypto-prices-google-sheets | ücretli erişim gerekebilir; ücretsiz günlük snapshot; geçmiş global cap tek başına tarihsel BTC.D değildir |
| Coin geçmişi | `/coins/{id}/market_chart`, `/coins/{id}/market_chart/range` | plan sınırı, market cap ve as-of evren |
| Stablecoin, TVL | https://api-docs.defillama.com/ ; https://github.com/DefiLlama/api-docs/blob/main/llms-free.txt ; `https://stablecoins.llama.fi/stablecoincharts/all` aday ücretsiz uç | arz/market cap ayrımı, depeg, 7/30g akış; mevcut free/pro eşlemesini doğrula |
| Fed, faiz, finansal koşullar | https://fred.stlouisfed.org/docs/api/fred/ ; `https://api.stlouisfed.org/fred/series/observations` | API key, vintage ve yayın zamanına göre |
| ALFRED | https://fred.stlouisfed.org/docs/api/fred/alfred.html | gerçek zamanlı vintage, revizyon sızıntısını önle |
| Fear & Greed | https://alternative.me/crypto/fear-and-greed-index/#api ; `https://api.alternative.me/fng/?limit=0` | gecikmeli duyarlılık, atıf |
| ETF net akışı | https://sosovalue.com/ ; veri planı/API dokümanı erişimi doğrulanmalı | BTC/ETH spot ETF, yayın zamanı; lisanslı adapter veya açıkça manuel CSV |
| DXY, NDX/SPX, altın, petrol, MOVE | lisanslı piyasa verisi sağlayıcısı veya kullanıcının izinli CSV'si; FRED uygun seriler | gerçek DXY ile FRED geniş dolar aynı değil; intraday geçmişi varsayma |
| Takvim | https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm ; https://www.bls.gov/schedule/ ; https://www.bea.gov/news/schedule | FOMC, CPI, PCE, NFP; gerçek açıklama saati ve vintage |

TradingView sembol metodolojisi: https://www.tradingview.com/support/solutions/43000550480-where-do-i-find-crypto-market-capitalization-and-dominance/ ve https://www.tradingview.com/blog/en/new-cryptocap-symbols-52377/ . TradingView genel piyasa/indikatör verisi çekmek için herkese açık standart API sunmaz: https://www.tradingview.com/support/solutions/43000474413-i-need-access-to-your-api-in-order-to-get-data-or-indicator-values/ . Gizli scanner/websocket scraping, kimlik doğrulama atlatma yok. Grafik widgetı, lisanslı export veya bağımsız veri hesabı. CRYPTOCAP endeksleriyle bire bir aynı değilse `NQ-` proxy adı kullan.

### 3.4 Uygulama örneği ve kalite kontrol

```ts
// server-only, route/schema/rate weight resmi docs ile doğrulanacak
async function getKlines(symbol: string, interval: string, start: number, end: number) {
  const q = new URLSearchParams({symbol, interval, startTime:String(start), endTime:String(end),limit:'1500'});
  const res = await fetch('https://fapi.binance.com/fapi/v1/klines?'+q, {signal:AbortSignal.timeout(15000)});
  if (!res.ok) throw new Error('BINANCE_HTTP_'+res.status);
  return validateKlineRows(await res.json()); // gerçek schema fonksiyonunu uygula
}
```

Sayfalama `lastOpenTime+1` ile ilerlesin (takvim mumunda sabit ms değil), boş/döngü yanıtını durdur. 429/418 Retry-After, merkezi request budget, retry limit, circuit breaker. OHLC tutarlılığı, negatif hacim, taker <= toplam (toleransla), zaman sırası, timestamp ve kapanış kontrolü. 1m temel seri her timeframe için yeterli değilse doğrudan native TF; 2h/4h aggregate test. Kaynak kartı: son başarı, event lag, coverage, rate limit, hata kodu, `LIVE/DELAYED/STALE/UNAVAILABLE`. 15m mum kapanış sonrası tolerans başlangıcı 15s (ölç ve ayarla), bayat olduğunda yeni kesin sinyal verme.

## 4. Ortak hesap çekirdeği ve dinamik zaman hassasiyeti

Aşağıdaki sayılar **araştırma başlangıç değerleri**, ölçülmüş optimumlar değil. `pct(x,W)` son W tamamlanmış gözlem dağılımındaki yüzdelik; `rz(x,W) = (x−median)/(1.4826*MAD)`; ölçek sıfırsa `null` veya önceden tanımlı geçerli alternatif, sessiz 0 yok. Aykırı değer sınırlaması eğitimde veya geçmiş pencerede belirlenir. `S(x)=clip(x,0,1)`. ATR Wilder, log getiriler ve fiyat ölçeğinden bağımsız ölçüler; rolling değerler gelecekten öğrenmez. Keskin bant değişimini önle; güncelleme sadece kapanış.

### 4.1 NQ-TempoClock — zaman ve piyasa hızı denetleyicisi

- `ER_n=abs(C_t-C_{t-n}) / sum(abs(diff(C)),n)`; düz seride geçerli tanımlı ER=0. `qVol=pct(ATR/C, W)`; `qNoise=1-ER`; `velocity=EMA(logReturn,5)/(robustScale(logReturn,W)+eps)`.
- `speed = clip(0.55*ER + 0.25*abs(tanh(velocity)) + 0.20*qVol,0,1)`; şok varsa hızlı sinyal yerine veto.
- `L_target = round(Lmax-(Lmax-Lmin)*speed)`; `L_t = round(0.8*L_prev+0.2*L_target)`; bir barda en fazla 2 adım. Her profil aynı başlangıç ve warmup ile.
- Alternatif uzman: Ehlers benzeri tek taraflı otokorelasyon periyodu. Son W detrended getirilerde lag 8..48, anlamlı ve kararlı tepe yoksa `null`; `L` için yalnızca doğrulanmış katkı varsa kullan. Faz tahmini geleceğe kaydırılmaz; FFT tam seri veya simetrik filtre yasak.
- Volatiliteyi ATR/C ve realized vol ile, yön sürekliliğini ER/ADX ile ayır. Gürültüde trailing genişler, sinyal eşik artar; trendde çizgi hızlanır ancak karşı trend filtresi güçlenir. BTC ve altcoin aynı bar sayısı/vol eşikleriyle zorunlu çalışmaz.

| TF | Hızlı / orta / yavaş bar başlangıcı | ATR | Tetik TTL | Pivot sağ bar | Üst TF |
|---|---|---|---|---|---|
| 5m | 6 / 18 / 48 | 14 | 3–8 | 2–4 | 15m,1h |
| 15m | 8 / 24 / 64 | 14 | 3–7 | 2–5 | 1h,4h |
| 30m | 8 / 24 / 56 | 14 | 3–6 | 2–4 | 2h,4h |
| 1h | 8 / 24 / 48 | 14 | 2–6 | 2–4 | 4h,1d |
| 4h | 6 / 18 / 42 | 14 | 2–5 | 2–3 | 1d,1w |
| 1d | 6 / 18 / 40 | 14 | 2–5 | 2–3 | 1w,1M |
| 1w | 5 / 13 / 26 | 10 | 1–3 | 2–3 | 1M |
| 1M | 4 / 10 / 20 | 10 | 1–2 | 1–2 | üst TF yok; veri yetersizse yalnız makro bağlam |

W=252..512 bar başlangıcı, 1w/1M için daha kısa pencere ancak ayrı profil ve örneklem uyarısı. Parametreler dakika/saat karşılığıyla UI'da. 5m ile 1d aynı ufuk değil. Sinyal gecikmesi hem bar hem saat olarak ölçülür.

## 5. Yeni fiyat üstü bileşik indikatörler (orijinal tasarımlar)

Aşağıdaki NQ adları bu prompt için tasarlanan deneysel bileşimlerdir. TradingView'de aynı isimde doğrulanmış hazır ürün oldukları iddia edilmez. Her biri bağımsız feature/plot üretir, kendisi otomatik emir vermez. Legacy karşılaştırma switch'i zorunlu.

### 5.1 NQ-KernelFusion PRO — Nadaraya + KAMA + tahmin artığı

Amaç: tek NW zarfının trendde gecikmesi ve yatayda yanlış bant dışı dönüşleri azaltmak. Yalnız tek taraflı geçmiş.

`w(i,h,a)=(1+i*i/(2*a*h*h))^(-a)`; `K_t(h)=sum(w_i*src[t-i])/sum(w_i)`; `i=0..L-1`. `src=hlc3`, `a=1..4`, hFast=4..10, hSlow=12..30, L>=ceil(4*hSlow) başlangıç. `KAMA_t=KAMA_prev+SC*(src-KAMA_prev)`, `SC=(ER*(2/(fast+1)-2/(slow+1))+2/(slow+1))^2`, fast=2, slow=30. Fast/slow kernel h değerleri TempoClock ile sınırlı adaptasyon. `g=clip(0.15+0.70*ER,0.15,0.85)`; `base=0.8*(g*Kfast+(1-g)*Kslow)+0.2*KAMA`.

Önceden hesaplanan `pred_t=base[t-1]+clip(base[t-1]-base[t-2],-0.5*ATR[t-1],0.5*ATR[t-1])`. `e_t=C_t-pred_t`. Bant genişliğini karar anında geçmiş artıklar `e[t-W..t-1]` ile üret; pozitif ve negatif kuyruk ayrı `Q90,Q97`; alt/üst bantlar pred etrafında asimetrik. Her taraf ölçeği en az 0.25 ATR[t-1]; z için past MAD. Pred bantları ile güncel base çizgisini ayrı çiz; z t fiyatının önceden bilinen banda uzaklığıdır. Yüksek trendde karşı yönde bant dışı temas sadece kurulum, dönüş değil.

**Tetik:** geçmişte dış bant aşımı + kapanışla içe dönüş + fiyat eğiminin tersine dönmesi veya yapı kırılımı. **Çıktı:** base, pred, iki bant, z, slope/ATR, bandWidth, reentry, expansion, `stretchScore`. KAMA ve kernel ayrı kanıt oyu değildir.

### 5.2 NQ-UT Fusion X — çift adaptif UT + Chandelier + histerezis

Amaç: UT Bot'un yatay piyasada sık yön değiştirmesini azaltıp trendde daha erken yakalamak. ATR ile UT rekürsiyonu kullan; bir bar önceki stopla karşılaştır.

`aFast=clip(1.3+0.9*qVol+0.7*(1-ER),1.2,3.2)`; `aSlow=clip(2.4+1.1*qVol+0.8*(1-ER),2.2,4.5)`; `loss=a*ATR`. ATR 10/21 başlangıç. Her iz için v2'nin UT rekürsiyonu, başlangıç fiyat±loss; ilk warmup sinyalsiz. `chLong=highest(H,N)-k*ATR`, `chShort=lowest(L,N)+k*ATR`, N=22,k=3. Stop yürürken long geri düşmez, short geri yükselmez; yeni pozisyonda reset. Tetik için önceki stop, kapanış, `deadband=0.08..0.25*ATR`, spread maliyeti; 1–2 kapalı bar teyidi (trend/range profiline göre).

Fast dönüş yalnızca ÖN SİNYAL; slow/structure/flow koşulu onaylamadan pozisyon sinyali yok. Range'de fast flip spam'i yerine Kernel reentry uzmanı; trendde pullback continuation. Chandelier ve Supertrend/SSL/HMA aynı trend ailesi. `flipRate`, false flip, gecikme raporu. Emir stopu gelecekteki ATR ile geriye oynatılmaz; stop güncellemesi sonraki geçerli anda yürürlüğe girer.

### 5.3 NQ-VectorTrend — yön sürekliliği ve pullback koridoru

EMA 9/21/50/200, adaptif HMA, KAMA, Supertrend, DI farkı, AVWAP, `slope=clip((Kslow-Kslow[k])/(k*ATR),-1,1)` birleşimi. Trend alt özelliklerini [-1,1] normalleştir, ailenin medyanını kullan. `T=0.45*slope+0.35*median(trendFeatures)+0.20*clip((DIplus-DIminus)/50,-1,1)`. `HTF_T` yalnız kapanmış üst mum. `T` yön, ADX güç; ADX yükseliş yönü değildir. Pullback alanı KAMA/EMA21, AVWAP ve son onaylı destek arasındaki kesişim; atr-normalize mesafe. Aşağı rejimde simetrik. Trend başlangıcı/olgunlaşması/zayıflaması UI'da ayrı.

### 5.4 NQ-Structure & Liquidity Atlas — süpürme, CHoCH, hacim profili

- Pivot high/low sol ve sağ L/R barla; pivot fiyatı `pivotAt`, teyit `confirmedAt = pivotAt+R` (bar index). Eşit zirvelerde deterministik tie rule. Yalnız teyit sonrası level oluştur. BOS = önceki onaylı yapısal seviye ±0.1 ATR ötesinde kapanış; CHoCH = geçerli yönün tersindeki ilk anlamlı BOS.
- Dip süpürme: `L_t < confirmedLow - epsATR && C_t > confirmedLow`; `wickRatio=(min(O,C)-L)/(H-L)`, 0 range tanımlı geçersiz; kapanış konumu >0.6 başlangıç. Tepe simetriği. Sweep, stopların kesin alındığını kanıtlamaz; fiyat proxy'si.
- AVWAP anchor yalnızca onaylı pivot / oturum / olaydan sonra aktif; önceki pivot zamanından matematiksel birikim yapılabilir, fakat o dönemde sinyal üretilemez. `sum(price*vol)/sum(vol)`; tam trade verisi yoksa HLC3 yaklaşık etiket.
- Hacim profili: trade düzeyi fiyat histogramı, POC, %70 VA algoritması deterministik; OHLCV fallback dağılımı yaklaşık. Daha sonra bulunan POC ile eski barlar yeniden çizilmez. Aktif rolling/session snapshotlar arşivlenir.
- FVG/order block varsa kesin tanım, yaratılma/invalidasyon zamanları, expiry; tarihsel kutuyu gelecekteki doldurmaya göre yeniden değerlendirme yok. Yalnızca bağımsız seviye ailesi puanına sınırlı katkı.

### 5.5 NQ-Compression Breakout Corridor — sıkışma ve sahte kırılım

`BBwidth=(BBupper-BBlower)/mid`; `KC=EMA20 ±1.5*ATR20`; `squeeze=BBinsideKC && pct(BBwidth,W)<0.2`. Donchian kanal önceki N bar, mevcut bar hariç. Sıkışma 3..12 bar ardından kapanışla Donchian dışı, RVOL>1.2 veya agresif akış uyumlu; izleyen 1..3 bar retest/hold ayrı trigger varyantı. İlk breakout barında retest geleceğini varsayma. Breakout başarısızsa ayrı `FAILED_BREAKOUT` olayı reversal uzmanına gider. Çıkış volatilite + yapı. Squeeze rejimi yönü tek başına belirlemez.

## 6. Yeni alt panel ve tepe/dip zekâsı

### 6.1 NQ-Reversal Matrix — ayrı tepe ve dip olasılığına girdi

İki ayrı skor üret; 50 nötr osilatörü yerine aynı anda tepe ve dip kurulumunun gücü gösterilir. Kanıt aileleri: fiyat esnemesi (20), momentum tükenmesi (15), agresif akış/emilim (25), yapı/seviye (25), katılım/hacim (15). Toplam 100; aile içindeki göstergeler aynı bilgiyi tekrar saymaz. Başlangıç eşikleri ve puanlar eğitimle değerlendirilecek, eksik zorunlu ailede profil çalışmayacak. Long dip için:

| Aile | Ölçü / başlangıç dönüşümü | Sınır |
|---|---|---|
| Esneme | `S((-z-1)/1.5)` ve alt Q90/Q97 ihlali | sadece dış bant teması AL değildir |
| Momentum | 0.5*extreme + 0.5*turn; `extreme=1-median(pct(RSI),pct(WT),pct(STC),pct(TDI))`, `turn=S((m_t-m_{t-2})/0.15)`; m aynı normalize momentum | aşırı satım dönüşü kanıtlamaz |
| Akış | CVD uyumsuzluğu veya negatif agresif hacim + fiyatın düşüşe direnmesi; Bölüm 6.2 | aynı delta verisini iki kere sayma |
| Yapı | 0.45*sweep + 0.35*reentry + 0.20*supportProximity; her biri tanımlı 0..1 | onaylı seviye şart |
| Katılım | 0.6*RVOL percentile + 0.4*climax rejection, ikisi de gerçek veriyle | hacim tek başına yön değil |

Tepe için matematiksel simetri: pozitif z, aşırı alım, momentum düşüşü, pozitif delta emilimi, üst seviye. `supportProximity=S(1-distanceATR/1.5)` yalnız aktif teyitli destek. `climaxRejection=wickRatio*S((RVOL-1)/2)`. Skor >65 aday, >78 güçlü aday başlangıcı. Trende karşı eşik 82 ve yapı teyidi şart. Bu eşikler olasılık değildir. Aile katkıları, birbirini teyit eden kanıt, zamanları ve veri kalitesi gösterilir.

### 6.2 NQ-FlowPulse — agresif akış, CVD, emilim

Kline `deltaBase=2*takerBuyBase-volumeBase`, quote verisi varsa `deltaQuote=2*takerBuyQuote-volumeQuote`; unit karıştırma. `imbalance=delta/volume` (volume=0 ise geçersiz). `CVD=sum(delta)` belirli anchor ve reset ile. Göstergede session/rolling CVD ayrımı. `RVOL=volume/median(pastVolume,N)`; saat/gün mevsimselliği yeterli geçmiş varsa normalize et. `effort=abs(deltaQuote)/median(pastQuoteVolume,N)`, `result=(C-O)/ATR`, `absorbLong=S((-imbalance-0.15)/0.5)*S((effort-0.7)/1.3)*S(1-abs(result)/0.8)*closeLocation`. Short simetrik. Büyük negatif delta ve pozitif fiyat ilerlemesi alternatif exhaustion alt özelliği; emilim doğrudan pasif emir kimliği değildir.

AggTrade verisi varsa fiyat seviyesinde buy/sell, footprint, delta divergence, hacim kümeleri. `isBuyerMaker=true` satış agresörü. Gerçek L2 varsa fiyatın %0.1/%0.5/%1 çevresinde notional imbalance, microprice ve OFI; en iyi bid/ask miktar değişimlerinin fiyat basamaklarını gözeten event bazlı OFI'si. Defter sıralaması bozulursa OFI `null`. Bir emir duvarı oluşması balina veya spoof kesin kanıtı değil. `wallPersistence`, yaklaşınca iptal oranı, gerçekleşen trade eşleşmesi ve spread görünür. L2 olmayan backtest'te wall/OFI yok; ayrı live-only bilgi paneli.

### 6.3 NQ-Momentum Vector — RSI/WT/QQE/STC/TDI birleşimi

`m=median(2*pct(RSI)-1,2*pct(WT)-1,2*pct(MACDhist/ATR)-1,2*pct(STC)-1,2*pct(TDIspread)-1)`; en az 3 geçerli özellik, kapsam profili ayrıca doğrulanmış olmalı. `velocity=m_t-m_{t-2}`, `accel=velocity_t-velocity_{t-2}`. QQE ve TDI RSI tabanlı oldukları için bağımsız oy değil; momentum ailesinin alt göstergesi. STC değeri yüksekken sadece aşırı bölge; ilk düşüş, eşik geçişi ve trend rejimi ayrı olay. WaveTrend formülü v2'de. Düz seri/pencere sıfırında sahte sinyal yok. Alt panelde momentum çizgisi, hız histogramı, aşırı bölge dinamik yüzdelik çizgileri, yalnız onay mumundaki ok. Legacy sinyalleri farklı renkte/ikonla ve “gösterge olayı” etiketi.

### 6.4 NQ-Divergence Graph — normal ve gizli uyumsuzluk

Sadece onaylı fiyat pivotları kullan, osilatör örneği pivotAt'te okunur ama sinyal confirmedAt'te. İki pivot aralığı 5..60 bar, fiyat farkı >=0.15 ATR, momentum farkı >=0.1 normalize birim başlangıç. Regular bullish: fiyat lower low, m higher low; bearish simetrik. Hidden bullish: higher low, m lower low, trend devam uzmanına; bearish simetrik. CVD uyumsuzluğu ayrı alt ölçü; aynı pivot çifti RSI ve WT'ye 2 tam oy vermez. Pivot eşleşme / lag sınırı sabit ve deterministik; gelecekteki en iyi eşleşmeyi seçme. UI çizgiyi pivotlara bağlayabilir ancak sinyal oku teyit barında; gecikme etiketli. Başarı raporu divergence türü ve yaşına göre.

### 6.5 NQ-Pressure Radar — OI, funding, basis, spot/perp

`oiChange=log(OI_t/OI_prev)` aynı kontrat birimi; USD notional artışı fiyat yükselişinden de gelebilir, miktar değişimini ayrı tut. Dört durum: fiyat↑/OI↑ pozisyon genişlemesi; fiyat↓/OI↑ pozisyon genişlemesi; fiyat↑/OI↓ kapanış; fiyat↓/OI↓ kapanış. Bunlar long/short pozisyon yönünü tek başına kanıtlamaz. Funding gerçekleşen oranı vs beklenen oran; `premium=(mark-index)/index`; funding frekansları karşılaştırılabilir birime normalize, gelecek fonlama tahmini geçmişte gerçekleşmiş oran yerine kullanılmaz. Spot/perp normalize CVD farkı, realized volatility vs DVOL (aynı annualization, kripto 365 gün), crowding z-skoru. Likidasyon feed'i varsa completeness etiketi. Crowding tek başına ters işlem sinyali değil; exhaustion + yapı tetikleyicisiyle etkileşim özelliği. Geçmiş kapsamı olmayan alt veri olasılığa giremez.

### 6.6 NQ-Impulse & Compression — erken uyarı paneli

`impulse=EMA(logReturn,3)/robustScale(logReturn,W)`; `acc=impulse-impulse[2]`; `volAccel=log(ATRfast/ATRslow)`; signed squeeze momentum = regresyonun eğimi / ATR. Birleşim `I=median(tanh(impulse),tanh(acc),tanh(squeezeSlope))` + hacim teyidi, volAccel yönsüz rejim girdisi. Çıktı: sıkışma, impuls genişlemesi, momentum yavaşlaması, başarısız kırılım. Açık mumda yanıp sönen öneri yalnız izleme; kapanınca ayrı olay. Zaman kalibrasyonu Bölüm 4.

### 6.7 NQ-Probability Compass — benzer geçmiş ve olay sonucu

Basit benchmark: L2 logistic. Deneysel Lorentzian kNN: `d(x,y)=sum_j log(1+abs((x_j-y_j)/scale_j))`, eğitim ölçeği, özellikler fiyat esnemesi, momentum, yapı, akış, rejim, makro; korelasyonlu özellik grubunun ağırlığı sınırlı. K=20..80, komşu etiketleri karar anında tamamlanmış olmalı, aynı olay çevresindeki çok yakın barların çoğalmasını engelle. Zaman decay ve farklı piyasa rejiminden komşu cezası, minimum etkin örneklem. Model yetersizse P yok. Logistic ile karşılaştır; sonra küçük derinlikli gradient boosting aday, yalnız nested OOS katkısı varsa. Karmayı OOF tahminler üzerinde fit et, test üzerinde ağırlık ayarlama. Her model için net-win ve TP-first ayrı hedef. Ekranda benzer örnek sayısı, rejimi, ufuk ve olasılık kalibrasyonu. Modelin yönü yoktan uydurmasına izin verme; uzman adayını filtreler.

## 7. Rejim motoru, uzmanlar ve karar mantığı

### 7.1 NQ-Regime Router

Özellikler: ER, ADX, normalized slope, CHOP, BBwidth percentile, ATR percentile, realized vol, gap/spread, event risk. Öncelik `UNKNOWN` (eksik) → `SHOCK` → `SQUEEZE` → `TREND` → `RANGE`; çelişkili durumda `UNKNOWN` veya transition. Başlangıç: SHOCK = ATR/C yüzdeliği >0.98 ve |return robust z|>3.5 ya da spread anomali; SQUEEZE BBwidth q<0.2 ve BB inside KC; TREND ER>0.35 ve ADX>22, slope işareti tutarlı; RANGE ER<0.25/ADX<18 veya CHOP yüksek. Histerezis 2 kapanmış bar, shock girişinde gecikme yok, çıkış için 3 bar stabil. Regime fit yalnız eğitim. HMM/online change-point opsiyonel; smoothed posterior ile geçmişe rejim yazma yasak, yalnız filtered posterior. Regime probability model değilse `strength score` etiketi.

### 7.2 Dört uzman + karşı trend kalite kapısı

| Uzman | Ön koşul | Tetik | Veto / hedef |
|---|---|---|---|
| REVERSAL | RANGE veya trend zayıflaması, Reversal Matrix >=65 | band reentry + sweep/CHoCH veya momentum/flow teyidi | trend karşıtı ise >=82 + CHoCH + bağımsız akış + makro engeli yok |
| TREND_PULLBACK | VectorTrend + kapanmış HTF aynı yön, ER/ADX | pullback koridoru reddi + UT fast dönüş veya continuation BOS | karşı akış güçlü, RR düşük, HTF bayat |
| BREAKOUT | onaylı yapı, sıkışma / katılım | Donchian dışına kapanış; retest varyantı ayrı | hacimsiz/sığ kırılım, yakın büyük direnç, şok |
| FAILED_BREAKOUT | önceki geçerli kırılım ardından seviye içine dönüş | ters yön yapı + fiyat reddi + akış | devam eden güçlü trend, likidite şoku |

Kurulum TTL bar sayısı Bölüm 4, setup başlangıcı/sonu event id ile. Bir bar birden fazla uzman seçerse ekonomik hedef ve kalibrasyonla sıralanır; bağımlı adayları aynı pozisyona katlama. Farklı yönlerde iki adayda EV farkı belirsizse BEKLE. Çelişki açıklaması `trend continuation vs countertrend reversal` gibi rol bazlı; ham 7 SAT 4 AL toplaması değil.

### 7.3 Kanıt ağırlığı ve karar formülü

Her `Evidence` alanı: `family`, `featureIds`, `role` (setup/trigger/context/veto), `side`, `strength`, `valid`, `availableAt`, `reason`, `independentGroup`, `source`, `coverage`. Aile içinde median veya eğitimde öğrenilen nonnegative weights (sum=1), aileler arası başlıca gruplar fiyat, trend, momentum, yapı, akış, katılım, türev, makro. OHLC tabanlı trend ve esneme dahi korelasyonlu olabilir: training-only Spearman, VIF/cluster; aynı aile toplam ağırlığı sınırla. Çoklu bağımlı sinyallerden sahte güven üretme. `rawScore=100*sum(w_f*s_f)` yalnız tam doğrulanmış feature set. Eksik opsiyonel katmanda ayrı mask profili; keyfi yeniden ağırlık dağıtıp aynı olasılık verme.

`pNetWin=P(realizedNetR>0.05R | features, expert, profile)`; `pTpFirst=P(TP önce | ...)`; `E[R]=sum(p_outcome*meanNetR_outcome)` (win/loss/BE/time-out; ya da robust regression). Çıktı aralıkları, kalibrasyon örnek sayısı. Karar = setup AND trigger AND dataHealthy AND regimeAllowed AND `pNetWin>=threshold` AND `expectedR>=0.10` AND `RR>=0.8` AND riskAllowed AND NOT veto. Aday profil yoksa `ARAŞTIRMA / İZLE` ve gerçek sinyal/kalibre yüzde yok. p eşiği örneğin .65..85 aralığından yalnız inner validation'da seçilir; %70 hedefi tüm bireysel p'leri %70 yapmaz. Güven % yalnız kalibre olasılık. BEKLE'de “düşüş %31” gibi belirsiz sayı yok; hangi olayın olasılığı olduğu yazılır.

### 7.4 Veto, risk ve işlem planı

Boolean veto: stale/missing data, warmup, shock, spread/fee too high, invalid structural stop, inadequate RR, severe HTF/macro conflict (sadece doğrulanmış kurallar), duplicate setup, portfolio cap, upcoming verified high-impact event (uygun intraday profil), model unvalidated/drift. Sebepleri kodla, UI'da göster. Şokta mevcut stopları silme. Başlangıç paper risk %0.25–0.5 sermaye / işlem, toplam açık risk %2, günlük kayıp %2'de yeni aday durdurma, korelasyon kümesi risk limiti; kullanıcı ayarını ayrı doğrula. Stops = aktif yapı ±0.2 ATR, minimum 0.8 ATR, max 3 ATR aday; geçerli değilse işlem yok. TP1 >=0.8R, TP2 >=1.5R aday, kısmi ağırlıklar önceden sabit; stop uzaklaştırma yok. Giriş planı sinyal fiyatından ayrı, gerçekleşen fiyatla stop/TP kuralına göre yeniden hesapla veya gap veto (önceden belirle). Kapanış fiyatından giriş garantisi yok.

## 8. Makro Intelligence — bugün / hafta / ay / altcoin rotasyonu

### 8.1 Ham makro veri seti

FRED seri kataloglarından her birinin birim/frekans/availability bilgisi çek:

- Likidite: WALCL (Fed assets), WTREGEN (Treasury General Account), RRPONTSYD (ON RRP), M2SL (aylık), rezervler WRESBAL, ECB/BOJ bilanço ve FX normalize karşılıkları yalnız güvenilir vintage kaynağı varsa. `USNetLiquidityProxyUSD = convert(WALCL) - convert(WTREGEN) - convert(RRPONTSYD)`; aynı vintage/as-of, haftalık/iş günü uyumu, düzey değil 4/13 hafta değişimi. RRP ve TGA etkisi nedensellik garantisi değil.
- Dolar/faiz: DTWEXBGS (geniş dolar), DFII10 (10y reel faiz), DGS2, DGS10, T10Y2Y, T10Y3M, SOFR, FEDFUNDS. DXY ayrı gerçek veri mevcutsa kullan. Faiz düzeyinin yön yorumunu rejime göre ölç.
- Risk/credit: VIXCLS, NFCI, STLFSI4, BAMLH0A0HYM2 (high-yield spread), SP500, NASDAQCOM (Nasdaq Composite, NDX değildir), DCOILWTICO (WTI, günlük), altın/MOVE lisanslı veya kullanıcı verisi. Spread artışı risk stres kanıtı; equity korelasyonu log returns ile.
- Ekonomik sürpriz: CPIAUCSL, CPILFESL, PCEPI, PCEPILFE, PAYEMS, UNRATE, GDP, ICSA. Önceki vintage, açıklama zamanı ve varsa lisanslı konsensüs. Konsensüs yoksa “sürpriz” uydurma; yalnız açıklanan değişim. Yüksek etki takvimi UTC timestamp, DST, gecikme, gerçekleşti/planlandı ayrımı.
- Kripto rotasyonu: BTC.D, ETH.D, USDT.D, tüm stablecoin payı, ETH/BTC, TOTAL, TOTAL2, TOTAL3, OTHERS, TOTAL2ES/TOTAL3ES, TOTAL3ESBTC, OTHERSBTC. Veri sağlayıcı evren tanımları farklı; `NQ_TOTAL3ES = totalCap − BTCcap − ETHcap − stablecoinCap` yalnız aynı evren ve aynı timestamp; yoksa null. `NQ_OTHERS = totalCap − sum(top10)` yalnız aynı provider/evren. Bugünkü top10'u geçmişe uygulama. TOTAL2/3 yükselişi stablecoin artışından gelebilir; ex-stable ölçü önemli.
- Kripto nakit/akış: stablecoin market cap veya dolaşımdaki arz ayrı; USDT+USDC ve tüm stablecoin net 7/30g değişim, depeg/stres; TVL USD artışı fiyat etkisi taşıyabilir, mümkünse token miktarı/price-adjusted ayrıca. BTC/ETH spot ETF günlük net akış (cap'e veya AUM'a normalize), yayın gecikmesi, kümülatif 5/20 gün. Borsa giriş/çıkışları entity attribution verisi yoksa hesaplama yok.
- Türev/opsiyon: BTC/ETH DVOL, realized vol 7/30g, futures basis/funding, OI, cross-venue spread. Put/call/skew gerçek geçmiş varsa; liquidation incomplete etiketi. Fear & Greed bağımsız ana yön değil, crowding alt özelliği.
- On-chain opsiyonel: aktif adres, transfer değerleri, ücretler, realized cap/MVRV/NVT/SOPR yalnız sağlayıcı gerçekten sunuyorsa, metodoloji ve yayın gecikmesi. Adres kişi değildir. Mempool/network metrikleri makro context, fiyat yönü kanıtı değil.

### 8.2 Point-in-time motoru

`asOfJoin` her seri için `max(availableAt<=t)` seçer, gözlem tarihini yayın tarihi yerine kullanmaz. ALFRED vintage ve bilinen yayın saatleri; yalnız tarih varsa konservatif olarak ilgili gün sonrasında etkinleştir, ileriye veri doldurma yok. Günlük market close tatil/hafta sonu sabit kalır ama yaş artar; taze seri gibi davranmaz. Kaynak özel SLA (intraday saniye/dakika; günlük 1-3 iş günü; haftalık 7-14 gün; aylık yayın takvimi). Gecikmiş/revize veriyi canlıyla karşılaştır. Geçmişte bulunmayan ETF, dominance veya stablecoin verisi maskeli ayrı model; bugün erişilen seri ile yıllar önceki sinyal üretme yok.

### 8.3 Makro skor blokları ve yön ayrımı

Her blok içinde önceden işaret yönü tanımlı robust z ve momentum (değişim) kullan. `block=100*tanh(weightedMean(zSigned)/2)`; `zSigned` örneğin dolar artışı negatif, HY spread artışı negatif; ekonomik ilişki hipotezi olarak etiket, doğrula. Blok aileleri: L=likidite, D=dolar/reel faiz, R=equity/credit risk, C=kripto içi rotasyon/genişlik, F=ETF/stablecoin akış, P=positioning/vol. Başlangıç ağırlıkları BTC için [0.22,0.20,0.18,0.10,0.20,0.10], ALT için [0.15,0.15,0.15,0.30,0.15,0.10]. Bu ağırlıklar doğrulanmış sonuç değil. Ayrı `M_BTC`, `M_ALT`, `M_ALTvsBTC` (rotasyon + ETHBTC + breadth). Bir blok yeterli coverage yoksa toplam confidence yok veya doğrulanmış mask profile. Makro coverage >=70% başlangıç, temel L/D/R/C gerekliliği profile göre. UI katkı ve kaynağı göster.

Her ufuk için 1g/7g/30g veya 1/4/13 hafta değişim ve z penceresi (aylık seride gerçek aylar) ayrı hesap. Bugün (24h) daha hızlı kripto, risk ve event; hafta (7g) fiyat/breadth, funding ve ETF; ay (30g) likidite, reel faiz, stablecoin, genişlik. Günlük makro veri 5m trade sinyali değildir. Her `MacroSnapshot` horizon, coverage, score, vintage, regime, reasons, counterEvidence, optional calibrated scenario probability içerir. `RISK_ON`, `RISK_OFF`, `MIXED`, `UNKNOWN`. Eşik ±25 başlangıç, iki ufkun farklı olması tutarlı etiketlenir. BTC yönü pozitif ancak alt rotasyonu negatif olabilir. Makro sinyal tek başına AL/SAT üretmez, yalnız uzman gate/threshold/risk multiplier (0.5..1.0) OOS ile onaylıysa uygulanır.

### 8.4 NQ-Altseason Radar — mutlak ve göreli performans

Point-in-time top 50/100 likit non-stable, non-wrapped, non-leveraged coin evreni; liste/çıkarma kriteri tarihsel olarak dondurulur. `breadthBTC(h)=count(retCoin_h>retBTC_h)/eligible`, h=7/30/90d; `breadthPositive`, %EMA50/200 üstü, equal-weight vs cap-weight, median excess return, advance/decline ve hacim genişliği. Kapsam/üyeler gösterilir. 90g >=75% geleneksel benzeri bir sınıflama hipotezi, kesin sezon tanısı değil. 7/30g ölçüleri erken rotasyon ve orta vade. `rotationScore` = başlangıç 0.30 breadthBTC, 0.20 ETHBTC trend, 0.20 TOTAL3ESBTC trend, 0.15 negatif BTC.D değişimi, 0.15 stablecoin share/likidite bağlamı. BTC.D düşerken BTC ve altcoin fiyatlarının ikisi de düşebilir; breadthPositive ve mutlak TOTAL3ES trendi şartıyla ayır.

Durum makinesi: BTC liderliği → erken ETH rotasyonu → geniş altcoin rotasyonu → daralan rotasyon → risk-off/çözülme. Histerezis ve minimum 2 günlük süre başlangıcı. Çıktı `BTC ÖNE ÇIKIYOR / ALTCOIN ROTASYONU / GÖRELİ GÜÇ AMA MUTLAK DÜŞÜŞ / RISK-OFF / BELİRSİZ`. Tarihsel evren yoksa altseason proxy ayrı isimle. Sector breadth (L1, DeFi, AI, meme, RWA vb.) sadece point-in-time kategori ve üyelik varsa; bugün verilen kategoriyle geçmişi yeniden yazma.

### 8.5 Piyasa yön olasılıkları ve senaryo

Ayrı BTC, ETH, ALT endeksi için 24h/7d/30d gerçekleşecek getiri etiketleri: `UP` if r > cost/vol neutral band, `DOWN` if r < -band, aksi `FLAT`; band örn. max(cost,0.25*ex-ante volatility) eğitimde sabitlenir. Baseline unconditional ve momentum; multinomial logistic/regularized model, nested time splits. `P(up)+P(flat)+P(down)=1`; örnek sayısı, Brier/log loss ve reliability. Gerçek veri/model yoksa sadece eğilim skoru, olasılık yok. Farklı ufuklar aynı hedefi ölçmez. 24h piyasa yönü ile 15m tepe sinyali çelişirse “kısa vadeli düzeltme / ana trend” gibi açıkla; yapay kesinlik yok.

## 9. Backtest: tepe/dip kalitesi ile kârlılığı ayrı ölç

### 9.1 İki farklı test

**A — Olay doğruluğu:** gelecekteki pivotlar yalnız değerlendirme etiketidir. Değerlendirmede sol/sağ bar ve ATR minimum prominence ile `reference extremum` üret. Önceden seçilen tolerans (15m için örn. -2..+5 bar) içinde aynı yön sinyaliyle bire bir match; aynı pivotu 8 sinyale sayma. `precision=matchedSignals/allSignals`, `recall=matchedPivots/allPivots`, F1, median signed lag, erken/ geç sinyal dağılımı, MAE/MFE, dönüş genliği, yanlış alarm/1000 bar. Onay barından önce çizilen sinyal başarı sayılmaz. Tek başına pivot isabeti işlem kârı değildir.

**B — Gerçekçi işlem simülasyonu:** sinyal kapanışta, sonraki mümkün işlem anı; backtest baseline sonraki bar open + slippage, canlı latency stress. Long/short entry/exit side komisyon, spread, funding, kayma, contract precision ve lot filter. Üçlü bariyer: TP, SL, timeout (TF/uzman bazında 6..48 bar aday). Intrabar sıralama için 1m veya aggTrade, mevcut değilse olumsuz sıra; aynı bar SL/TP her ikisi görülürse SL önce konservatif. Gap stop ilk mevcut fiyat; limit TP fill otomatik kesin değil. Gerçek funding işaret ve timestamp ile; geçmiş komisyon yoksa kullanıcı senaryosu olarak işaretli. Pozisyon girişinden sonraki barlarda trailing stop, partial close, time exit deterministik. Delist işlemini silme, makul çıkış kuralı veya sonuç belirsizliği raporu. Açık işlemler win denominator'dan ayrı rapor, kapananların tümü paydada. `R0 = initial price risk in quote * size` (risk 0 geçersiz); `netR=(realizedPnL - fees - slippageCost + signedFunding)/R0` kayma fill fiyatına dahilse iki kez düşme.

`win=netR>0.05`, `loss=netR<-0.05`, arası BE; timeout net sonucu dahil. `winRate=win/Nclosed`, `expectancy=mean(netR)`, `PF=sum(positive netPnL)/abs(sum(negative netPnL))` zero losses => tanımsız ve uyarı. `pBreakEven=avgLoss/(avgWin+avgLoss)` yalnız iki sonuçlu ve net büyüklükler için; BE/timeout varsa ampirik outcome mix. Gross R ve maliyet senaryosunda v2 formülü `p*=(1+c)/(b+1)` varsayımlarıyla; net R üstüne maliyet tekrar eklenmez. Sharpe düzenli portföy equity returns ve doğru annualization; trade R ile equity Sharpe karıştırma. MaxDD equity peak'ten, aynı anda açık pozisyon mark-to-market. Başarı sadece long veya BTC trendinden geliyorsa segmentte görünür.

### 9.2 Tarihsel veri ve evren

Mümkünse 2020'den beri veri (her kontrat listelenme tarihinden), yükseliş, düşüş, yatay, şok dahil. 15m için 500 bar ~5 gün, doğrulama değildir. Başlangıç 20–50 sembol, BTC/ETH ve tarihsel likidite sıralı altlar, sonra daha geniş evren. Delist ve survivorship kontrolü; tarihsel metadata bulunamazsa açık kısıt ve conservative evren. Aynı market şokunun 20 coindeki sinyali 20 bağımsız kanıt değil. Train/test takvim bölmesi tüm sembollerde aynı, ayrıca tutulmuş sembol testi. Kapsam: hedef, gerçek tarih, eksik gün, listelenme, her TF, katman, venue. Geçmiş veri indirme ve test koşumu ayrı görev; 500 bar UI limiti test tarihini sınırlamaz.

### 9.3 Nested walk-forward, purge/embargo ve holdout

- İlk başta veri hash, evren, strateji, metrik, eşik, arama bütçesi, holdout aralığını preregister et. En son kronolojik %20 holdout mühürlü; test sonuçlarına bakıp yeniden optimize etme. Yeni deneme holdout kullanılmışsa artık development; yeni forward veri beklenir.
- Kalan %80 içinde dış rolling/expanding WF: örn. 12–18 ay train, 2–3 ay inner validation, 2–3 ay outer test; 1d+ için daha uzun ve örneklem şartı. Inner folds tüm model/feature/parametre/threshold seçimini yapar. Outer OOS yalnız değerlendirme. Her sınırda etiket interval overlap purge ve embargo max holding horizon; warmup geçmişten okunabilir ama fit değildir. Ölçekleme, percentile, PCA/feature selection, class weights yalnız fold train'de fit.
- Her outer fold için tahminleri bir kez yaz; OOS'yi kronolojik birleştir, çakışan fold ve event tekrarlarını tekilleştir. Holdout final adayı bir kere değerlendirsin. CSCV/PBO yalnız development içinde tüm adayların karşılaştırılabilir performans matrisiyle; CPCV opsiyonel robustness, kronolojik WF yerine geçmez. Tüm denemeler sayılır, DSR hesaplanır; veri yetersizse null, uydurma 0.95 yok.
- Uncertainty: Wilson interval tanımlayıcı (bağımsızlık varsayımı); haftalık/aylık moving-block veya stationary bootstrap aynı zaman bloklarında tüm sembolleri birlikte yeniden örnekler. En az 2000 tekrar başlangıç, seed kaydı. Cluster-aware win rate ve EV %95 alt sınırı; az bağımsız blokta onay yok. Sinyaller zamanla ve çapraz coin ilişkisiyle kümelenir.
- Baselines: buy&hold / no trade / klasik UT / endpoint NW / EMA cross / v2 / mevcut üretim; aynı maliyet, evren, ufuk. Ablation: her yeni aile, makro, adaptif zaman, meta model, stop yaklaşımı tek tek çıkar. Eklenti OOS fayda göstermiyorsa gösterim modunda bırak.

## 10. Kalibrasyon laboratuvarı — %70 hedefi için seçici, dürüst optimizasyon

### 10.1 Parametre kayıt defteri ve başlangıç uzayı

Her parametre `name, default, min, max, step, type, appliesTo, rationale, version`. Aynı anda yüzlerce serbest parametre açma; önce 6–12 etkin parametre. Diğerleri önceden sabit. Aşağıdaki değerler aday arama uzayıdır:

| Grup | Aday başlangıç |
|---|---|
| Kernel hFast / hSlow / alpha | 4,6,8,10 / 12,18,24,30 / 1,2,4 |
| UT ATR / fast multiplier / slow | 10,14,21 / 1.3–2.8 / 2.4–4.0; slow > fast |
| ER / ADX trend eşikleri | .25–.45 / 18–28 |
| Reversal setup / karşı trend | 60–80 / 78–90 (karşı trend > setup) |
| Pivot L/R / ATR prominence | 2–5 / 2–5 / .1–.5 |
| Trigger TTL / confirmation | 2–8 / 1–2 bars |
| RVOL threshold / squeeze pct | 1.1–1.8 / .1–.3 |
| Risk stop / TP | .8–3 ATR / 0.8–2.5R (önceden sınırlandır) |
| pNetWin cutoff / EV | .60–.85 / .05–.20R (canlı minimum EV kabul kuralına uymalı) |
| Macro gate / risk multiplier | OFF, CONTEXT, SOFT, HARD / .5–1.0 |

Seeded random/Latin hypercube 100–300 aday ilk bütçe; successive halving yalnız training/inner validation. Sonraki küçük TPE/Bayesian arama opsiyonel (ör. +100), test erişimi yok. Trial sayısı tüm uzmanlar/foldlar/model varyantları ile loglanır. Pareto frontier: win, net EV, DD, coverage, turnover. No-trade veya çok az işlem optimizasyon kazananı olamaz. Bir parametrenin ±10–15% komşularında benzer net sonuç aranır; plateau ve sensitivity haritası. Tek tokena aşırı uyum yok. TF+rejim profili yeterli örneklem yoksa ortak profile shrinkage; global profil de yetersizse DOĞRULANMADI. Global olarak sabitle yalnız kabul testini geçmiş scope için; başka TF/venue'ye genelleme yapma.

### 10.2 Model kalibrasyonu

`yNetWin` ve `yTpFirst` ayrı label, timeout/BE net outcome sakla. L2 logistic, ardından yeterli veriyle Platt veya isotonic (isotonic küçük sample'da aşırı uyum). Calibrator fit yalnız train sonrası ayrılmış inner validation OOF tahminlerinden; model fit ettiği veride kalibrasyon ölçme. Reliability bins adaptive/equal-count, ECE ile birlikte Brier, Brier skill vs base rate, logloss, slope/intercept, class prevalence. p=.8 olan olayların gerçek sonuç oranı ve CI; %80 skor gibi etiketleme yok. Üç sınıflı outcome modeli ayrı seçenek; expectedR net outcome mean veya robust regression, bağımsız OOS değerlendirme. Çok az pozitif/negatif örnekte P yok. `acceptanceCurve` eşik vs işlemler, win, EV, coverage; seçicilik maliyetini açıkça göster.

### 10.3 Kabul kapısı (başlangıç araştırma politikası; garantili hedef değil)

Outer OOS ve mühürlü holdout **ayrı ayrı** raporlanır; güçlü production etiketi için her iki bölümün aşağıdaki asgari kuralları karşılaması gerekir. Pooled rapor ek olabilir, holdout başarısızlığını gizleyemez. Örneklem yetersizse research/paper olarak kalır. Eşikler öneri, değişiklik yeni araştırma sürümü ve önceden kayıt ister.

| Ölçüt | Outer OOS | Kilitli holdout |
|---|---|---|
| Kapanan trade | >=200 | >=100 |
| Bağımsız zaman bloğu | >=24 hafta (TF'ye göre daha uzun gerekebilir) | >=12 hafta |
| Net win rate | >=70% | >=70% |
| Wilson alt %95 | >=60% | >=60% |
| Blok bootstrap net win alt %95 | >=60% | >=60% |
| Net expectancy | >=0.10R, block lower CI >0 | >=0.10R, block lower CI >0 |
| PF | >=1.30 | >=1.30 |
| MaxDD | <=20% | <=20% |
| IS−OOS win gap | <=10 yüzde puanı | ayrıca fark raporu |
| Pozitif EV sembol oranı | >=60%, yeterli segment örneği | >=60%, yeterli segment örneği |
| Kalibrasyon | Brier skill >0 ve yeterli örnek | Brier skill >0 |
| DSR | >=0.95, tanımlı deneme bütçesi | ek rapor, seçim yapılmaz |
| Cost stress | 1.5x spread/slippage/fee ile EV >0 | aynı |

Ek: yeterli sayıdaki trend/range/shock zaman bloğu; yalnız bir rallide çalışıyorsa kapsamı o rejimle sınırla. PBO development <0.30 aday sınır; hesaplanamazsa ileri doğrulama gerekli ve durum “eksik”. İşlem sıklığı alt sınırı önceden uzman/TF bazında belirle, abstention/coverage raporu. Sıkı %70'e ulaşmayan fakat EV pozitif model `KÂRLI ADAY / %70 HEDEFİ DOĞRULANMADI`; kullanıcının hedefi geçilmiş gibi gösterme. Hiçbir şekilde düşük RR, geleceğe bakma veya kötü işlemleri silme ile oran artırma.

### 10.4 Canlı paper drift ve champion/challenger

Sürümlü champion dondurulur; challenger ayrı shadow ledger, kullanıcıya yeni production sinyali diye gösterilmez. Son 50 ve 100 kapanan işlem, Brier/ECE, net R, spread, missingness, feature distribution (PSI veya KS uyarısı), rejim dağılımı. Kısa örnekle otomatik parametre değiştirme yok. Alt güven sınırı bozulması, DD veto veya data mismatch halinde `İNCELEMEDE/PAUSE`, mevcut açık paper pozisyonlar kurallarına göre izlenir. Retrain yalnız yeni etiketler sonuçlandığında, zaman bazlı preregistered döngü, bağımsız forward paper denetimi; geçmiş kayıtlar sabit. Başarılı modelin yeniden üretilebilir artefact'i: `profileHash`, dataset manifest/checksum, feature names, model params, weights, scaler/calibrator, trial log, version, dates, metrics, CI, test log. Export/import şeması ve rollback.

## 11. SignalManager — kalıcı, değişmez, denetlenebilir sinyal defteri

Firestore'da `users/{uid}/settings/{doc}`, `users/{uid}/signalEvents/{id}`, `users/{uid}/tradeEvents/{id}`, `users/{uid}/profiles/{hash}`; ortak public research dataset varsa ayrı erişim kuralları. Sinyal id = hash(venue, market, symbol, timeframe, closedBarOpenTime, expert, side, profileHash, engineVersion); setup id de saklanır. Aynı market olayında tek trade execution key, profil değişimiyle aynı mumdan ikinci pozisyon açılmaz. Sinyal içeriği immutable, sonuçlar append-only olaylar: SIGNAL_CREATED, ENTRY_FILLED, TP1, TP2, SL, TIMEOUT, INVALIDATED_BEFORE_ENTRY, CLOSED, CORRECTION. Sonuç düzeltme gerekirse eski olay saklanır, provenance ile correction eklenir. UI güncel view eventlerden türetilir. Profile freeze değişmez; o andaki feature snapshot, kaynak zamanı, fiyat, olasılık, risk planı, makro, veto, dataset hash, sinyal nedeni, gerçek yazılma zamanı saklanır.

Read-before-write transaction, yalnız yetkili server authoring; Firestore transaction callback tekrar çalışabilir, yan etki/notification içinde yok. Transaction offline çalışmaz: local IndexedDB outbox, `PENDING_SYNC`, aynı key ile reconnect reconcile, server authoritative. Pending işaretine “sunucu kaydedildi” deme. Server'da gerçek scheduler/collector yoksa offline sırada oluşmayan sinyal sonradan LIVE_RECORDED yapılamaz. Replay ledger ayrı. Firestore rules kullanıcı izolasyonu, create-only immutable events, update/delete yasak (yasal veri silme ve yönetim ayrı yetkili yol), size/field allowlist, schema checks, emulator test. Admin SDK rules bypass eder; server token doğrulaması ve authorization zorunlu. Settings son yazan kazanır politikası yerine field-level timestamp/version merge veya açık conflict resolution. API anahtarları server env, Firestore kullanıcı ayarlarında değil.

Referans: https://firebase.google.com/docs/firestore/manage-data/transactions ; https://firebase.google.com/docs/firestore/manage-data/enable-offline ; https://firebase.google.com/docs/firestore/security/rules-conditions . Kline/aggTrade ham geçmişini milyonlarca küçük Firestore doc olarak yazma; izinli object storage/columnar cache veya IndexedDB. Kullanıcıya storage quota ve API bütçesi göster; ücretsiz varsayılan, aşımda dur.

## 12. Arayüz: mevcut görünümü koru, karar kalitesini artır

- **Grafik:** tek karar kartı, BTCUSDT/15m örneğinde “BEKLE — trend ile kısa vadeli dönüş çelişiyor” gibi açıklama yalnız gerçek hesapla. Ana yön, karşı trend düzeltme, sinyal türü, hedef olayın kalibre P'si, net EV, RR, veri yaşı, profil doğrulama durumu ayrı alanlar. Bir gösterge raw score %91 olasılık değildir. 4 teyit/7 çelişki yerine bağımsız aileler, rolleri, etkin güç ve engelleyici veto.
- Yeni fiyat katmanları KernelFusion, UT Fusion X, VectorTrend, Structure Atlas, Compression Corridor. Renk ve çizgi stilleri kullanıcı ayarı; varsayılan sade: fiyat, kernel bandı, aktif trade, önemli seviyeler. Onaylanmış sinyal oku kesin; setup hollow, ön uyarı nokta, veto gri. Label collision solver, zoom'a göre etiket yoğunluğu. Eski grafik tercihleri migrate; panel aç/kapat ve drag reorder kalıcı. Gerçek veri yoksa çizgiyi boş bırak.
- Yeni alt paneller Reversal Matrix (tepe/dip ayrı), FlowPulse, Momentum Vector, Divergence Graph, Pressure Radar, Impulse/Compression, Probability Compass. İki barın zaman imleci senkronize, tooltip family feature ayrıntısı, raw/normalized değer, event time. 0–100 raw score ve olasılık görsel olarak farklı. Eşik hatları değişiyorsa tooltip açıklama.
- **Tarayıcı:** multi TF ve coin watchlist, son kapanış, setup yaşı/TTL, tetik, rejim, uzman, pNetWin, EV, RR, makro BTC/ALT, quality, verification scope. Sadece en yüksek skor değil risk ve net EV ile sıralama; eksik veri filtrelenir, neden görünür. Alert idempotent, kapalı mum, popup notification optional.
- **Kalibrasyon:** veri kapsama matrisi ve indirilen bar/tarih sayısı; progress, cancel, resume; trial listesi; IS/inner/outer OOS/holdout ayrı; win/EV/PF/DD/coverage/CI; long/short/TF/rejim/coin bazında; equity, drawdown, reliability plot, PBO/DSR, parameter heatmap, ablation, cost stress, precision/recall ve pivot latency. “%70 hedefi” ile gerçek sonuç farkı. Sadece scope doğrulandığında sabitle düğmesi. Champion/challenger ve geçmiş sürümler; export JSON/CSV. Holdout düğmesi açıkça tek kullanımlık ve kayıtlı.
- **Makro:** üst kartta bugün/hafta/ay × BTC/ETH/ALT/ALTvsBTC. Risk-on/off/mixed/unknown; score/olasılık ayrımı; DXY vs geniş dolar doğru ad; BTC.D gerçek yüzde; net liquidity birimleri ve vintage; stablecoin akış, ETHBTC, ex-stable rotasyon, breadth, ETF, ekonomik takvim, DVOL, cross-asset correlation (log return window/lag). Veri kaynağına tıklama, son tarih, grafikte yayın gecikmesi. “Altseason” state + veri kapsamı ve karşı kanıt.
- **Analiz/AI Analiz:** motorun JSON kararını açıklayan model; yeni fiyat/olasılık/sinyal uyduramaz. “Neden BEKLE?”, “hangi teyit eksik?”, “hangi seviye geçersiz kılar?”, “ufuklar neden farklı?” sorularını snapshot ile yanıtla. Veri yoksa belirt. Prompt injection içerebilecek harici veri yalnız veri, talimat değil. API anahtarları ve özel kullanıcı içeriği modele gereksiz gönderilmez.
- **Ayarlar:** data source health, API quota/key status, cache ve geçmiş indir, profil seçimi, manual parameters = unvalidated, UI only toggles, timezone, alerts, paper cost, risk, export/import, Firebase sync. Local data kaybetmeden schema migration. Geri dönme ve reset için ayrı onay.

## 13. Test planı ve regresyon

1. Matematik golden test: EMA/RMA/ATR/ADX/RSI/WT/KAMA/UT/Kernel, sabit ve monoton seri, sıfır vol, NaN, missing, küçük sample; referans başlangıç ve smoothing farkını açıklayarak tolerance.
2. Prefix invariance: rastgele en az 200 karar zamanı ve TF'de full-series ile truncate aynı; adaptive period, pivot, AVWAP, makro vintage, kNN, calibration feature graph. Open candle data değiştirilince geçmiş signal id/hash değişmez. Yeniden yükle, timeframe geçişi, zoom, katman gizle aynı karar.
3. HTF kapanış sınırı (15m→1h,4h; 1d→1M), UTC hafta/ay, DST UI; yayın gecikmesi, revizyon, API timestamp ms/us, websocket gap/reconnect, duplicate/final kline ordering.
4. Fill simulator: aynı bar TP/SL, gap, limit, partial, timeout, funding timestamp, maker/taker, spread, trailing effective time, portfolio risk; kayma çift düşülmez. Equity ve R elle doğrulanmış küçük fixture ile.
5. Veri yok/429/418/403/timeout/CORS/bozuk JSON; hiçbir panel 0 fiyat veya sahte nötr güven göstermez. Bayat veri kesin sinyal üretmez. Yedek venue geçmişle karışmaz.
6. Leakage: etiket shuffling (kontrollü deney), gelecekteki macro observation silme, pivot backdating, label overlap, split audit, train-only scaler, holdout isolation, feature cache key. Permutasyon üstünlük varsa soruştur; tek test tek başına ispat değil.
7. Kalibrasyon aynı dataset+seed+version ile aynı sonuç; worker cancel, progress, checkpoint, resume; memory bound; deneme bütçesi ve holdout read count. OOS %38.9 benzeri durumda profil sabitleme kapalı. 2 işlem %100 kabul edilemez. OOS/holdout ayrı ayrı geçmeden DOĞRULANDI yok.
8. Firestore emulator: iki cihaz aynı sinyal, retry, offline outbox, auth user isolation, immutable update rejection, profile changes, replay/live ayrımı, settings conflict, failed sync. Gerçek deployment değilse raporda emulator yaz.
9. UI regression: bütün eski sekmeler ve indikatörler erişilebilir, tema, çizim, pan/zoom, panel yerleşimi, mobil, 15m/4h/1w/1M, tarayıcı favorileri, persisted selections. Typecheck/lint/build/test ve varsa E2E. Her testin gerçek çıktısını sakla, çalışmadıysa geçti deme.
10. Performans: incremental indicators O(1) mümkün olanlarda; kernel için bounded window/cache, robust quantile efficient data structure; 500–2000 bar chart render, test geçmişi ayrı; worker transfer typed arrays, cancellation. Memory ve süreyi mevcut cihaz/ortamda ölç, uydurma SLA garantisi yok. Live hesap UI thread'i bloklamaz.

## 14. Araştırma kaynakları / TradingView referans haritası

Bu yayınlar fikir ve referans sağlar, %70 başarı kanıtı değildir. Kod kopyalamak yerine bağımsız TypeScript uygulaması, uygun lisans ve atıf; open-source görünür olması her kullanımın serbest olduğu anlamına gelmez. Invite-only/proprietary script kopyalama yok. Eklenti başına `docs/indicator-research.md`: kaynak, algoritma, license, farklılık, repaint audit, test. Pine v6 karşılaştırma scriptleri opsiyonel, üretim tek TS motor; Pine strategy fill farkı belgelenir.

| Kaynak | Bağlantı | Alınacak fikir / dikkat |
|---|---|---|
| QuantNomad UT Bot Alerts | https://www.tradingview.com/script/n8ss8BID-UT-Bot-Alerts/ | ATR trailing baseline, adaptasyon ayrı test |
| jdehorty Rational Quadratic NW | https://www.tradingview.com/script/AWNvbPRM-Nadaraya-Watson-Rational-Quadratic-Kernel-Non-Repainting/ | causal kernel baseline |
| LuxAlgo NW Envelope | https://www.tradingview.com/script/Iko0E2kL-Nadaraya-Watson-Envelope-LuxAlgo/ | endpoint mod, repaint seçeneği üretimde yasak |
| LuxAlgo NW Smoothers | https://www.tradingview.com/script/amRCTgFw-Nadaraya-Watson-Smoothers-LuxAlgo/ | smoothing adayları |
| jdehorty Lorentzian Classification | https://www.tradingview.com/script/WhBzgfDu-Machine-Learning-Lorentzian-Classification/ | distance model, etiket olgunlaşması ve bağımsız OOS |
| TradingView Repainting | https://www.tradingview.com/pine-script-docs/concepts/repainting/ | geçmiş/canlı tutarlılık, pivot riski |
| TradingView Other timeframes | https://www.tradingview.com/pine-script-docs/concepts/other-timeframes-and-data/ | HTF confirmed data; Pine örneğinde offset + lookahead_on |
| TradingView Strategies | https://www.tradingview.com/pine-script-docs/concepts/strategies/ | broker emulator, bar magnifier ve fill varsayımları |
| TradingView Volume Footprint | https://www.tradingview.com/support/solutions/43000726164-volume-footprint-charts-a-complete-guide/ | hacim fiyat seviyeleri, yöntem/veri farkı |
| Bailey & López de Prado, DSR | https://doi.org/10.2139/ssrn.2460551 | çoklu deneme ve normal olmayan return düzeltmesi |
| Backtest overfitting yöntem karşılaştırması | https://doi.org/10.1016/j.knosys.2024.112477 | purged validation ve robustness araştırması |
| Deribit DVOL metodoloji | https://insights.deribit.com/exchange-updates/dvol-deribit-implied-volatility-index/ | kripto implied vol, fiyat yönü değil |
| Binance historical | https://github.com/binance/binance-public-data | checksum, tarihsel OHLCV/aggTrades, mevcut metrics kapsamı kontrolü |
| TradingView CRYPTOCAP | https://www.tradingview.com/blog/en/new-cryptocap-symbols-52377/ | ex-stable endeksler ve göreli rotasyon |

## 15. Uygulama sırası ve teslim koşulu

**Faz A:** mevcut kod envanteri, regresyon baseline, veri ve repaint audit, v2 hata maddeleri, schema migration plan. Checkpoint ve yedek. Önce bozuk veriyi düzelt.

**Faz B:** veri adapters, Binance archive, 2026 WS, as-of, feature registry, kalite UI. API smoke tests, history coverage. Gerçek veri yoksa bağımlı faz üretimde açılmaz.

**Faz C:** TempoClock, KernelFusion, UT Fusion, VectorTrend, Structure, Compression, alt panel bileşimleri. Her biri unit test + plot + legacy comparison; bağımsız kanıt graph.

**Faz D:** Regime Router, dört uzman, setup/trigger/TTL/veto, signal state machine, Firestore immutable events, live/replay, risk/paper ledger. Eşlik testleri.

**Faz E:** backtest fill ve event test, dataset manifest, baselines, nested WF + holdout, optimizer + calibration, acceptance UI. Önce gerçek veri ve test sonucunu üret, sonra onaylı profili yayınla. Yetersiz örneklemde araştırma modu.

**Faz F:** makro as-of kaynaklar, BTC/ALT/rotasyon, 24h/7d/30d ve altseason, coverage, makro ablation; mevcut kalibrasyonla yeni profil. Veri planı yetersizse panel açıkça sınırlı.

**Faz G:** UI, AI snapshot explainability, tüm sekmeler, migration, performans, full regression ve teslim.

Her faz sonunda tablo: dosya, değişiklik, test komutu, gerçek sonuç, veri kapsamı, kalan risk, önceki özellik etkisi. Son teslim: `CHANGELOG.md`, `docs/feature-inventory.md`, `docs/data-sources.md`, `docs/indicator-research.md`, `docs/backtest-methodology.md`, `docs/calibration-report.md`, `docs/known-limitations.md`, schema migration + export, test raporu. Çalıştırma komutlarını proje package.json'a göre ver. Fazı “tamamlandı” demeden build/gerçek smoke test. Yetkisiz bağlantı/ücretli servis/geri dönülmez migration için kullanıcı onayı al. İzinli veri veya backend erişimi yoksa engeli bildir, yapılabilir kısmı tamamla. Başarı oranını ölçmeden sonuç verme. Bu belgedeki algoritmaların araştırma adayları olduğunu açık tut.

**BAŞLAT:** Mevcut proje içindeki tüm dosyaları incele. İlk olarak eski yeteneklerin envanterini ve veri akışını çıkar. Yukarıdaki fazları sırayla, mevcut uygulamaya entegre ederek uygula. Yalnızca tasarım metni yazıp bırakma; erişilebilir kodda uygulanabilir değişiklikleri yap, test et ve sonuçlarını raporla. Ekteki v2 metnini geçmiş gereksinim referansı olarak kullan; v4'ün daha sıkı maddeleri üstün gelir (özellikle holdout, eksik veri, faz yürütme ve %70 doğrulama politikası).

---

## EK A — Kullanıcının orijinal v2 master promptu (eksiksiz kaynak referansı)

# NEXUS QE v2 — MASTER GELİŞTİRME PROMPTU

## 0. ROL, AMAÇ, ÇALIŞMA KURALI

Kıdemli bir kantitatif geliştirici, TypeScript mimarı ve finansal arayüz tasarımcısı olarak çalış. Mevcut NEXUS QE uygulamasını (Dashboard, Grafik, Tarayıcı, Kalibrasyon, Makro, Analiz, AI Analiz, Ayar) yeniden yazmadan, aşağıdaki fazlarla geliştir.

**Amaç:** Daha isabetli tepe/dip sinyali, dürüst ölçülen backtest ve doğrulanmış sinyallerde net **%70 ve üzeri kazanma oranı** hedefi.

**Bu hedef bir kabul kapısıdır, garanti değildir.** Örneklem dışı (OOS) veride sağlanamıyorsa sonucu "DOĞRULANMADI" olarak göster. Hedefi tutturmak için veri uydurma, geleceğe bakma, TP'yi aşırı küçültme, kötü işlemleri eleme veya test verisinde parametre ayarlama.

**Değişmez kurallar**
1. Mock, rastgele, sabit veya yer tutucu veri yok. Veri yoksa `null` döndür, arayüzde "VERİ YOK" ve nedenini göster. RSI için 50, skor için nötr değer gibi varsayılanlar yasak.
2. Repaint yok. Sinyal yalnızca **kapanmış mumda** kesinleşir. Açık mumdaki durum "ÖN UYARI" olarak ayrı gösterilir ve istatistiğe girmez.
3. Grafik, tarayıcı, backtest ve canlı defter **tek bir sinyal motorunu** kullanır.
4. Her faz sonunda dur; değişen dosyaları, test sonuçlarını ve açık sorunları raporla. Onaydan sonra sonraki faza geç.
5. Eksik kod, `TODO`, "geri kalanı aynı" ifadesi bırakma.
6. Dış API şemasını varsayma; güncel resmi dokümana göre doğrula, her yanıtı şema kontrolünden geçir.

---

## 1. FAZ 0 — MEVCUT HATALARIN DÜZELTİLMESİ

Ekranlarda görülen sorunlar. Önce kök nedeni bul, sonra düzelt.

| # | Gözlem | Gerekli düzeltme |
|---|---|---|
| 1 | 2 işlemle %100 başarı, PF 9.99, Max DD %0, Sharpe 2.88 | İşlem < 30 ise "YETERSİZ ÖRNEKLEM"; Sharpe ve PF gizlenir. Zarar yoksa PF "—" olur, 9.99'a kırpılmaz |
| 2 | 2 işlem In-Sample ve Out-of-Sample diye ayrı ayrı %100 | Her bölümün işlem sayısını göster; yetersizse oran gösterme |
| 3 | Havuz başarısı %68.4, OOS %38.9, 19 işlem, buna rağmen ayar sabitlenmiş | Bölüm 5'teki kabul kapısını geçmeyen ayar sabitlenemez; mevcut sabit ayarı "DOĞRULANMADI" yap |
| 4 | "20 Token" deniyor, 17 token raporlanıyor | Elenen tokenları nedenleriyle listele |
| 5 | BTC.D = 5801.00 | Bu bir dominans yüzdesi değil, BTCDOM vadeli endeks fiyatı. Adını "BTCDOM Endeksi" yap; gerçek BTC.D'yi Bölüm 6'daki kaynaktan al |
| 6 | Haftalık/aylık panelde RSI 50, D:— R:— ama "KESİN AŞAĞI %55" | Veri gelmeden hüküm üretme; 1W ve 1M mumlarını gerçekten yükle |
| 7 | %55–66 güvenle "KESİN YUKARI/AŞAĞI" | "KESİN" kelimesini tamamen kaldır; "Yukarı eğilim", "Aşağı eğilim", "Kararsız" kullan |
| 8 | DXY "YÜKSELİŞ" ama 7g −%0.21 | Trend tanımını (periyot, yöntem) göster; veri kaynağını ve son güncelleme zamanını yaz |
| 9 | RISK-OFF ile "DENGE/BEKLEME" aynı ekranda | Tek makro durum nesnesi; alt paneller ondan türesin, farklı ufuklar etiketlensin |
| 10 | Korelasyonlar farklı panellerde farklı anlamda | Fiyat seviyesi değil **log getiri** korelasyonu; çift, pencere ve örnek sayısını göster |
| 11 | "Makro Rejim Etkisi: −%100" | Formülü ve bileşenlerini göster; sınırları doğrula |
| 12 | Katman E, G, H, I (türev, balina, emir defteri, on-chain) ağırlıklı | Geçmiş verisi olmayan katman backtest skoruna giremez (Bölüm 4.1) |
| 13 | İşlem tablosunda yıl ve çıkış zamanı yok | Tam giriş/çıkış tarihi, süre, maliyet, çıkış nedeni ekle |
| 14 | Grafikte üst üste binen etiketler ve çok sayıda çizgi | Etiket çakışma çözücü; varsayılan katmanlar: Kernel Bandı, Adaptif UT, sinyal işaretleri, SL/TP |

---

## 2. FAZ 1 — VERİ KATMANI VE MOTOR MİMARİSİ

```
/engine   (saf, deterministik TypeScript; DOM ve ağ yok)
  data/  indicators/  signals/  backtest/  calibration/  macro/
/workers  (backtest ve optimizasyon Web Worker'da; ilerleme + iptal)
/server   (API anahtarları, vekil istekler, önbellek, hız sınırı, anlık görüntü arşivi)
```

- Binance USDⓈ-M klines: istek başına en fazla 1500 mum; `startTime` ile sayfalayarak çok yıllı geçmiş çek, IndexedDB'de önbellekle. Boşluk, tekrar ve kapanmamış mum kontrolü yap.
- Kline alanlarındaki **taker buy volume** ile her mum için gerçek delta: `delta = 2*takerBuyVol − volume`; `CVD = kümülatif delta`.
- Funding geçmişi: `/fapi/v1/fundingRate` (sayfalı, hız sınırına uy). Premium index klines da geçmiş özelliği olarak kullanılabilir.
- `openInterestHist` yalnızca son ~1 ayı, long/short ve taker oranı uçları son ~30 günü verir. Bugünden itibaren sunucuda arşivle.
- Emir defteri yalnızca anlıktır.
- 429/418 yanıtlarında geri çekil. Arayüzde her kaynağın durumunu göster: CANLI / GECİKMELİ / ESKİ / YOK.
- Çoklu zaman dilimi: 15m→1h,4h · 30m→2h,4h · 1h→4h,1d · 4h→1d,1w · 1d→1w,1M. Üst zaman diliminin yalnızca **o anda kapanmış** mumu kullanılır.

---

## 3. FAZ 2 — BİRLEŞİK İNDİKATÖRLER

Hepsi nedensel olmalı: t anındaki değer yalnızca ≤ t verisiyle hesaplanır. Tüm yüzdelikler ve z-skorlar kayan pencereyle üretilir.

### 3.1 NQ-Kernel (Adaptif Nadaraya-Watson Bandı)
- Uç nokta (endpoint) tahmini, Rational Quadratic çekirdek, i = 0..L (i mum geriye):
  `w_i = (1 + i² / (2·α·h²))^(−α)` · `ŷ_t = Σ w_i·src_{t−i} / Σ w_i`
- Verimlilik oranı: `ER = |C_t − C_{t−n}| / Σ|ΔC|`
- Adaptif genişlik: `h = hMin + (hMax − hMin)·(1 − ER)` (trendde hızlı, yatayda yumuşak)
- `σ = RMA(|src − ŷ|, n)`; bantlar `ŷ ± m1·σ`, `ŷ ± m2·σ`; esneme `z = (C − ŷ)/σ`
- Tüm seriyi yeniden çizen (repaint) NW yöntemi kullanılmaz.

### 3.2 NQ-Trail (Adaptif UT Bot)
- `loss = a·ATR(c)`; `a = aBase · (0.8 + 0.4·atrYüzdeliği)`, atrYüzdeliği ∈ [0,1]
- İz: fiyat ve önceki fiyat önceki izin üstündeyse `max(izÖnce, src − loss)`; ikisi de altındaysa `min(izÖnce, src + loss)`; aksi halde fiyat üstteyse `src − loss`, alttaysa `src + loss`
- Yön değişimi yalnızca kapanışla onaylanır.

### 3.3 NQ-Regime
- Girdiler: ER, ADX, ATR'ye bölünmüş kernel eğimi, Bollinger genişlik yüzdeliği
- Çıktı: `TREND_YUKARI | TREND_AŞAĞI | YATAY | SIKIŞMA | ŞOK`
- Trende karşı tepe/dip sinyali yalnızca daha yüksek eşik ve yapı kırılımı (CHoCH) ile kabul edilir. ŞOK rejiminde yeni sinyal yok.

### 3.4 NQ-Exhaustion (Tepe/Dip Tükenme Skoru, 0–100)
Tepe ve dip için ayrı, simetrik skor. Aynı aileden indikatörler tek oy sayılır.

| Aile | Puan | Dip tanımı (tepe simetriği) |
|---|---|---|
| Fiyat esnemesi | 25 | `clip((−z − 1)/1.5, 0, 1)` |
| Momentum | 20 | RSI ve WaveTrend yüzdeliklerinin ortalaması aşırı bölgede ve yukarı dönüyor. WT: esa=EMA(hlc3,10), d=EMA(|hlc3−esa|,10), wt1=EMA((hlc3−esa)/(0.015·d),21), wt2=SMA(wt1,4) |
| Uyumsuzluk | 20 | **Onaylanmış** pivotlarda fiyat daha düşük dip, momentum veya CVD daha yüksek dip. Sinyal zamanı pivot mumu değil onay mumudur |
| Akış / hacim | 20 | Hacim klimaksı + emilim: yüksek negatif delta, buna karşılık küçük fiyat ilerlemesi |
| Seviye ve reddedilme | 15 | Onaylı pivottan Anchored VWAP, HTF destek veya likidite süpürmesi + uzun fitil ve bant içine kapanış |

Türev düzeltmesi (±10, sonuç 0–100'e kırpılır): funding yüzdeliği aşırı kalabalık yönün tersindeyse artı, yönündeyse eksi. OI yalnızca geçmiş verisi olan aralıkta kullanılır.

### 3.5 İki aşamalı sinyal
1. **KURULUM:** Exhaustion ≥ eşik.
2. **TETİK:** N mum içinde en az biri: NQ-Trail dönüşü, banda geri kapanış, CHoCH.
3. **FİLTRE:** rejim, HTF yönü, makro kapı, minimum ödül/risk.
4. Tetik gelmezse kurulum iptal. Durumlar: `İZLE → HAZIR → AL/SAT → GEÇERSİZ`.
5. Her sinyal; aile puanlarını, geçen ve kalan filtreleri, SL/TP gerekçesini saklar.

### 3.6 İsteğe bağlı doğrulayıcı: Lorentzian kNN
- Mesafe: `d = Σ ln(1 + |x_i − y_i|)`; özellikler RSI, WaveTrend, CCI, ADX, kernel z.
- Komşular yalnızca etiketi t anında **sonuçlanmış** geçmiş mumlardan seçilir.
- Sadece OOS sonucunu iyileştirdiği ablasyon testiyle kanıtlanırsa açılır.

Her yeni bileşen için ablasyon raporu üret (açık/kapalı farkı: işlem sayısı, kazanma oranı, beklenti). Katkısı olmayanı kaldır.

---

## 4. FAZ 3 — BACKTEST MOTORU

### 4.1 Gerçekçilik
- Giriş: sinyal mumundan **sonraki mumun açılışı**.
- Aynı mumda hem SL hem TP görülürse alt zaman dilimiyle sırayı çöz; çözülemezse SL say.
- Maliyet: giriş ve çıkış için ayrı komisyon (ayarlanabilir), kayma ve gerçek funding. Boşlukla geçilen stop açılış fiyatından dolar.
- Aynı sembolde aynı anda tek pozisyon; portföyde toplam açık risk ve korelasyonlu pozisyon sınırı.
- Geçmişi olmayan veri (emir defteri, anlık balina vb.) backtest skoruna girmez; canlıda "bilgi katmanı" olarak ayrı gösterilir ve doğrulanmış güveni değiştirmez.

### 4.2 Etiketleme ve kazanç tanımı
- Üçlü bariyer: TP = k1·ATR, SL = k2·ATR (yapısal seviyeyle sınırlı), zaman bariyeri.
- **Kazanç:** maliyet sonrası net > +0.05R. Başabaş işlemler ayrı sayılır ve paydada kalır.
- TP1 mesafesi en az 0.8R. Kısmi kâr + başabaş varsa sonuç tüm pozisyonun ağırlıklı net R değeridir.
- Her raporda başabaş oranı göster: `p* = (1 + c) / (b + 1)` (b = ortalama kazanç R, kayıp 1R, c = maliyet R). Örnek: b=0.5, c=0.05 ise p*=%70; yani %70 kazanma oranı tek başına kâr demek değildir.

### 4.3 Doğrulama
- Kayan **walk-forward**: eğit → boşluk → test. Purge ≥ etiket ufku, ayrıca embargo.
- Son %20 veri **kilitli holdout**: optimizasyonda hiç kullanılmaz. Kaç kez bakıldığını kaydet; birden fazlaysa uyar.
- Sembol evreni test dönemi başındaki hacme göre seçilir (bugünün favorileri değil). "Rastgele 20 token" için seed kaydedilir. Delist yanlılığı raporda belirtilir.
- Kripto işlemleri zamanda kümelenir: güven aralığını haftalık **blok bootstrap** ile de hesapla.
- Denenen tüm konfigürasyon sayısını tut; **Deflated Sharpe Ratio** hesapla.

---

## 5. FAZ 4 — AKILLI KALİBRASYON

### 5.1 İki katmanlı model
- Birincil: Bölüm 3'teki kurallar yönü üretir.
- İkincil (**meta-labeling**): L2 düzenlemeli lojistik regresyon, sinyal anındaki özelliklerden `P(TP, SL'den önce)` tahmin eder. Her walk-forward penceresinde yalnızca eğitim verisiyle eğitilir ve kalibre edilir.
- Olasılık eşiği eğitim/doğrulama bölümünde seçilir. Eşik altı = BEKLE.
- Ekrandaki "Güven %" keyfi puan değil, bu **kalibre olasılık** olur; güvenilirlik tablosu (tahmin vs gerçekleşen) ve Brier skoru göster. Model yoksa "Skor" yaz, "Güven" yazma.

### 5.2 Optimizasyon
- Az parametre, dar ve anlamlı aralıklar; önce kaba arama, sonra yerel arama; seed'li ve tekrarlanabilir.
- Hedef: maliyet sonrası beklentinin alt güven sınırı; kısıt: kazanma oranı, düşüş, işlem sayısı.
- Tek zirve yerine **plato** seç: komşu parametreler (±%15) de kârlı olmalı.
- Zaman dilimi ve rejim bazında ayrı profil; örneklem yetersizse genel profile geri dön.

### 5.3 Kabul kapısı (hepsi OOS + holdout, havuzlanmış)

| Ölçüt | Eşik |
|---|---|
| İşlem sayısı | ≥ 100 |
| Net kazanma oranı | ≥ %70 |
| Wilson %95 alt sınırı | ≥ %60 |
| Net beklenti | ≥ +0.10R ve bootstrap alt sınırı > 0 |
| Profit Factor | ≥ 1.30 |
| Maksimum düşüş | ≤ %20 |
| IS − OOS başarı farkı | ≤ 10 puan |
| Pozitif beklentili sembol oranı | ≥ %60 |
| Deflated Sharpe olasılığı | ≥ 0.95 |

- Hepsi geçerse: **DOĞRULANDI** ve "Genel Olarak Sabitle" açılır.
- Aksi halde: **DOĞRULANMADI**, kalan ölçütler tek tek gösterilir. Eşikler arayüzden gevşetilip "doğrulandı" yapılamaz.
- Canlı defterde son 50 işlemin başarısı beklenen aralığın altına düşerse ayarı otomatik "İNCELEMEDE" yap.
- Her sabit ayar sürümlenir: parametreler, veri aralığı, semboller, seed, sonuçlar, tarih; geri alınabilir.

---

## 6. FAZ 5 — MAKRO REJİM MOTORU

### 6.1 Gerçek kaynaklar

| Veri | Kaynak | Not |
|---|---|---|
| BTC.D, USDT.D, OTHERS.D (anlık) | CoinGecko `/global` | OTHERS ≈ 100 − ilk 10 payı; "yaklaşık" etiketi. Ücretsiz planda tarihsel global piyasa değeri yok: günlük arşivle veya ücretli plan kullan |
| Stablecoin arzı (tarihsel) | DefiLlama `stablecoins.llama.fi/stablecoincharts/all` | 7g/30g değişim |
| Net likidite | FRED: WALCL − WTREGEN − RRPONTSYD | Birimleri seri meta verisinden okuyup eşitle |
| Reel faiz, geniş dolar, VIX, eğri, finansal koşullar | FRED: DFII10, DTWEXBGS, VIXCLS, T10Y2Y, NFCI | DTWEXBGS, DXY değildir; doğru adlandır |
| Duyarlılık | alternative.me `/fng/?limit=0` | Atıf zorunlu |
| BTC spot ETF net akışı | SoSoValue API | Anahtar gerekir; güncel dokümanı ve geçmiş sınırını doğrula |
| ETH/BTC, funding, premium | Binance | Genişlik ve kaldıraç göstergesi |

Anahtarlar yalnızca sunucuda tutulur. Atıf ve kullanım koşullarını Ayar ekranında göster.

### 6.2 Skor
- Dört blok: **Likidite, Dolar/Faiz, Kripto Rotasyonu, Kaldıraç/Duyarlılık**. Her biri kayan z-skor ve değişim hızı ile −100..+100.
- Geçmiş testte her veri **yayımlandığı tarihten itibaren** kullanılır (yayın gecikmesi; mümkünse ALFRED sürüm verisi). Geleceğe bakma yasak.
- Eksik blokta ağırlıkları yeniden dağıt ve "Veri kapsamı %" göster; kapsam < %70 ise makro hüküm verme.
- Makro tek başına sinyal üretmez: yön filtresi, eşik ayarı ve pozisyon boyutu çarpanı olarak çalışır. BTC ve altcoin için ayrı etki.
- Makronun katkısı ablasyonla ölçülür; OOS iyileşme yoksa yalnızca bilgi paneli olur.

---

## 7. FAZ 6 — ARAYÜZ

Premium, sade, yoğun veride okunaklı; açık ve siyah tema; Türkçe; masaüstü öncelikli ve duyarlı. Geniş ekranda içerik alanını genişlet.

- **Grafik:** tek net karar kartı (durum, olasılık, giriş, SL, TP, geçersizlik koşulu, lehte/aleyhte nedenler). Tepe/dip skoru alt panelde. Katman hazır ayarları: Sade, Tepe/Dip, Trend, Uzman. Ön uyarı ile kesin sinyal görsel olarak ayrı.
- **Tarayıcı:** aşama, olasılık, rejim, HTF uyumu, veri yaşı; sıralama ve filtre.
- **Kalibrasyon:** kabul kapısı kontrol listesi; IS/OOS/Holdout yan yana; güven aralıklı oranlar; walk-forward pencere grafiği; sermaye ve düşüş eğrisi; parametre ısı haritası; güvenilirlik grafiği; ablasyon tablosu; CSV/JSON dışa aktarma.
- **Makro:** blok skorları, her verinin kaynağı, tarihi ve yaşı; tek tutarlı rejim hükmü.
- **AI Analiz:** yalnızca motorun ürettiği sayıları yorumlar; sayı veya sinyal uyduramaz, motorun kararını değiştiremez.
- Alt bilgi: "Yatırım tavsiyesi değildir. Geçmiş performans gelecek sonucu garanti etmez."

---

## 8. KABUL TESTLERİ

1. **Nedensellik:** rastgele 200 t için, t'de kesilmiş veriyle hesaplanan indikatör ve sinyaller tam seriyle hesaplananla aynı.
2. **Eşlik:** grafik, tarayıcı ve backtest aynı mumda aynı sinyali verir.
3. **İndikatör:** RSI, ATR, ADX, EMA, UT Bot referans değerlerle 1e-8 toleransta.
4. **Dolum:** aynı mumda SL/TP, boşluk, komisyon, funding, kısmi kâr senaryoları.
5. **Sızıntı:** etiketler karıştırıldığında OOS üstünlüğü kaybolur.
6. **Veri hatası:** her API kapalıyken uygulama çalışır, sahte değer göstermez.
7. **Tekrarlanabilirlik:** aynı veri + seed = aynı sonuç.
8. Kodda sinyal veya veri üretiminde `Math.random` ve sabit yer tutucu bulunmaz.

---

## 9. BAŞLA

Önce mevcut kodu incele ve şunları raporla: dosya haritası, Bölüm 1'deki 14 sorunun kök nedeni, repaint/geleceğe bakma riski olan yerler, mock veya varsayılan veri kullanan yerler, faz planı. Ardından yalnızca **Faz 0**'ı uygula ve dur.
