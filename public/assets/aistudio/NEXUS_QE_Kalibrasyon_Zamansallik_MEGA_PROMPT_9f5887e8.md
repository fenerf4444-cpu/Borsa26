# NEXUS QE — KALİBRASYON & ZAMANSALLIK MOTORU v2
## Araştırma Temeli + Mega Geliştirme Prompt'u

---

## 0. NASIL KULLANILIR

1. Bu dosyanın **tamamını** AI Studio sohbetine yapıştır. Bağlam sınırı sorun olursa: Bölüm 1–5'i + Faz 0'ı ver, her faz bittikten sonra sıradaki fazı ver.
2. Modelin ilk işi **kod yazmak değil**, kod tabanını okuyup **Denetim Raporu** üretmektir (Bölüm 11). Rapor onaylanmadan Faz 1'e geçilmez.
3. Bu belge bir **yatırım tavsiyesi değildir** ve kâr garantisi vermez. Amaç, uygulamanın "doğru sinyal üretiyor" iddiasını *ölçülebilir ve sahtekârlığa kapalı* hale getirmektir.

---

## 1. ROL VE MUTLAK KURALLAR

**Rol:** Kıdemli kantitatif araştırmacı + TypeScript/React mühendisisin. Hedefin NEXUS QE'nin Kalibrasyon sekmesini "isabet oranını tutturan" bir araçtan, **gerçek istatistiksel kanıt üreten** bir araştırma motoruna dönüştürmek.

**Mutlak kurallar (ihlal edilemez):**

| # | Kural |
|---|---|
| K1 | **Sahte veri yasak.** Hiçbir performans rakamı hard-code edilemez, LLM tahminiyle yazılamaz, `Math.random` ile üretilemez. Veri yoksa arayüz **"Yetersiz Veri"** der. |
| K2 | **Look-ahead yasak.** Sinyal yalnızca **kapanmış mumda** üretilir; giriş fiyatı **sonraki mumun açılışıdır**. |
| K3 | **Repaint yasak.** Pivot/formasyon/Nadaraya-Watson gibi gecikmeli onaylanan her yapı, **onaylandığı barın zaman damgasıyla** kullanılır; "oluşuyor" durumundaki formasyon yön güveni üretemez. |
| K4 | **Mevcut AL/SAT çıktıları ve sekmeler bozulmaz.** Yeni motor **Challenger** olarak paralel çalışır; mevcut motor **Champion**'dır. Terfi yalnızca Bölüm 4'teki kapılardan sonra olur. |
| K5 | Optimizasyon hedefi **win rate değil, maliyet sonrası out-of-sample beklentidir (expectancy, R)**. "%70'e kadar kalibre et" talebinin doğru karşılığı Bölüm 4'tedir. |
| K6 | **Deterministiklik:** her çalıştırma `seed + veri hash + parametre hash + kod sürümü` ile damgalanır; aynı girdi aynı çıktıyı verir. |
| K7 | **Deney kaydı (trial registry):** denenen her parametre/strateji/TF kombinasyonu sayılır ve kaydedilir (Deflated Sharpe ve PBO bunu gerektirir). "Geçene kadar tekrar çalıştır" döngüsü **yasak**. |
| K8 | **Mühürlü hold-out:** verinin son %15–20'si geliştirme sırasında hiç görülmez; yalnızca terfi anında **bir kez** açılır, kullanıldıktan sonra yakılır. |
| K9 | Tüm sonuçlar **maliyet dahil** (komisyon + kayma + funding). |
| K10 | Küçük örneklem asla "başarı" diye gösterilmez: `n < 30` hücre **shrinkage ile** gösterilir ve etiketlenir. |
| K11 | Ağır hesaplar **Web Worker**'da, ilerleme çubuğu ve iptal ile. UI donmaz. |
| K12 | Arayüz Türkçe, mevcut koyu tema/tasarım dili korunur. |
| K13 | Her kritik fonksiyon için birim test (Bölüm 10). |
| K14 | Hata sessizce yutulmaz; kullanıcıya görünür durum mesajı verilir. |

---

## 2. MEVCUT DURUM TEŞHİSİ (ekran görüntülerinden)

Aşağıdaki bulgular uygulamanın Kalibrasyon ve Grafik ekranlarından okunmuştur. **Faz 0'da her birinin kod karşılığı bulunup düzeltilecek veya çürütülecektir.**

