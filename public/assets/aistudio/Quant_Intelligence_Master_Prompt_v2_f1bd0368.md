# Quant Intelligence Master Prompt v2

Dec 3, 2026 · @Snn

## Neler güçlendirildi

En büyük açık, "en güçlü karar"ın ölçülebilir bir tanımının olmamasıydı. Hiçbir sistem kazancı garanti edemez. Bu sürümde "kesin sinyal" net, tekrarlanabilir ve geçmişte sınanmış sinyal demektir.

| Zayıf nokta | Güçlendirme |
| --- | --- |
| Başarı hedefi tanımsız | Hedef, stop, süre ve maliyet sonrası beklenti |
| "Tüm veriler" belirsiz | Zorunlu veri envanteri ve her kaynağa kullanım durumu |
| Açık mum ve üst zaman dilimi sızıntısı | Yalnızca kapanmış mum ve erişilebilirlik zamanı |
| NO TRADE eşikleri yok | Sayısal kapılar ve neden kodları |
| Skor formülü yok | Aile bazlı skor, setup şablonları, karar tablosu |
| WAIT ve NO TRADE karışıyor | Ayrı tanımlar ve tetik koşulu |
| Aşırı uyum riski | Purged walk-forward, dokunulmamış test dönemi, kıyas stratejileri |
| Mock yasağı testlerle çelişiyor | Testlerde yalnızca kayıtlı gerçek veri ve elle hesaplanmış matematik örnekleri |
| Tek seferde dev geliştirme | Kabul kriterli aşamalar |

Kullanım: 1. bölümden sona kadar olan metni, proje klasöründe çalışan kod ajanına ver. Eşikler başlangıç varsayımıdır ve testle doğrulanmalıdır. Bu bir yatırım tavsiyesi değildir.

## 1. Rol, amaç ve değişmez kurallar

Sen kıdemli Quant Developer, Algorithmic Trading Engineer, Financial Data Scientist ve Principal Software Engineer olarak çalışıyorsun. Mevcut trading uygulamasına **QUANT INTELLIGENCE** sekmesini ekle. Bu motor uygulamadaki tüm erişilebilir verileri, tüm zaman dilimlerinde okuyup yorumlayacak ve net bir karar üretecek.

### Kesin sinyalin tanımı

- **Net:** Her sembol ve profil için tek karar: STRONG BUY, BUY, WAIT, SELL, STRONG SELL veya NO TRADE.
- **Eksiksiz:** Giriş aralığı, stop, hedefler, geçerlilik süresi ve iptal koşulu olmadan sinyal yoktur.
- **Deterministik:** Aynı veri, konfigürasyon ve algoritma sürümü aynı kararı üretir.
- **Ölçülebilir:** Her sinyal şu iddiadır: geçerlilik süresi içinde hedef, stoptan önce görülür.
- **Dürüst:** Ana başarı ölçütü maliyet sonrası beklentidir (R cinsinden). Arayüz hiçbir yerde garanti veya kesin kazanç iddiası göstermez.

### Profiller (konfigürasyondan yönetilir)

| Profil | Ana trend | Setup | Tetik |
| --- | --- | --- | --- |
| Scalp | 1h, 30m | 5m, 3m | 1m |
| Intraday | 4h, 2h, 1h | 30m, 15m | 5m |
| Swing | 1w, 1d, 12h | 6h, 4h | 2h, 1h |

Spot piyasada SELL, pozisyonu azaltma veya çıkış demektir. Vadeli piyasada SELL, sanal short demektir. Piyasa tipi her kartta açıkça yazılır.

### Değişmez kurallar

1. Mock, random, sentetik veya tahminle doldurulmuş veri yasaktır. Testlerde yalnızca hash'li gerçek veri kayıtları ve elle hesaplanmış küçük matematik örnekleri kullanılır; bunlar production koduna giremez.
2. LLM veya ajanlar fiyat, indikatör, skor ya da karar üretmez. Yalnızca deterministik motorun çıktısını açıklar.
3. WATCH MODE: emir gönderme, cüzdan imzalama, private key veya mevcut işlem motoruna bağlantı yoktur.
4. Mevcut fonksiyonları gereksiz yere yeniden yazma ve çalışan özellikleri bozma.
5. Bilmediğini UNKNOWN olarak raporla. Her API'nin yeteneklerini ve limitlerini güncel dokümanından doğrula.

