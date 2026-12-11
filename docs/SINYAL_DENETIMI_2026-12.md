# Sinyal Güvenilirliği Denetimi — Aralık 2026

Bu belge AL/SAT sinyallerinin, kalibrasyonun ve AI içeriklerinin gerçek Binance verisiyle yapılan
denetimini ve bu dalda yapılan düzeltmeleri özetler. Hiçbir sayı uydurulmamıştır; hepsi
`scripts/sinyal-denetimi/` altındaki betiklerle yeniden üretilebilir.

## Veri ve yöntem

- **Veri:** Binance resmi spot kline arşivi (data.binance.vision), BTC, ETH, SOL, BNB, XRP, DOGE /
  USDT; 1s ve 4s; Ocak 2025 – Kasım 2026 (coin başına 16.776 saatlik, 4.194 dört saatlik mum).
- **Kurallar:** yalnız kapanmış mum, giriş sonraki mumun açılışında, aynı mumda stop önce sayılır,
  stopun ötesinde açılan mumda dolum açılıştan, gidiş-dönüş maliyet %0,10, sonuçlar net R.
- **Parametre ayarı yok:** ölçümler uygulamanın varsayılan ayarlarıyla yapıldı; hiçbir eşik
  kazanma oranına göre ayarlanmadı.
- `ci95` = ortalama R için %95 güven aralığı (normal yaklaşım).

## Bulgular

### 1. Ana motor (`evaluateSignalEngine`) — bar bar yeniden oynatma

4 coin (BTC, ETH, SOL, XRP) × son 3.000 saat (Temmuz–Kasım 2026), her kapanmış mumda motor yeniden
çalıştırıldı, işlem planındaki stop / TP2 ile 48 mum zaman bariyeri kullanıldı.

| Sınıf | İşlem | Kazanma | Net beklenti | %95 GA |
|---|---|---|---|---|
| AL / SAT / GÜÇLÜ (aksiyon) | 284 | %49,3 | **+0,19R** | +0,05 … +0,34 |
| — yalnız SAT | 168 | %52,4 | +0,26R | +0,07 … +0,46 |
| — yalnız AL | 116 | %44,8 | +0,09R | −0,14 … +0,32 |
| ERKEN AL / ERKEN SAT | 633 | %40,9 | −0,03R | −0,13 … +0,07 |
| GÜÇLÜ AL / GÜÇLÜ SAT | 47 | %38,3 | −0,08R | −0,41 … +0,26 |
| Düz AL / SAT | 237 | %51,5 | +0,25R | +0,08 … +0,41 |

Yorum:
- Aksiyon sinyalleri bu dönemde maliyet sonrası **pozitif**, ama getirinin büyük kısmı Kasım 2026'dan
  geliyor (Kasım +0,52R; Temmuz–Ekim toplamı yaklaşık +0,08R). Tek bir 5 aylık dönem; kalıcı bir
  avantaj olduğu kanıtlanmış değil.
- **ERKEN** sinyallerinin beklentisi sıfır civarında: işlem sinyali olarak kullanılmamalı.
- **"Güven" puanı sonuçları sıralamıyor:** güven ≥80 olanlar (+0,17R) 70–79 olanlardan (+0,25R)
  daha iyi değil; "GÜÇLÜ" sınıfı düz AL/SAT'tan iyi değil. Bu puan bir olasılık değil, kural
  puanıdır; ekranda "%" ile gösterilmesi yanıltıcı olabilir.
- **"Minimum R:R ≥ 1.5" kapısı hiçbir zaman çalışmıyor:** `buildTradePlan` TP2'yi en az 1,65R'ye
  koyduğu için hesaplanan R:R, plan üretilen 10.765 barın %98'inde tam 1,65. Yapısal engele (en yakın direnç /
  destek) göre R:R hesaplanınca, engeli 1,5R'den yakın olan sinyaller (n=250, +0,21R) diğerlerinden
  (n=34, +0,08R) kötü değil. Kapıyı gerçekten çalıştırmak sinyallerin %88'ini kesip sonucu
  iyileştirmeyeceği için **sinyal davranışı değiştirilmedi**; yalnızca bu raporda belgelendi.

### 2. Kalibre konfluans motoru (Kalibrasyon ekranındaki backtest)

6 coin × 1s/4s, tüm dönem, varsayılan ayarlar (808 işlem): havuzlanmış net beklenti **−0,07R**.
12 testin 10'unda beklenti negatif. Kazanma oranları %55–70 görünse de TP1 0,62R'de kısmi kâr
alındığı için yüksek kazanma oranı kâra dönüşmüyor.

### 3. Walk-forward optimizer — aşırı uyum