| ID | Gözlem | Neden sorun | Gerekli aksiyon |
|---|---|---|---|
| D1 | Aynı "Kilitli Profil (1 token, 1d)" bir ekranda **3 işlem, %66.7, net −%0.03**; diğerinde **1 işlem, %100, net +%1.22** gösteriyor. | Çıktı tekrarlanabilir değil → deterministik değil veya durum sızıntısı var. | K6'ya göre determinizm testi (T5). |
| D2 | Profil **"DOĞRULANMADI"** iken **"AL/SAT KİLİTLİ"**. | Doğrulanmamış profil canlı sinyali kilitliyor. | Kilit yalnızca *Doğrulandı/Şampiyon* profilde devreye girer; aksi halde gölge (shadow) mod. |
| D3 | **Ort. MFE/MAE = +14.02R / −49869R**. | R normalizasyon hatası (stop mesafesi ≈ 0'a bölünüyor). Tüm R metrikleri güvenilmez. | R = (çıkış−giriş)/(giriş−stop); `stopDist ≥ 0.25·ATR` tabanı, uç değer işaretleme, regresyon testi (T6). |
| D4 | Platt: **Tahmin %77 vs Gerçek %77**, ama **BSS %0.1**, Brier 0.1746 (N=31). | Taban Brier ≈ p(1−p) ≈ 0.177. Yani model "kalibre" görünüyor ama **ayrım gücü yok**: herkese taban oranı söylüyor. Kalibrasyon ≠ beceri. | BSS ≤ 0.01 ise "Kalibre ama bilgisiz" uyarısı; asıl metrik **resolution/BSS**. |
| D5 | Canlı defter 20 kayıt (6 açık), **%78.6 (11/14)**, +22.5R. | 14 kapalı işlemde Wilson %95 alt sınırı ≈ **%52** (aralık ≈ %52–92). "Kısmi" sınıfı ve açık pozisyonlar sonucu şişirebilir. | Açık pozisyonlar en kötü senaryoyla işaretlenir; kısmi sonuçlar R cinsinden ayrı raporlanır. |
| D6 | Kanıt matrisi: OBV %83.3 (10/12), 5-Pivot RSI %100 (6/6), HTF %71.4 (5/7). | Küçük n + "en iyiyi seç" + çoklu test düzeltmesi yok → **kazananın laneti**. | Koşullu lift + Beta-Binomial shrinkage + BH-FDR (Bölüm 3.3). |
| D7 | "30m En İyi: %69, %69, %65, %64". | Aynı seçilim yanlılığı, zaman dilimi bazında. | Seçilmiş en iyi değil, **shrunk** tahmin gösterilir. |
| D8 | Aynı grafikte: Yapı Kırılımı **YUKARI %75**, Formasyon (Elmas Tepe, "oluşuyor") **AŞAĞI %77**, UT+Nadaraya **AL**. | İki bağımsız yüzde birbiriyle çelişiyor; tek bir posterior yok. Tamamlanmamış formasyon yön güveni üretiyor (K3 ihlali). | Tek birleşik olasılık, uyuşmazlık özelliği, çelişkide NÖTR/küçültme. |
| D9 | Katman ağırlıkları B42 C35 D36 E23 F34 G16 H14 I8 (toplam 208, tamsayı). | Ağırlıkların nasıl öğrenildiği belirsiz. E/G/H/I katmanlarının (türev, balina, emir defteri, on-chain) **geçmiş verisi derin değil** → geriye dönük kalibre edilemez. | Katman bazında backtest edilebilirlik sınıflaması + ileri yönlü anlık görüntü kaydı (Bölüm 3.10). |
| D10 | Hedef kapı "%70 üstü kazanma" + sabit güven eşiği %75 + ATR stop 3×. | Geniş stop + yakın TP = yüksek isabet / negatif beklenti riski. "Tutturana kadar kalibre et" aşırı uydurmanın (overfitting) tarifidir. | Bölüm 3.1 ve 4. |
| D11 | Başlıkta **GECİKMELİ** rozeti. | Veri gecikmesi ölçülüp sinyal kalitesine yansıtılmıyor olabilir. | Mum-kapanış→sinyal gecikmesi ölçülür; gecikme > eşik ise sinyal "bayat" işaretlenir. |
| D12 | Katman puanlarında çoklu osilatör (RSI, StochRSI, WT, CCI, Williams %R, Fisher…). | Bu göstergeler büyük ölçüde **aynı bilgiyi** taşır; 6 osilatörün uyuşması 6 bağımsız oy değildir. Güven yüzdesi şişer. | Aile kümeleme, "etkin bağımsız kanıt sayısı" (Bölüm 3.7). |

---

## 3. ARAŞTIRMA TEMELİ (tasarım gerekçeleri)

> Not: Aşağıdaki bölüm yerleşik kantitatif finans/ML literatürüne dayanır. Binance API sınırları gibi sık değişen teknik ayrıntılar **uygulama sırasında güncel dokümandan doğrulanmalıdır.**

### 3.1 Neden win rate hedef olamaz

Bir işlemin beklentisi (R biriminde, maliyet `c` R cinsinden):

```
E = p · R_win − (1 − p) · 1 − c
Başa baş isabet oranı:  p* = (1 + c) / (1 + R_win)
```

`c = 0.05R` için:

| TP (R_win) | Başa baş p* |
|---|---|
| 0.5 | **%70.0** |
| 1.0 | %52.5 |
| 1.5 | %42.0 |
| 2.0 | %35.0 |

Yani **TP = 0.5R ise %70 isabet zaten başa baştır.** Geniş stop (ATR×3) + yakın TP ile %70+ isabet elde etmek kolaydır ve çoğu zaman *zarar ettirir* (nadir büyük kayıplar). Bu yüzden optimizasyon hedefi **expectancy**, raporlanan ikincil metrikler isabet oranı + Wilson aralığıdır.

### 3.2 Örneklem büyüklüğü gerçeği

`n = z² · p(1−p) / e²` (z = 1.96). `p = 0.70` için:

| İstenen hata payı | Gereken bağımsız işlem |
|---|---|
| ±10 puan | ≈ 81 |
| ±7.5 puan | ≈ 143 |
| ±5 puan | ≈ 323 |

Mevcut kapı "Wilson alt sınırı ≥ %60" pratikte `%70` isabette **≈100 bağımsız işlem** ister. Mevcut ekranlardaki 1–3 işlemlik "profil" istatistiksel olarak boştur.

**Bağımsızlık sorunu:** (a) Aynı token'da art arda barlardaki sinyaller örtüşür; (b) altcoinler BTC'ye yüksek korelasyonlu olduğundan **20 token ≠ 20 bağımsız örnek**. Efektif örneklem `N_eff` hesaplanmalıdır: örtüşen etiketler için *average uniqueness* ağırlıkları (López de Prado, 2018), token'lar arası için zaman-kümelenmiş (cluster) bootstrap.

### 3.3 Çoklu test / veri avcılığı

100+ gösterge × 8 zaman dilimi × 20 token × parametre ızgarası = on binlerce örtük hipotez. Bunların en iyisi, hiç edge olmasa bile %70 görünür. Kullanılacak araçlar:

- **Deflated Sharpe Ratio** (Bailey & López de Prado, 2014) — deneme sayısına göre şişkinlik düzeltmesi.
- **Probability of Backtest Overfitting, PBO** (Bailey, Borwein, López de Prado, Zhu) — CSCV ile.
- **White's Reality Check / Hansen SPA** — en iyi stratejinin gerçekten kıyas noktasını yenip yenmediği.
- **Benjamini–Hochberg FDR** (q = 0.10) — gösterge/hücre bazlı çok sayıda isabet testi için.
- Harvey, Liu & Zhu (2016): çok sayıda test yapıldığında t-istatistiği eşiği ≈ 3 civarına çıkmalı.

### 3.4 Etiketleme: Triple-Barrier ve Meta-Labeling

Her sinyal için üç bariyer: **TP**, **SL**, **zaman bariyeri** (en fazla `H` bar). Çıktı sınıfları: TP-önce / SL-önce / Zaman-aşımı (kapanış R'si ile).
- **Aynı barda hem TP hem SL değiyorsa → SL önce** (muhafazakâr). Alt zaman dilimi verisi varsa o barın içi çözülebilir.
- **Meta-labeling:** Birincil model yönü verir (mevcut NEXUS motoru). İkincil model "bu sinyali *al*malı mıyım?" olasılığını üretir. Bu, "yön" ile "bahis boyutu/alma kararı"nı ayırır ve overfit riskini düşürür.
- Maliyet bariyer hesabına dahil edilir.

### 3.5 Doğrulama

- **Walk-forward** (kayan veya çapalı) + **Purged K-Fold with Embargo** + **CPCV** (Combinatorial Purged CV): etiket ufku kadar purge, ufuk kadar embargo.
- **Zaman sıralı üçlü bölme:** `eğitim | kalibrasyon | test`. Olasılık kalibrasyonu eğitimle aynı veride yapılmaz.
- **İç içe (nested) doğrulama:** hiperparametre seçimi iç döngüde, performans tahmini dış döngüde.
- **Mühürlü hold-out** (K8).

### 3.6 Olasılık kalibrasyonu

- Küçük örneklemde **Platt (lojistik)**, **Beta kalibrasyonu** (Kull ve ark., 2017) veya **temperature scaling** (Guo ve ark., 2017); **isotonic** yalnızca binlerce örnekte güvenilir (Niculescu-Mizil & Caruana, 2005) — küçük n'de aşırı uydurur.
- Metrikler: **Brier**, **BSS** (taban orana göre beceri), **log-loss**, **ECE (uyarlanabilir kutu)**, güvenilirlik diyagramı eğimi/kesişimi, **Murphy ayrışımı** (güvenilirlik/çözünürlük/belirsizlik).
- **Kalibre ≠ yararlı:** BSS ≈ 0 ise model taban oranı söylüyordur (D4).
- **Seçici tahmin / risk–coverage eğrisi:** güven eşiği yükseldikçe isabet ve sinyal sayısı birlikte nasıl değişir? "Bilmediğinde NÖTR de" mekanizması.
- **Conformal prediction:** belirsiz bölgede sinyal vermemeyi sistematikleştirir.

### 3.7 İndikatör bağımlılığı (çoklu doğrusallık)

Güven yüzdesinin şişmesinin ana nedeni: birbirine bağımlı göstergelerin **oy sayısı çarpılması**.
- Sinyal serileri arası korelasyon → hiyerarşik kümeleme (mesafe `√(0.5·(1−ρ))`).
- Her kümeden **tek temsilci veya küme-ortalaması**; model girdisi küme düzeyindedir.
- Önerilen başlangıç aileleri: *Trend-takip (MA/Supertrend/UT/Hull/SSL/Ichimoku)*, *Osilatör-momentum (RSI/StochRSI/WT/CCI/Williams/Fisher/TDI/BUB3/QQE/STC)*, *Hacim-akış (OBV/CVD/CMF/MFI/SmartFlow)*, *Volatilite-sıkışma (BB/Keltner/Donchian/TTM/ATR)*, *Yapı (SMC/S-R/Fib/Formasyon)*, *Türev*, *Balina/On-chain*, *Emir defteri*, *Makro/HTF*.
- Stacking: **L2/elastic-net lojistik regresyon**, işaret kısıtlı; basit taban çizgisi (eşit ağırlık) her zaman yarışır. Karmaşık model yalnızca OOS'ta tabanı **anlamlı** yenerse tutulur.
- **Ağırlıklar için öncül (prior):** mevcut B42/C35/… ağırlıkları Bayes öncülü olarak kullanılır; veri yeterliyse öncülden sapılır, değilse öncüle çekilir.
- Katkı ölçümü: *ablation* (katmanı çıkar, OOS beklentiye bak) ve *permütasyon önemi*; hit-rate değil **koşullu lift**: `E[R | gösterge tetikli] − E[R | taban]` ± güven aralığı, BH-FDR ile.

### 3.8 ZAMANSALLIK — doğru zaman dilimi nasıl seçilir

Zaman dilimi bir "zevk" değil, **ölçülebilir bir hipotezdir.** Her (token, TF, strateji ailesi) hücresi için aşağıdakiler hesaplanır:

**a) Maliyet duvarı.** Düşük TF'de ATR küçülür, sabit maliyet büyür.
```
stop_pct  = k_stop · ATR14 / close
cost_R    = (2·taker_fee + 2·slip) / stop_pct
```
`cost_R > 0.15` ise o TF *yürütme* için elenir (ya da yalnızca tetik/rafine amaçlı kullanılır).

**b) Piyasa karakteri (trend mi, ortalamaya dönüş mü, rastgele mi).**
- **Variance Ratio testi** `VR(q)`, q ∈ {2,4,8,16}, heteroskedastisiteye dayanıklı z (Lo & MacKinlay, 1988).
- **Hurst üssü** (DFA ile), **Kaufman ER** medyanı, getiri otokorelasyonu (lag 1–5).
- Sonuç: `TREND / ORTALAMAYA-DÖNÜŞ / RASTGELE` etiketi + güven aralığı. **RASTGELE'yi reddedemiyorsak** o TF'deki yön stratejilerine öncül edge ≈ 0 verilir ve kanıt eşiği yükseltilir.
- Eşleme: TREND → trend-takip ailesi; ORTALAMAYA-DÖNÜŞ → tepe/dip ve osilatör ailesi. Eşleme **varsayım değil, test edilen hipotezdir.**

