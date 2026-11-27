# NEXUS AI Commander V2 — Kabul Testi Raporu (T01–T22)

Tarih: 2026-11-28
Dal / Hedef: `main` (Borsa26)
Test Komutu: `npx tsx scripts/verify-commander-v2.ts`

## Özet
- **TypeScript (`npm run lint`)**: PASS (0 hata)
- **Vite Production Build (`npm run build`)**: PASS
- **Mevcut Testler**:
  - `npx tsx scripts/verify-nq4.ts`: PASS
  - `npx tsx scripts/verify-data-brain.ts`: PASS
  - `npx tsx scripts/verify-ai-commander.ts`: PASS
- **V2 Kabul Testleri (`verify-commander-v2.ts`)**: **22 / 22 PASS**

## Test Matrisi

| Test | Kapsam | Sonuç |
|---|---|---|
| T01 | Intent -> TF izolasyonu (`scalp fırsatları` + activeTF=1h -> 5m) | PASS |
| T02 | Veto edilmiş aday `NO_TRADE` döner, `AL_ADAYI` olmaz | PASS |
| T03 | Kademeli kısa liste (benchmarks, hacim liderleri, yükselenler, düşenler) | PASS |
| T04 | SPOT snapshot `binance_spot` URL ve Binance Spot venue kullanır | PASS |
| T05 | Eksik türev verisi `null` döner, sahte `0` üretmez | PASS |
| T06 | Eski `1w` bar `STALE` olarak işaretlenir | PASS |
| T07 | `btcDominancePct` (%) ve `btcDomFuturesIndex` (puan) ayrı tutulur | PASS |
| T08 | Fear & Greed değişimi `macroDataForEngine` ve snapshot kanıtına yansır | PASS |
| T09 | Kapalı RVOL açık mum hacim sıçramasından etkilenmez; açık mum ön izlemedir | PASS |
| T10 | Brüt R/R ve Net R/R tek maliyet düşümüyle ayrı hesaplanır | PASS |
| T11 | Kalibrasyon yokken `expectedValueR=null` ve `probabilityInterval=null` | PASS |
| T12 | LLM doğrulayıcı veto çelişkisini, yanlış snapshotId'yi ve yanlış sembolü reddeder | PASS |
| T13 | Sembol çıkarıcı `AL/SAT/AI` kelimelerini yoksayar, `SOLUSDT` çözer | PASS |
| T14 | `"Bu hafta piyasa nasıl"` sorusu `MARKET_REGIME` niyetine gider | PASS |
| T15 | Tüm API anahtarları yokken `local_nexus` deterministik motora düşer | PASS |
| T16 | Yetkisiz `/chat`, `/scan`, `/positions` istekleri 401 ile engellenir | PASS |
| T17 | Kapalı mumlarda tekrarlı değerlendirme aynı sonucu verir (repaint yok) | PASS |
| T18 | `cancelScanJob` tarama iptalini temiz işler | PASS |
| T19 | Mobil alt gezinme çubuğu 390px altında tek satır (`flex-nowrap overflow-x-auto`) | PASS |
| T20 | Mevcut doğrulama paketleri (`nq4`, `data-brain`, `ai-commander`) çalışır | PASS |
| T21 | Kalibrasyonsuz sınıflandırma `ACTIONABLE_RESEARCH` olmaz (`WATCH` / `VETOED`) | PASS |
| T22 | LLM kapalıyken `executeCommanderQuery` 12 ajan raporu ve Türkçe özet üretir | PASS |
