# Borsa26 Geliştirme Durumu

## Tamamlanan Aşamalar

### Faz 1: Güvenlik Kapısı, Ücretsiz AI Yönlendirici ve Commander V1
- Sunucu taraflı parola doğrulama (`scrypt`), `HttpOnly`/`Secure`/`SameSite=Lax` oturum çerezleri, CSRF koruması ve 5 hatalı girişte geçici kilitleme (`server/auth/*`).
- `FREE_ONLY_AI_ROUTER` (`AI_FREE_ONLY=true`, `AI_MAX_COST_USD=0`), Groq (`openai/gpt-oss-120b`) bağlantısı, kota/devre kesici koruması ve yerel NEXUS yedek motoru (`server/ai/*`).
- Render ortam değişkenleri yapılandırıldı ve `https://borsa26.onrender.com/` üzerinde doğrulandı.

### Faz 2: NEXUS AI Commander V2 (Kanıt, Niyet, Türev ve Makro Zekâsı)
- **Niyet ve Zaman Dilimi Çözücü (`server/intelligence/intent.ts`)**: Türkçe niyet sınıflandırma (`SCALP`, `DAY`, `SWING`, `POSITION`, `REVERSAL`, `BREAKOUT`, `MARKET_REGIME`, `COMPARE`, `POSITION_REVIEW`, `EXPLAIN`, `CALIBRATION`), aktif grafik zaman diliminin scalp/makro niyetlerini ezmesini engelleyen karar TF seçimi ve Türkçe bağlaç (`AL`, `SAT`, `AI`) filtreli sembol çıkarımı.
- **Paylaşılan Makro Bağlam (`server/intelligence/marketContext.ts`)**: 5 dakikalık single-flight önbellek, CoinGecko gerçek BTC.D % ile Binance BTCDOM vadeli endeks ayrımı, tamamlanmış UTC aylardan `1M` BTC ufku, `ETH/BTC` rotasyonu ve `Fear & Greed` entegrasyonu.
- **Karar Snapshot V2 (`server/intelligence/snapshot.ts`)**: Gerçek Binance funding geçmişinden Z-skoru (eksikse `null`), OI delta, L/S ve taker oranları, kapalı mum `closedRvol` ile açık mum `openCandleRvolPreview` ayrımı, tek maliyet düşümlü `grossRR` / `netRR`, kalibrasyonsuz durumda `WATCH` sınırı (`expectedValueR = null`), `SPOT`/`PERP_RESEARCH` pazar ayrımı ve 7 ailelik tiplenmiş `SnapshotEvidence`.
- **Kademeli Fırsat Radarı (`server/intelligence/scanner.ts`)**: Benchmark + hacim liderleri + yükselenler + düşenler + rotasyon kısa listesi; `candidates`, `watchCandidates` ve `vetoedCandidates` ayrımı; Render Free bellek/CPU sınırına uygun 2 eşzamanlı tarama.
- **Komutan & Arayüz V2 (`server/intelligence/commander.ts`, `src/services/aiCommander.ts`, `src/components/ai/AiCommanderView.tsx`)**: 12 uzman ajanın tiplenmiş kanıtlarla güncellenmesi, LLM çıktı doğrulayıcı (veto çelişkisi / yanlış sembol / sahte olasılık reddi) ve Radar/Plan V2 arayüzü.
- **Doğrulama**: `npm run lint`, `npm run build`, `verify-nq4.ts`, `verify-data-brain.ts`, `verify-ai-commander.ts` ve 22 maddelik `verify-commander-v2.ts` testlerinin tamamı geçti.

## Bilinen Kısıtlar (Render Free)
- Render Free disk geçicidir; sunucu yeniden başladığında yerel `positions.json` sıfırlanabilir. Uyumayan ve kalıcı diskli kurulum için bkz. `docs/BARINDIRMA.md` (Oracle Always Free + Docker).
- Başlangıç şifresi kısa olduğu için giriş sonrası **Sağlayıcılar & Güvenlik** sekmesinden güçlü şifreye geçilmesi önerilir.

### Scalp Tarayıcı (K1–K5, 100 coin, tüm zaman dilimleri)
- Yeni **SCALP** sekmesi (`src/components/ScalpScannerView.tsx`, `src/scalp/*`): Binance Futures'ta 24s hacme göre ilk 50/100 coin × 1dk/5dk/15dk/30dk/1s/4s, K1–K5 birleşik sinyali (`fuseComboSeries`) ile taranır. Yalnız kapanmış mum; canlı giriş emir defterinden (AL=ask, SAT=bid).
- Her kurulumda: giriş, stop, hedef, brüt/net R:R, maliyet (R ve %), spread, sinyal yaşı, tetikleyen/destekleyen kombo, üst TF durumu, çoklu TF uyumu, 0,5R/1R/kombo hedef merdiveni (net R), zaman-stop geri sayımı. Kriter yoksa dürüst "kurulum yok" ve eleme sayıları.
- Kota: tarayıcıdan doğrudan Binance (CORS engelinde sunucu proxy'si), dakikada 900 ağırlık bütçesi, 4 eşzamanlı istek, 429/418'de Retry-After kadar durma, artımlı yenileme (yeni mum kapanmadıysa istek yok, kapandıysa ağırlık 1'lik küçük istek). Hesaplar Web Worker havuzunda; sunucuya CPU yükü yok.
- Dürüstlük: kazanma oranı/olasılık yok. "Geçmiş tetik yeniden oynatma" tablosu (sonraki açılıştan giriş, stop önce, maliyet dahil, ayar yok) ve cihazda tutulan canlı **Scalp defteri** ölçülmüş net R gösterir; 30 işlemden azı "yetersiz örneklem".
- Test: `npm run test:scalp`.