**c) Çoklu zaman dilimi hiyerarşisi (Elder "Üçlü Ekran" mantığı).** Ardışık TF oranı kabaca **3–6×**. *Başlangıç hipotezleri (veriyle doğrulanacak, kabul edilmeyecek):*

| Stil | HTF yön filtresi | Sinyal TF | Tetik TF |
|---|---|---|---|
| Swing | 1d | 4h | 1h |
| Gün-içi | 4h | 1h | 15m |
| Kısa vade | 1h | 15m | 5m |

`1m` yalnızca mikro-yapı/yürütme kalitesi için, `1w` yalnızca bağlam için. **"MTF uyumu" gerçekten edge katıyor mu?** → test: `lift = E[R | HTF uyumlu] − E[R | uyumsuz]`, FDR ile. Katmıyorsa HTF yalnızca aşırı ters trend vetosu olarak kalır.

**d) Ufuk (zaman bariyeri) kalibrasyonu.** Kazanan işlemlerin "TP'ye ulaşma süresi" dağılımı çıkarılır; `H ≈ %90. yüzdelik`. MAE/MFE profilinden stop yerleşimi: kazananların MAE'sinin %90–95. yüzdeliği (Sweeney tarzı MAE analizi) stop için ampirik alt sınırdır.

**e) Seans/saat etkisi.** Kripto 7/24'tür ama likidite ve oynaklık dalgalıdır. Saatler **6 seansa** gruplanır (Asya, Londra açılışı, NY açılışı, NY öğleden sonra, gece, hafta sonu) + funding zamanları (00/08/16 UTC) çevresi; 168 saatlik ızgara **kullanılmaz** (çok fazla hücre). Her seans için lift ± FDR.