Eski optimizer 784 ayar kombinasyonunu **tüm veri üzerinde**, kazanma oranı ve test (OOS) kazanma
oranı ile puanlıyordu; yani "test" dönemi seçimde kullanılıyordu ve rapor edilen OOS sayısı artık
bağımsız değildi. Ölçüm: optimizer ilk %65'te çalıştırıldı, seçilen ayar hiç görülmemiş son %35'te
test edildi (12 coin/zaman dilimi, 306 işlem):

| | Ayrılmış dönem net beklenti |
|---|---|
| Eski optimizer'ın seçtiği ayar | −0,01R |
| Yeni optimizer'ın seçtiği ayar | −0,04R |
| Varsayılan ayar | −0,02R |

Hiçbir optimizer varsayılanı anlamlı biçimde geçmiyor (fark gürültü düzeyinde). Eski optimizer
BTC 4s için "%90 kazanma, +0,57R" raporladı; aynı ayar ayrılmış dönemde −0,18R verdi. Yeni
optimizer daha iyi ayar **bulmuyor**; farkı, raporladığı test sonucunun artık dürüst olması.

### 4. K1–K5 birleşik sinyal

Öncül (ölçülmemiş) ağırlıklarla, 6 coin, tüm dönem:

| Öncü kombo (1s) | İşlem | Net beklenti |
|---|---|---|
| K5 | 3.037 | −0,11R (2025: −0,09, 2026: −0,13) |
| K3 | 143 | −0,14R (iki yılda da negatif) |
| K4 | 152 | −0,13R |
| K1 | 706 | +0,02R |

Birleşik sinyalin işlemlerinin %75'ini, kanıt düzeyi spesifikasyonda "çok düşük" olan K5 tek başına
açıyordu.

| Birleşik sinyal | Önce | Sonra (K3/K5 ölçülmeden öncü olamaz) |
|---|---|---|
| 1s | 4.043 işlem, −0,09R | 1.485 işlem, −0,05R |
| 4s | 1.015 işlem, −0,01R | 396 işlem, **+0,12R** |

1s birleşik sinyal düzeltmeden sonra da maliyet sonrası negatif; 4s pozitif ama örneklem küçük.

### 5. AI içerikleri

- **AI Derin Analiz** (`/api/gemini/deep-analysis`): model `overallVerdict` ve `confidenceScore`'u
  serbestçe üretiyor, motor NÖTR iken "GÜÇLÜ AL" gösterebiliyor, yönü çevirebiliyor ve uydurma bir
  "Güven %" yazabiliyordu. Komutan ve V3/V4 akışlarındaki "yalnız düşürme" kuralı burada yoktu.
- **Komutan anlatısı:** yön / veto denetimi vardı, ama modelin yazdığı fiyat seviyeleri hiç
  denetlenmiyordu; kalibrasyonsuz olasılık iddiası yalnızca "%72 olasılık" biçiminde yakalanıyordu
  ("olasılığı %72", "başarı oranı %80" kaçıyordu).
- Sağlam olanlar: AI hiçbir akışta işlem kararını kendisi vermiyor; deterministik motor karar
  veriyor, şema doğrulaması ve veto/yön çakışması reddi çalışıyor; anahtar yoksa deterministik
  anlatıya düşülüyor.

### 6. Sağlam bulunanlar

- Kapanmış mum kuralı: ana motor değerlendirmeyi son kapanmış muma kesiyor; K1–K5 sıfır repaint
  testleri geçiyor.
- Backtest girişi sonraki açılışta, aynı mumda stop önce, maliyet düşülüyor, IS/OOS ayrımı purge ile
  yapılıyor, <30 işlem "yetersiz örneklem" olarak işaretleniyor.
- Kalibre olasılık, model taban oranı geçemezse gösterilmiyor (bu kapı vardı; ancak aşağıdaki hata
  yüzünden fiilen hep açılıyordu).

## Yapılan düzeltmeler