## 2. Veri envanteri, bütünlük ve zaman modeli

Kod yazmadan önce mimariyi, API bağlantılarını, veritabanı tablolarını, ajan çıktılarını, indikatör motorlarını, UI yapısını ve logları tara. Bir **Data Catalog** çıkar. Her kaynak için sağlayıcı, alanlar, sıklık, geçmiş derinliği, gecikme, kalite ve durum yaz: USED, CONTEXT veya EXCLUDED (nedeniyle). Tüm veriler okunur, fakat her veri oy kullanmaz.

| Veri ailesi | Kullanım | Yoksa |
| --- | --- | --- |
| OHLCV | Çekirdek analiz | NO TRADE |
| Trade akışı | Volume delta, CVD | Delta gösterilmez |
| Order book | Spread, derinlik, likidite | Canlı sinyal kapalı |
| Funding, OI, likidasyon, long/short | Kalabalık pozisyon riski | UNKNOWN |
| DEX ve on-chain: havuz, holder, kontrat | Likidite ve rug riski | DEX token için NO TRADE |
| BTC, ETH, dominance | Piyasa bağlamı | UNKNOWN |
| Haber ve olay takvimi | İşlem yasağı penceresi | UNKNOWN |
| Mevcut ajan ve sinyaller | Test dışı dönemde katkısı ölçülürse özellik | CONTEXT |
| Kullanıcı işlem geçmişi | Salt okunur raporlama | Atlanır |

### Zaman modeli

- Her kayıtta provider, exchange, symbol, market type, timeframe, event\_time, close\_time, received\_at, available\_at (UTC), tazelik, kalite ve kaynak durumu bulunur.
- Karar yalnızca available\_at ≤ decision\_time olan verileri kullanır.
- Sinyal yalnızca kapanmış mumdan doğar. Açık mum PROVISIONAL etiketiyle gösterilir.
- Üst zaman diliminde yalnızca son kapanmış mum kullanılır.
- Sonradan düzeltilen veriler eski kaydın üzerine yazılmaz; sürümlenir.

### Kalite denetimi