**f) Sinyal frekansı ↔ istatistik gücü dengesi.** Üst TF güvenilir ama seyrektir.
```
gereken_yıl = N_hedef / (token_sayısı_etkin · yıllık_sinyal_per_token)
```
Bu hesap UI'da gösterilir: "1d için ±7.5 puan hassasiyete ≈ X yıl veri gerekir." Veri yetmiyorsa o TF **"Doğrulanamaz"** etiketi alır; seçilemez.

**g) Sağ kalım yanlılığı.** *Bugünün* ilk-20'siyle geriye test, bugünün kazananlarını seçmektir. Önlem: günlük hacim sıralaması **anlık görüntü olarak kaydedilir** (point-in-time evren); listeden çıkan/delist olanlar tutulur; geçmiş verisi kısa token'lar işaretlenir. Bugünkü evren için geçmiş snapshot yoksa rapora "sağ kalım yanlılığı riski" uyarısı eklenir.

**h) Rejim-koşullu kalibrasyon.** Rejimler: `TREND / RANGE / CHOP / EXPANSION` (ADX, Choppiness, ER, ATR yüzdeliği, BB genişliği yüzdeliği ile kural tabanlı). Kalibrasyon ve eşik **rejim bazında** raporlanır; hücrede `n < 30` ise havuz değerine çekilir.

**i) Kriptoya özgü etkiler.** BTC beta'sı (altcoin sinyalleri BTC şokunda birlikte bozulur), funding/likidasyon kaskadları, hafta sonu ince likidite, haber/makro olay pencereleri (FOMC/CPI vb. — veri yoksa manuel "olay penceresi" girişi).

### 3.9 Formasyonlar için ayrı ihtiyat

Klasik grafik formasyonlarının (OBO, üçgen, elmas, kama…) istatistiksel gücü literatürde zayıf ve kararsızdır; kripto için kendi verinle ölçülmelidir.
- Yalnızca **onaylı** (kapanışla kırılım) formasyon özelliği üretir; "oluşuyor" ise sıfır.
- Nadir formasyonlarda (`n` küçük) ağırlık, shrinkage ile **sıfıra yakın başlar**; kanıt biriktikçe artar.
- Gösterilen "%77" gibi bir güven, formasyonun **gerçekleşmiş başarı istatistiğinden** gelmelidir, sabit/sezgisel değerden değil.

### 3.10 Veri kaynakları ve backtest edilebilirlik sınıfları