1. **Optimizer seçimi yalnız eğitim döneminde** (`src/engine/backtest.ts`):
   `optimizeWeightsWalkForward`, `optimizeGlobalAcrossTokens` ve 20 token eğitimi
   (`optimizeIterativeMultiTfAcrossTokens`) artık yalnız purge öncesi kapanan işlemlerin
   **net beklentisine** (küçük örneklem için 0'a doğru büzülmüş) göre seçiyor. Kazanma oranı ve %70
   bonusları kaldırıldı; test dönemi seçimde kullanılmıyor; eğitimde 10 işlemden azı seçilemez.
   Kalibrasyon ekranındaki AI ↔ walk-forward karşılaştırması da kazanma oranı yerine net beklentiyle
   yapılıyor ve mesajlar net R ile test dönemini ayrı söylüyor.
2. **Platt kalibrasyonu holdout ile** (`src/engine/adaptiveV3/probabilityModel.ts`): eskiden Brier
   skoru modelin eğitildiği verinin üzerinde ölçülüyordu; iki parametreli bir uyum kendi verisinde
   taban oranı hep biraz geçtiği için "kalibre" bayrağı anlamsızdı. Şimdi zaman sıralı ilk %70'te
   eğitiliyor, son %30'ta ölçülüyor; holdout en az 12 örnek ve +0,02 Brier becerisi yoksa model
   güvenilmez. Bu alanı taşımayan eski kayıtlı modeller yeniden eğitilene kadar kalibre sayılmaz.
   Canlı sinyal kayıtları artık iki kez sayılmıyor (sahte büyük örneklem ve dar güven aralığı
   üretiyordu) ve örnekler zaman sırasına konuyor (eskiden en yeni 40 işlem ters sırayla gidiyordu).
3. **Backtest stop dolumu**: stopun ötesinde açılan mum artık açılış fiyatından doluyor (eskiden stop
   fiyatından, iyimser). Etki: kalibre konfluans havuz beklentisi −0,062R → −0,071R.
4. **AI derin analizde yalnız düşürme**: karar en fazla motor kararı kadar güçlü olabilir, yön
   çevrilemez, ERKEN/NÖTR → BEKLE, skeptic veto → BEKLE. `confidenceScore` motorun puanı; modelin
   ürettiği sayı kullanılmıyor. Prompt da bu kurallara göre güncellendi.
5. **Uydurma sayı denetimi** (`server/intelligence/numericGrounding.ts`): AI metnindeki fiyat benzeri
   her sayı (başında $ olan ya da yüzde olmayan >100 değer) modele verilen veride ±%0,6 içinde
   bulunmalı. Komutan anlatısında bulunmazsa anlatı reddedilip deterministik anlatı gösteriliyor;
   derin analizde rapora "Doğrulanamayan sayı" uyarısı ekleniyor. Kalibrasyonsuz olasılık iddiası
   denetimi her iki sıralamayı ve "başarı / isabet / chance" kalıplarını yakalıyor.
6. **K3 ve K5 ölçülmeden işlem açamaz** (`src/combos/fusionEngine.ts`): Katkı Matrisi zaman dilimini
   ölçmeden K3 ve K5 birleşik sinyalde destek/karşı oy verebilir ama tek başına AL/SAT açamaz.
   Katkı ölçümü "KATKI_VAR" derse yeniden açabilir.

Testler: `npm run test:calibration` → 36/36 (6 yeni test).

## Değiştirilmeyenler ve açık kalanlar

- Ana motorun AL/SAT mantığı, eşikleri ve göstergeleri değiştirilmedi (ölçüm pozitif çıktı ve kanıtlı
  bir hata yok). "Güven" puanının olasılık gibi "%" ile gösterilmesi ve "GÜÇLÜ" sınıfı veriyle
  desteklenmiyor; bunlar etiket / tasarım kararı olarak kullanıcıya bırakıldı.
- Doğrulama kapısındaki "kazanma oranı ≥ %70" ölçütü duruyor (artık hiçbir optimizer bunu
  kovalamıyor).
- Türev, on-chain ve makro katmanları geçmiş seri olmadan test edilemedi; yeniden oynatma bu
  katmanlar olmadan yapıldı.
- 1s birleşik K1–K5 sinyali maliyet sonrası hâlâ negatif.

## Yeniden üretme

```bash
BINANCE_DATA=/tmp/bdata bash scripts/sinyal-denetimi/indir.sh
mkdir -p /tmp/denetim
npx tsx scripts/sinyal-denetimi/legacy.ts default BTCUSDT ETHUSDT SOLUSDT BNBUSDT XRPUSDT DOGEUSDT
npx tsx scripts/sinyal-denetimi/legacy.ts overfit BTCUSDT ETHUSDT SOLUSDT   # yavaş
COMBO4H=1 npx tsx scripts/sinyal-denetimi/legacy.ts combo BTCUSDT ETHUSDT SOLUSDT BNBUSDT XRPUSDT DOGEUSDT
for s in BTCUSDT ETHUSDT SOLUSDT XRPUSDT; do npx tsx scripts/sinyal-denetimi/live.ts $s 3000 base; done   # ~30 dk / coin
npx tsx scripts/sinyal-denetimi/analyze_live.ts base BTCUSDT ETHUSDT SOLUSDT XRPUSDT
```