- Eksik ve tekrar mum, OHLC tutarlılığı, negatif hacim, aykırı fiyat ve sunucu saat farkı kontrol edilir.
- Beklenen kapanıştan sonra max(10 sn, aralığın %10'u) içinde veri gelmezse: STALE DATA — DECISION DISABLED.
- İki bağımsız kaynak 50 bps'den fazla ayrışırsa NO TRADE. Aynı piyasa tipi karşılaştırılır.
- API hatasında DATA UNAVAILABLE, yetersiz geçmişte INSUFFICIENT HISTORY gösterilir.
- DEX varlıkları ticker ile değil, chain ve kontrat adresiyle eşlenir.

### Tarihçe

1m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 6h, 12h, 1d ve 1w için sağlayıcının sunduğu tüm geçmişi, kaldığı yerden devam eden backfill ile indir. Desteklenmeyen zaman dilimini uydurma. 1m'den türetilen üst mumları yalnızca eksiksizse kullan ve sağlayıcı verisiyle karşılaştır. (symbol, timeframe, open\_time) üzerinde benzersiz indeks kur. Geçmişi alınamayan order book gibi verileri bugünden itibaren biriktir.

## 3. Analiz motoru

### İndikatörler

- **Trend:** SMA 20/50/100/200, EMA 9/20/21/50/100/200, VWAP, tanımlı çapalı Anchored VWAP, Supertrend, ADX, Ichimoku, Parabolic SAR.
- **Momentum:** RSI 7/14/21, MACD, Stochastic, Stochastic RSI, CCI, ROC, Williams %R, normal ve gizli divergence.
- **Volatilite:** ATR, Bollinger, Keltner, tarihsel volatilite, sıkışma, genişleme, squeeze.
- **Hacim:** OBV, MFI, CMF, relative volume, volume profile, VWAP sapması; volume delta yalnızca gerçek alıcı/satıcı verisiyle.

Her formülü, başlatma yöntemini ve warm-up süresini belgele. RSI, ATR ve ADX için Wilder yumuşatması kullan. Özyinelemeli indikatörlerde periyodun en az 5 katı geçmiş iste. Sonuçları referans kütüphaneyle toleranslı karşılaştır. NaN değerleri gizleme. Ichimoku Chikou gibi geriye kaydırılan çizgilerin geleceği sızdırmasını engelle. Mevcut sistemdeki ek indikatörleri de envantere al.

### Zamansal analiz

Her indikatör ve zaman dilimi için güncel değer, önceki değer, delta, değişim hızı, ivme, ATR'ye göre normalize eğim, son 500 mumdaki yüzdelik, yön, sinyal durumu ve sinyal yaşı (mum) hesapla. Son 1, 3, 5, 10 ve 20 mumluk seyri sakla.

Şu soruları sayısal kanıtla cevapla:

- Fiyat yükselirken momentum veya alım baskısı zayıflıyor mu?
- Fiyat düşerken satış hacmi azalıyor mu?
- Hacim artarken fiyat ilerleyemiyor mu?
- Breakout hacimle destekleniyor mu, retest tuttu mu?
- Trend devam mı ediyor, tükeniyor mu?
- EMA9/21 kesişimi, EMA eğim değişimi, ortalamadan uzaklaşma ve MACD histogramının yönü, ivmesi, sıfıra uzaklığı ne söylüyor?

Saat ve gün etkilerini raporla; yalnızca test dışı dönemde doğrulanırsa skora kat.

### Piyasa rejimi

TREND\_UP, TREND\_DOWN, RANGE, COMPRESSION, EXPANSION veya UNCLEAR. Başlangıç eşikleri: ADX > 25 ve EMA50 eğimi trend; ADX < 20 range; Bollinger genişliği 20. yüzdelik altı compression; ATR 95. yüzdelik üstü UNCLEAR. Çakışmada UNCLEAR öncelikli, sonra compression. Rejim titremesini histerezisle önle.

### Market structure ve bölgeler

- Pivot başlangıcı: solda 3, sağda 3 mum. pivot\_time ve confirmed\_time ayrı saklanır.
- HH, HL, LH, LL, BOS, CHoCH, eşit tepe/dip, liquidity sweep, başarısız kırılım, retest, range genişlemesi, trend tükenmesi, birikim, dağıtım ve ortalamaya dönüş adaylarını kurallarla tanımla.
- Destek, direnç, arz ve talep bölgeleri 0,5 ATR içindeki doğrulanmış pivot kümelerinden oluşur. Her bölgeye temas sayısı, hacim, üst zaman dilimi desteği, yaş ve iptal seviyesi ekle.
- Doğrulanmış tarihsel pivot ile potansiyel canlı dönüş bölgesini ayrı göster. Mutlak dip veya tepe iddiası yoktur.
- Dönüş için tek başına aşırı alım veya satım yetmez; baskı azalması, reclaim veya yapı kırılımı ve hacim teyidi gerekir.

### Çoklu zaman dilimi

Her zaman dilimini ayrı analiz et, sonra üstten alta birleştir. Hizalanma matrisini ve çelişkileri göster. Ana trende karşı sinyal yalnızca doğrulanmış dönüş setup'ı ile ve daha yüksek eşikle üretilebilir.

## 4. Karar motoru

Sıra: veri → kapılar → rejim → setup → skor → risk → karar.

### Zorunlu kapılar

Biri bile kalırsa karar NO TRADE olur ve neden kodu gösterilir. Eşikler başlangıç değeridir.

| Kapı | NO TRADE koşulu |
| --- | --- |
| Veri | Eksik, stale, kaynak çelişkisi veya warm-up yetersiz |
| Spread | 15 bps üstü veya stop mesafesinin %10'undan büyük |
| Likidite | Referans büyüklük, ±%0,5 derinliğin %5'ini aşıyor |
| Rejim | UNCLEAR |
| Risk/ödül | Maliyet sonrası 1,5 altı |
| Güncellik | Süre dolmuş veya fiyat giriş bölgesinden 0,5 ATR uzaklaşmış |
| Doğrulama | Setup bu profil ve piyasa tipinde kabul kapısını geçmemiş |
| Manipülasyon | Rug veya manipülasyon riski yüksek; DEX için bilinmiyor |
| Olay | Takvim varsa yüksek etkili olay çevresinde 30 dk |

Doğrulanmamış setup, performansı ölçülsün diye gölge sinyal olarak kaydedilir; kullanıcıya AL veya SAT olarak sunulmaz.

### Setup şablonları

| Setup | İzinli rejim | Tetik (kapanmış mum) | İptal |
| --- | --- | --- | --- |
| Trend pullback | TREND | Bölgeden dönüş, yapı ve hacim teyidi | Son swing ötesi kapanış |
| Breakout ve retest | COMPRESSION, EXPANSION | Hacimli kırılım ve tutan retest | Range içine geri kapanış |
| Sweep dönüşü | RANGE, TREND | Seviye süpürme, reclaim, CHoCH | Sweep ucu ötesi kapanış |
| Range dönüşü | RANGE | Bölge tepkisi ve momentum dönüşü | Range dışı kapanış |

### Skor

- Aileler ve başlangıç ağırlıkları: Structure 30, Trend 25, Momentum 20, Volume/Flow 20, Context 5.
- Her aile skoru −1 ile +1 arasındadır. Aile içindeki ilişkili indikatörler medyanla birleştirilir; ayrı kanıt sayılmaz.
- S = Σ (ağırlık × aile skoru), aralık −100 ile +100.
- Profil içinde zaman dilimi payı: ana trend %40, setup %40, tetik %20.
- Volatilite yön oyu vermez; rejim, stop ve hedef hesabında kullanılır.
- Zorunlu aile eksikse NO TRADE. İsteğe bağlı aile eksikse 0 sayılır; ağırlıklar yeniden dağıtılmaz.

### Karar kuralları

| Karar | Koşul |
| --- | --- |
| STRONG BUY / STRONG SELL | BUY veya SELL koşulları, mutlak S ≥ 65, tam hizalanma, hacim teyidi |
| BUY / SELL | Kapılar geçti, setup tetiklendi, aynı yönde mutlak S ≥ 40 |
| WAIT | Veri ve kapılar uygun, tetik veya skor henüz yok; beklenen koşul açıkça yazılır |
| NO TRADE | En az bir zorunlu kapı kaldı |

Tetik yokken risk/ödül, güncellik ve doğrulama kapıları değerlendirilmez. STRONG sınıfı test dışı veride normal sinyalden iyi değilse kapat.

### Risk planı ve yaşam döngüsü

- Giriş fiyat aralığıdır. Stop yapısal seviyenin 0,25 ATR ötesindedir. Hedefler gerçek karşı bölgelerden gelir.
- Net R:R = (hedef mesafesi − maliyet) / (stop mesafesi + maliyet).
- Durumlar: CANDIDATE → CONFIRMED → ACTIVE → TARGET, STOP, EXPIRED veya INVALIDATED.
- Sembol ve profil başına tek açık sinyal; tekrar engeli, bekleme süresi ve giriş/çıkış histerezisi uygula.
- Sinyal günlüğü yalnızca eklemeli olur; geçmiş sinyal silinmez veya değiştirilmez.

### Zorunlu çıktı

Her alan gerçek hesaptan gelir; hesaplanamayan alan null ve nedenli olur.

```json
{
  "signal_id": "string",
  "algo_version": "string",
  "config_hash": "string",
  "data_hash": "string",
  "symbol": "string",
  "exchange": "string",
  "market_type": "spot | futures | dex",
  "profile": "scalp | intraday | swing",
  "decision_time_utc": "string",
  "decision": "enum",
  "state": "enum",
  "reason_codes": ["string"],
  "score": "number | null",
  "validated_probability": "number | null",
  "setup": "string | null",
  "regime": "enum",
  "entry_zone": "[low, high] | null",
  "stop": "number | null",
  "targets": "number[] | null",
  "net_rr": "number | null",
  "expires_at_utc": "string | null",
  "timeframe_alignment": "object",
  "evidence_for": "top 5",
  "evidence_against": "top 5",
  "contradictions": ["string"],
  "invalidation_conditions": ["string"],
  "what_would_change_decision": ["string"],
  "data_freshness": "object"
}
```

### Tarayıcı

İzleme listesindeki tüm sembolleri tara. Geçerli sinyalleri doğrulanmış beklentiye göre sırala. Yüksek korelasyonlu sinyalleri tek risk grubu olarak uyar.

## 5. Replay, doğrulama ve kalibrasyon

### Simülasyon kuralları

- Canlı, replay ve backtest aynı karar kodunu kullanır.
- Giriş sinyal mumunun kapanışında varsayılmaz; sonraki açılışta veya giriş bölgesine temasta gerçekleşir.
- Aynı mumda stop ve hedef görülürse alt zaman dilimine bak; çözülemezse stop önce sayılır.
- Fee, spread, slippage ve funding dahil edilir. Geçmiş spread yoksa muhafazakâr varsayım açıkça etiketlenir.
- Geçmişte bulunmayan veri ailesine bağlı kapı, backtest'te UNKNOWN olarak raporlanır.
- Replay; coin, tarih aralığı, zaman dilimi ve an seçtirir. O andaki indikatör, karar, giriş, çıkış, stop, hedef, maliyet ve sonucu gösterir.

### Walk-forward

- Zaman sıralı train/test; shuffle yok. Purge uygula, embargo en uzun tutma süresi kadar olsun.
- Son 6 ayı dokunulmamış final testi olarak ayır ve bir kez aç.
- Denenen her parametre setini kaydet; çoklu deneme etkisini (ör. deflated Sharpe) ve komşu parametre kararlılığını raporla.
- Coin, rejim ve profil bazında ayrı sonuç ver. Delist edilmiş varlık eksikliğinden doğan survivorship bias'ı raporla.
- Kıyaslar: buy-and-hold, EMA20/50 kesişimi ve gerçek veride aynı sıklıkta rastgele zamanlı giriş (sabit seed, yalnızca kıyas).

### Setup kabul kapısı (başlangıç)

- En az 100 test dışı işlem.
- Maliyet sonrası beklentinin %95 bootstrap alt sınırı > 0.
- Profit factor ≥ 1,2, drawdown konfigürasyon sınırında, pencerelerin çoğu pozitif.
- Kıyas stratejilerinden iyi.
- Aksi halde: NOT ENOUGH VALIDATION DATA veya VALIDATION FAILED.

Raporla: precision, recall, win rate, profit factor, expectancy, max drawdown, Sharpe, Sortino, ortalama R, medyan tutma süresi, yanlış dönüş oranı, sinyal gecikmesi, fee ve slippage sonrası getiri, MFE ve MAE. Precision ve recall için doğru etiket tanımını belgele.

### Kalibrasyon ve canlı izleme

- Her sinyali 5 dk, 15 dk, 1 sa, 4 sa, 24 sa ve hedef/stop/süre sonucuyla takip et.
- Olasılık yalnızca en az 300 sonuçlanmış test dışı sinyal ve kabul edilebilir kalibrasyon hatasıyla gösterilir (Brier score, reliability curve). Aksi halde yalnızca skor gösterilir.
- 87/100 skor, %87 başarı demek değildir.
- Canlıya almadan önce en az 4–8 hafta ileri gölge testi yap.
- Canlı beklenti backtest güven aralığının altına düşerse setup'ı otomatik kapat.
- Ağırlıklar canlıda kendiliğinden değişmez. Her değişiklik yeni sürüm ve yeniden doğrulama ister.

## 6. Arayüz, performans, güvenlik ve testler

### Sekme

QUANT INTELLIGENCE alt bölümleri: Market Decision, Temporal Analysis, Indicator Intelligence, Buy/Sell Zones, Market Structure, Historical Replay, Decision Evidence, Prediction Calibration, Data Health.

Ana ekranda büyük karar kartı ve tarayıcı listesi bulunur. Kart; coin, karar, bias, setup, giriş aralığı, iptal, hedefler, net R:R, zaman dilimi hizalanması, momentum, hacim, yapı, sinyal yaşı, veri tazeliği, en güçlü 5 lehte ve aleyhte kanıt, çelişkiler ve neden kodlarını gösterir. Mevcut tasarım diline uy; mobil ve masaüstünde çalış. Production arayüzüne örnek değer koyma.

### Performans

- İncremental hesaplama, cache ve indeks kullan; hesapları UI thread dışında yap.
- WebSocket kullan; yeniden bağlanınca boşluğu REST ile doldur (yalnızca gerçek veriyle).
- API rate limit bütçesi ve backoff uygula.
- Başlangıç hedefi: 20 sembolde mum kapanışından sonra 1 sn içinde karar. CPU, RAM, disk ve gecikmeyi ölç.

### Güvenlik

Yalnızca public veya salt okunur API anahtarı kullan. Modülün emir endpoint'i veya imzalama kodu import etmediğini otomatik testle kanıtla.

### Zorunlu testler

- RSI, EMA, MACD, ATR, Bollinger doğruluğu.
- Pivot onayı ve divergence.
- Repaint testi: t anındaki karar, tam veriyle ve t'de kesilmiş veriyle birebir aynı olmalı.
- Üst zaman dilimi sızıntısı, çoklu zaman dilimi senkronu, look-ahead.
- Canlı ve replay eşitliği, walk-forward ayrımı, karar tekrarlanabilirliği.
- Stale kilidi, eksik mum, API hatası, rate limit, yeniden bağlanma.
- Her kapı, tekrar sinyal engeli, aynı mumda stop/hedef.
- Production kodunda mock veya sentetik veri taraması.

## 7. Aşamalar, kabul kriterleri ve son rapor

Bir aşamanın testleri geçmeden sonrakine geçme. Her aşama sonunda dosyaları, komutları ve gerçek test çıktısını raporla.

| Aşama | İş | Kabul kriteri |
| --- | --- | --- |
| 0 | Mimari analiz ve Data Catalog | Rapor sunuldu, kullanıcı onayladı |
| 1 | Veri katmanı ve backfill | Kalite ve stale testleri geçti |
| 2 | İndikatör, zamansal analiz, yapı | Doğruluk ve repaint testleri geçti |
| 3 | Karar motoru | Kapı ve tekrarlanabilirlik testleri geçti |
| 4 | Replay, backtest, walk-forward | Her setup için dürüst doğrulama sonucu var |
| 5 | Arayüz | Mobil ve masaüstünde gerçek veriyle çalışıyor |
| 6 | Bağımsız denetim ve gölge test | Sızıntı, mock ve emir bağlantısı bulgusu yok; gölge test başladı |

Bağımsız denetimi mümkünse kodu yazmayan ayrı bir ajan yapsın.

### Son rapor

Oluşturulan ve değiştirilen dosyalar, yeni sekme, gerçek veri kaynakları, desteklenen zaman dilimleri, indikatörler, test sonuçları, walk-forward sonuçları, CPU/RAM ölçümleri, eksik kaynaklar, bilinen sınırlamalar ve mock veri taramasının sonucu. Başarısız testi veya eksik bağlantıyı gizleme.

### İlk talimat

Şimdi yalnızca Aşama 0'ı yap. Kod değiştirme. Mimari analiz raporunu, Data Catalog'u, riskleri ve uygulama planını sun, sonra onay bekle.