| Sınıf | Veri | Geçmiş derinliği | Kalibrasyon yöntemi |
|---|---|---|---|
| **A — Tam geçmiş** | OHLCV (Binance Futures klines; tek istekte üst limit 1500 mum), **kline içindeki taker-buy hacmi** (tarihsel CVD buradan türetilir), funding rate geçmişi | Yıllar | Tam walk-forward |
| **B — Kısmi geçmiş** | Open Interest geçmişi, Long/Short oranları (Binance'ta genellikle son ~30 gün; **güncel dokümandan doğrula**) | Kısa | Yalnızca yakın dönem; gölge özellik |
| **C — Yalnızca canlı** | L2 emir defteri, anlık likidasyon, mempool, çoğu on-chain/balina metriği | Yok | **İleri yönlü anlık görüntü kaydı** (IndexedDB), yeterli örnek birikene dek **gölge özellik** (skora girmez) |

Sonuç: E/G/H/I katmanlarının ağırlıkları, **geçmiş yokken "öğrenilmiş" gibi gösterilemez.** C sınıfı katmanlar için "Ağırlık: öncül (öğrenilmedi) — kanıt n=…" yazılır. `data.binance.vision` arşivi tarayıcıda CORS/boyut sorunları çıkarabilir; çalışmazsa sayfalı REST + önbellek kullanılır.

**Veri derinliği (öneri, ayarlanabilir):** 1m: 60 gün · 5m: 180 gün · 15m: 1 yıl · 30m: 1.5 yıl · 1h: 2 yıl · 4h: 3+ yıl · 1d: mümkün olan azami. Pencere **en az bir boğa, bir ayı ve bir yatay dönemi** kapsamalı; kapsamıyorsa uyarı.

### 3.11 Risk ve boyutlandırma

- %1.5 sabit risk × 20 korele token tehlikelidir. Varsayılanlar (ayarlanabilir): işlem başı **%0.5–1.0**, korelasyon kümesi başına toplam risk ≤ %1.5, portföy ısı sınırı ≤ %3–4.
- **Kesirli Kelly** üst sınırı (≤ 0.25·Kelly) yalnızca *aşağı yönlü güven aralığı* ile hesaplanan p ve R üzerinden.
- Drawdown'a duyarlı kısma: R-cinsinden DD eşiği aşılınca risk yarıya iner.

---

## 4. "%70 HEDEFİ"NİN DOĞRU TANIMI

Kullanıcının amacı yüksek isabetli sinyaller. Bunun **meşru** yolu, isabeti hedef yapmak değil, **seçici tahmin**dir:

1. Her güven eşiği θ için OOS'ta **(coverage, isabet, Wilson alt sınırı, expectancy)** üçlüsü çıkarılır (risk–coverage eğrisi).
2. "A+ Sinyal" profili = *OOS'ta Wilson alt sınırı ≥ %60 ve expectancy > 0 olacak şekilde mümkün olan en yüksek coverage*.
3. Sistem şunlardan birini **dürüstçe** raporlar: "Doğrulanmış en yüksek isabet: %X (n=…, alt sınır %Y, coverage %Z)". Eğer %70 doğrulanamıyorsa **bunu söylemek zorundadır**; eşiği/parametreyi tutturana kadar oynatmak **yasaktır** (K7).
4. Yüksek isabet, TP/SL asimetrisiyle birlikte raporlanır; isabet tek başına "başarı" sayılmaz.

### Terfi kapıları (Challenger → Aday → Doğrulandı → Şampiyon)

| Kapı | Eşik (varsayılan, ayarlanabilir) |
|---|---|
| Bağımsız işlem (N_eff) | ≥ 100 havuz; hücre bazında < 30 ise "shrunk/yetersiz" |
| Maliyet sonrası beklenti | ort. ≥ +0.10R **ve** küme-bootstrap %90 alt sınırı > 0 |
| Profit Factor (net) | ≥ 1.25 |
| OOS / IS | OOS beklentisi ≥ IS'nin %50'si; sabit "10 puan fark" yerine fark testi |
| DSR | ≥ 0.95 (kayıtlı deneme sayısıyla) |
| PBO | ≤ 0.30 |
| Kalibrasyon (OOS) | BSS ≥ 0.02, ECE ≤ 0.05, güvenilirlik eğimi 0.8–1.2 |
| Parametre kararlılığı | Komşu ızgara medyan beklentisi ≥ en iyinin %70'i (tepe değil plato) |
| Mühürlü hold-out | **Bir kez** geçilmeli |
| İleri yönlü gölge test | ≥ 30 kapanmış sinyal **ve** ≥ 4 hafta; canlı beklenti alt sınırı > −0.05R |
| Evre sonu | **ARAŞTIRMA → ADAY → DOĞRULANDI → ŞAMPİYON → BOZULDU** |

---

## 5. MİMARİ

Mevcut dosya yapısını koru; yeni modülleri **ekle**. Önerilen yerleşim (mevcut yapıya uyarlanacak):

```
src/calibration/
  data/          history.ts (sayfalı çekim, IndexedDB önbellek, bütünlük/boşluk kontrolü, taker-buy, funding)
                 universe.ts (günlük hacim snapshot, stable/kaldıraçlı token hariç tutma)
  labeling/      tripleBarrier.ts, costs.ts, rUnits.ts
  regime/        regimes.ts, varianceRatio.ts, hurst.ts
  timeframe/     feasibility.ts, character.ts, mtfStack.ts, horizon.ts, seasonality.ts, selector.ts
  validation/    walkForward.ts, purgedKFold.ts, cpcv.ts, sealedHoldout.ts
  stats/         wilson.ts, bootstrap.ts, shrinkage.ts, fdr.ts, dsr.ts, pbo.ts
  features/      clustering.ts, familyScores.ts, ablation.ts
  stacking/      stacker.ts (L2 lojistik, işaret kısıtlı, öncül=mevcut ağırlıklar)
  probability/   calibrate.ts (Platt/Beta/temperature), metrics.ts (Brier/BSS/ECE/Murphy), riskCoverage.ts, conformal.ts
  decision/      posterior.ts, vetoes.ts, sizing.ts, portfolioHeat.ts
  registry/      trials.ts, ledger.ts (append-only, hash zincirli), snapshots.ts
  monitor/       drift.ts (PSI, CUSUM, kayan Brier/ECE), killSwitch.ts
  workers/       calibration.worker.ts
  __tests__/     (Bölüm 10)
```

**Temel veri şemaları**

```ts
type TradeRecord = {
  id: string; token: string; tf: string; side: 'AL'|'SAT';
  signalBarCloseTs: number; entryTs: number; entry: number; stop: number; tp: number;
  horizonBars: number; stopDistATR: number; costR: number;
  outcome: 'TP'|'SL'|'TIME'|'OPEN'; exitTs?: number; rNet?: number; mfeR?: number; maeR?: number;
  pRaw: number; pCal: number; regime: string; session: string;
  modelVersion: string; paramHash: string; dataHash: string; seed: number;
};
type TrialRecord = { id: string; ts: number; family: string; token: string; tf: string; params: any; paramHash: string; result: any };
type Snapshot = { ts: number; token: string; kind: 'orderbook'|'oi'|'liq'|'onchain'|'volumeRank'; payload: any };
```

`ledger` **append-only**: kaydedilmiş sinyal sonradan düzenlenemez; yalnızca sonucu (outcome) aynı etiketleyiciyle çözülür.

---

## 6. FAZLAR

### FAZ 0 — Denetim & hata düzeltmeleri
- Bölüm 2'deki D1–D12'nin her birini kodda bul; *doğrulandı / çürütüldü / kısmen* olarak raporla.
- **R birimi hatası (D3):** `rUnits.ts`; stop mesafesi tabanı; MFE/MAE uç değer bayrağı.
- **Determinizm (D1):** seed'li PRNG, durum sızıntısı taraması; aynı profil iki çalıştırmada aynı sayıyı vermeli.
- **Kilit mantığı (D2):** kilit yalnızca *Doğrulandı+*.
- **Repaint/look-ahead denetimi:** her indikatörü (a) toplu (batch) ve (b) bar-bar akışlı çalıştır; geçmiş sinyaller farklıysa repaint; işaretle.
- **Kabul:** T4, T5, T6 geçer.

### FAZ 1 — Veri katmanı
- Sayfalı geçmiş çekimi, IndexedDB önbellek, hash, boşluk/çift/sıra bozukluğu kontrolü, taker-buy-hacminden gerçek tarihsel CVD, funding geçmişi.
- Evren: 24s hacme göre ilk 20 (stable, kaldıraçlı/UP-DOWN token ve çok kısa geçmişli olanlar işaretli/hariç); **günlük hacim sıralaması snapshot'ı kaydet**.
- Veri sağlığı paneli: token × TF kapsam (başlangıç tarihi, bar sayısı, boşluk %).
- **Kabul:** bilinen bir aralık için bar sayısı/OHLC bütünlüğü testi; gecikme ölçümü.

### FAZ 2 — Etiketleme & maliyet
- Triple-barrier, SL-önce kuralı, ücret/kayma/funding modeli (ayarlanabilir; varsayılan taker ücreti yön başına ~%0.05, kayma likiditeye göre %0.02–0.05).
- `N_eff` (average uniqueness), sinyal örtüşme çözümü (bir token'da açık pozisyon varken yeni sinyal ayrı sayılır/atlanır — ayarlı).
- **Kabul:** T7, sentetik bariyer vakaları.

### FAZ 3 — Zamansallık Seçici (Bölüm 7)
- Maliyet duvarı, VR/Hurst/ER karakteri, strateji ailesi × TF hücreleri, shrinkage, FDR, MTF yığın testi, ufuk, seans etkisi, gereken-yıl hesabı.
- Çıktı: token başına **Zamansallık Profili** (JSON) + Zamansallık Haritası (UI).
- **Kabul:** null veride (karıştırılmış getiri) hiçbir TF "edge'li" seçilmez (T1).

### FAZ 4 — Doğrulama çerçevesi
- Walk-forward + purged K-fold + CPCV, mühürlü hold-out, deney kaydı, DSR, PBO, küme-bootstrap.
- **Kabul:** T1, T2, T3.

### FAZ 5 — Kanıt mimarisi ve ağırlık öğrenimi
- Gösterge kümeleme → aile skorları → stacker (öncül = mevcut ağırlıklar).
- İsabet matrisi yerine **Koşullu Lift Matrisi** (n, lift, %CI, FDR-düzeltilmiş p, shrunk tahmin).
- Katman ablation; her veto için "vetolanan işlemlerin beklentisi < geçenlerin beklentisi" testi (geçmiyorsa veto → yumuşak özelliğe dönüşür).
- **Kabul:** stacker eşit-ağırlık tabanını OOS'ta anlamlı yenmiyorsa tabanı kullanır ve bunu gösterir.

### FAZ 6 — Olasılık kalibrasyonu & seçici tahmin
- `eğitim|kalibrasyon|test`; Platt/Beta; BSS, ECE, Murphy; risk–coverage; conformal belirsizlik → NÖTR.
- Eşik (θ) kalibrasyon katmanında seçilir, test katmanında **dokunulmadan** ölçülür.
- **Kabul:** T8; BSS≈0 durumunda "Kalibre ama bilgisiz" rozeti.

### FAZ 7 — Karar katmanı
- **Tek posterior:** Yapı/Formasyon/Trend/Momentum/Hacim/Türev… tek `pCal`; çelişki (katmanlar arası uyuşmazlık) bir özelliktir; çelişki yüksekse NÖTR veya küçültme.
- Karar: `AL/SAT` ancak `pCal ≥ θ(tf, rejim)` **ve** `EV = pCal·R − (1−pCal) − c ≥ EV_min` **ve** doğrulanmış vetolar geçerse; aksi halde NÖTR.
- Giriş/TP/SL: ATR ve MAE-tabanlı ampirik stop; min R:R ≥ 1.5 maliyet sonrası.
- Boyutlandırma ve portföy ısısı (Bölüm 3.11).
- **Kabul:** D8 senaryosunda (çelişen yapı/formasyon) tek tutarlı çıktı.

### FAZ 8 — Champion/Challenger, gölge test, sürüklenme
- Yeni motor paralel çalışır, mevcut motor sinyallerini **değiştirmez**. Her sinyal kapanış anında ledger'a yazılır (model sürümüyle).
- Drift: PSI (özellik dağılımı), kayan Brier/ECE, R üzerinde CUSUM. **Kill-switch:** kayan 30 işlem beklenti alt sınırı < 0 → **BOZULDU**, Challenger/Champion NÖTR'e düşer ve kullanıcıya bildirilir.
- Yeniden doğrulama takvimi: haftalık veya drift alarmında.
- **Kabul:** sentetik rejim değişiminde alarm.

### FAZ 9 — Kalibrasyon sekmesi UI (Bölüm 9) ve rapor dışa aktarma
- **Kabul:** her görünür rakamın kaynağı (hangi veri, hangi aralık, `n`, seed) tıklanınca görülebilir.

---

## 7. ZAMANSALLIK SEÇİCİ — ALGORİTMA

```
for token in evren:
  for tf in [1m,5m,15m,30m,1h,2h,4h,1d]:
     1. Fizibilite: veri uzunluğu ≥ min? cost_R ≤ 0.15? gereken_yıl ≤ eldeki yıl?
        → değilse "Elendi: neden" kaydet.
     2. Karakter: VR(2,4,8,16), Hurst(DFA), ER_medyan, otokorelasyon(1..5) ± CI
        → {TREND, ORTALAMAYA_DÖNÜŞ, RASTGELE}
  for aile in [trend, osilatör/dönüş, hacim-akış, sıkışma-kırılım, yapı]:
     3. Küçük parametre ızgarası (kısıtlı; toplam deneme bütçesi sınırlı, hepsi registry'ye):
        k_stop ∈ {2, 2.5, 3}, R_win ∈ {1.5, 2}, H ∈ {bar sayısı: 12, 24, 48}  (TF'ye ölçekli)
     4. Walk-forward OOS etiketleri (triple-barrier, maliyet dahil)
     5. Hücre istatistikleri: n, N_eff, p̂ (Wilson), E[R] (küme-bootstrap %90 CI), PF, MaxDD_R
     6. Shrinkage: E_shrunk = (n·E_hücre + k·E_havuz)/(n + k)   (k ≈ 30 veya ampirik-Bayes)
  7. Hücreler arası BH-FDR (q=0.10) → anlamlı hücreler
  8. Token başına en fazla 3 TF seç (alt sınıra göre sıralı); n yetersiz token → havuz profilini miras al
  9. MTF yığın: sinyal TF s için HTF ∈ {3s..8s}: lift = E[R|uyumlu] − E[R|uyumsuz]; FDR sonrası anlamlıysa HTF filtresi, değilse yalnız aşırı-ters-trend vetosu.
     Tetik TF: giriş iyileşmesi (MAE ↓) kanıtlanırsa kullan.
  10. Ufuk H: kazananların TP'ye ulaşma süresinin %90. yüzdeliği; stop: kazanan MAE'sinin %90–95. yüzdeliği.
  11. Seans: 6 seans lift ± FDR; anlamlı olumsuz seanslar "kaçın" filtresi.
  12. Kararlılık: parametre komşuluğu (±1 adım) medyan beklenti ≥ en iyinin %70'i; değilse reddet ("tepe, plato değil").
  13. Çıktı: ZamansallıkProfili{signalTF, htfBias, triggerTF, H, stopRule, sessionFilter,
                               rejimHaritası, kanıt{n, N_eff, E, CI, DSR, PBO}, geçerlilikSonu}
```

**Önemli:** Hiçbir TF "doğuştan en iyi" kabul edilmez. Profil çıkmıyorsa sonuç **"Bu token için doğrulanmış zamansallık yok"** olmalıdır.

---

## 8. KALİBRASYON BORU HATTI

```
A veri → B nedensel özellikler (yalnız kapanmış bar) → C aday sinyaller (mevcut motor çıktısı = birincil model)
→ D triple-barrier etiket (maliyetli) → E purge + embargo (≥ H bar) ile zaman sıralı bölme
→ F eğitim: stacker/ağırlıklar (L2, öncül=mevcut ağırlıklar)  [yalnız eğitim bölmesi]
→ G kalibrasyon: Platt/Beta  [ayrı kalibrasyon bölmesi]
→ H eşik θ seçimi: risk–coverage (kalibrasyon bölmesinde)
→ I test: walk-forward OOS (θ ve ağırlıklar donuk)
→ J OOS birleştir → K istatistik: Wilson, küme-bootstrap, DSR, PBO, BSS/ECE
→ L kapılar (Bölüm 4) → M geçerse ADAY → N ileri yönlü gölge test → O DOĞRULANDI → mühürlü hold-out (tek sefer) → ŞAMPİYON
```
Walk-forward pencere: eğitim ≥ 12 ay (veya ≥ 2000 bar, hangisi büyükse), test 1 ay, adım 1 ay; embargo = max(H, gösterge warm-up etkisi). Gösterge warm-up pencere dışında hesaplanır.

---

## 9. KALİBRASYON SEKMESİ — UI ŞARTNAMESİ

Mevcut koyu tema/mono yazı tipi korunur; mevcut Kalibrasyon sekmesi **silinmez**, yeni paneller eklenir.

1. **Durum çubuğu:** Evre rozeti (ARAŞTIRMA / ADAY / DOĞRULANDI / ŞAMPİYON / BOZULDU), seed, veri hash, deneme sayısı, DSR/PBO.
2. **Veri Sağlığı:** token × TF kapsam ısı haritası; gecikme (ms); boşluk %.
3. **Zamansallık Haritası:** token × TF ısı haritası; hücre = shrunk beklenti (R), `n`, CI; elenme nedeni; tıkla → detay. "Doğrulanamaz" hücreler gri.
4. **Rejim Kırılımı:** TREND/RANGE/CHOP/EXPANSION için beklenti, `n`, kalibrasyon.
5. **Güvenilirlik Diyagramı:** tahmin vs gerçek, BSS, ECE, Brier; BSS ≈ 0 ise "Kalibre ama bilgisiz".
6. **Risk–Coverage Eğrisi:** θ kaydırıcısı; canlı gösterim: coverage, isabet, Wilson alt sınır, beklenti. "A+ profili öner" düğmesi (Bölüm 4).
7. **Koşullu Lift Matrisi:** gösterge/aile × (n, lift, CI, FDR-p). `n<30` gri + "yetersiz".
8. **Ağırlıklar:** öncül (mevcut) vs öğrenilen ± CI; C sınıfı katmanlar "öğrenilmedi".
9. **Sermaye Eğrisi (R):** maliyet dahil, DD, en uzun kayıp serisi; Sharpe yalnızca `n ≥ 30` iken.
10. **Deney Kaydı:** deneme sayısı, en iyi/medyan sonuç farkı (seçilim yanlılığı göstergesi).
11. **Champion vs Challenger:** yan yana canlı performans, `n`, CI.
12. **Drift & Kill-Switch:** PSI, kayan Brier/ECE, CUSUM, durum.
13. **Rapor dışa aktar:** JSON + Markdown (parametreler, veri aralığı, hash, tüm metrikler).

**Mikro metinler (örnek):** "Yetersiz örneklem (n=14 < 30): Wilson %95 aralığı %52–%92." · "Bu TF için yön stratejisi edge'i RASTGELE'den ayırt edilemiyor." · "Kalibre fakat bilgisiz: model taban oranı tekrarlıyor (BSS 0.001)." · "Bu profil doğrulanmadı; canlı sinyal kilidi uygulanmadı (gölge mod)." Alt bilgi: "Yatırım tavsiyesi değildir. Geçmiş performans gelecek sonucu garanti etmez."

---

## 10. TESTLER (KABUL İÇİN ZORUNLU)

| # | Test | Beklenen |
|---|---|---|
| T1 | **Null testi:** getirileri karıştır / rastgele giriş sinyali; boru hattını ≥ 200 kez çalıştır. | Yanlış terfi oranı ≤ %5; hiçbir TF "edge'li" seçilmez. |
| T2 | **Ekilmiş edge:** bilinen küçük edge'li sentetik veri. | Edge bulunur, tahmin gerçek değere yakın, CI kapsar. |
| T3 | **Look-ahead kanaryası:** sinyale kasıtlı 1 bar gelecek bilgisi ver. | Sızıntı alarmı / performans sıçraması tespit edilir. |
| T4 | **Repaint denetimi:** toplu vs bar-bar akış. | Her indikatör için sinyal özdeşliği; farklılar raporlanır. |
| T5 | **Determinizm:** aynı girdi iki kez. | Bire bir aynı işlem sayısı ve net R. |
| T6 | **R birimi regresyonu:** stop mesafesi ≈ 0 olan vaka. | MAE −49869R gibi değer üretilmez; işaretlenir. |
| T7 | **Aynı barda TP & SL:** | SL-önce uygulanır. |
| T8 | **Kalibrasyon doğruluğu:** bilinen kalibrasyonlu sentetik olasılıklar. | ECE tahmini toleransta; Platt eğimi ≈ 1. |
| T9 | **İstatistik birim testleri:** Wilson(11, 14) ≈ [0.52, 0.92]; `n(±5 puan, p=0.7) ≈ 323`; BH-FDR bilinen p-vektörü. | Sayısal eşleşme. |
| T10 | **Veto testi:** etkisiz sentetik veto. | Yumuşak özelliğe dönüştürülür. |
| T11 | **Kill-switch:** sentetik rejim kayması. | BOZULDU durumuna geçer, sinyal NÖTR'e düşer. |

---

## 11. TESLİM BİÇİMİ

1. **Önce Denetim Raporu:** dosya haritası, D1–D12 bulguları (doğrulandı/çürütüldü/kısmen) ve kod referansları, risk listesi, faz planı. Onay beklenir.
2. Her fazın sonunda: *değişen dosyalar · nasıl test edilir · test sonuçları (gerçek çıktı) · bilinen sınırlar · doğrulanamayan şeyler.*
3. **Dürüstlük kuralı:** Hiçbir noktada "%70'e ulaşıldı" gibi bir ifade, Bölüm 4 kapıları geçilmeden ve gerçek OOS verisiyle hesaplanmadan yazılmaz. Sonuç olumsuzsa (edge yok) rapor bunu açıkça söyler; bu geçerli ve değerli bir sonuçtur.
4. Mevcut AL/SAT sinyalleri, grafik, tarayıcı ve diğer sekmeler **geriye dönük uyumlu** kalır; bozulan bir şey varsa faz durdurulur ve raporlanır.

---

## EK A — KISA TERİMLER

- **R:** Başlangıç riski (giriş–stop mesafesi) birimi.
- **Expectancy:** İşlem başına ortalama R (maliyet dahil).
- **BSS:** `1 − Brier / Brier_taban`; 0 = taban oranı kadar bilgisiz.
- **Wilson aralığı:** Oran için küçük örneklemde güvenilir güven aralığı.
- **PBO / DSR:** Backtest aşırı uydurma olasılığı / deneme sayısına göre düzeltilmiş Sharpe.
- **Purge / Embargo:** Etiket ufku örtüşen gözlemlerin eğitimden çıkarılması / test sonrasına boşluk.
- **Risk–coverage:** Güven eşiği yükseldikçe sinyal sayısı–isabet dengesi.
- **Champion/Challenger:** Canlıdaki motor / paralelde sınanan aday motor.

## EK B — ANAHTAR KAYNAKLAR (doğrulama için)

López de Prado (2018) *Advances in Financial Machine Learning* · Bailey & López de Prado (2014) *The Deflated Sharpe Ratio* · Bailey, Borwein, López de Prado & Zhu, *The Probability of Backtest Overfitting* · Harvey, Liu & Zhu (2016) *…and the Cross-Section of Expected Returns* · White (2000) *Reality Check* · Hansen (2005) *SPA Test* · Benjamini & Hochberg (1995) · Lo & MacKinlay (1988) *Variance Ratio* · Platt (1999) · Niculescu-Mizil & Caruana (2005) · Guo ve ark. (2017) *On Calibration of Modern Neural Networks* · Kull ve ark. (2017) *Beta calibration* · Wilson (1927) · Elder, *Triple Screen*.
