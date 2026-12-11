# NEXUS QE 4.0 — Bilinen Sınırlamalar ve İstatistiksel Notlar

1. **Tek-Bar Derivatives & Order Book Snapshot Sınırı**: Binance/Proxy üzerinden çekilen `DerivativesData` yalnızca güncel bar anlık verisini (funding, OI, basis, L2) içerir; tarihsel OI/funding serisi yokken `NQ-Pressure Radar` eksik alanları açıkça listeler ve geçmiş barlara sahte L2/OI uydurmaz.
2. **Araştırma Tekrarı (RESEARCH_REPLAY)**: `CalibrationView` içindeki walk-forward simülasyonları geçmiş mumlar üzerinde komisyon (`%0.10`) ve purged (`purgeBars = 6`) bölünme ile çalışan bir araştırma tekrarıdır; gerçek borsa emir defteri dolumu değildir ve kazanç garantisi vermez.
3. **Yetersiz Örneklem Koruması**: Toplam işlem sayısı `< 30` olan backtest sonuçları `"YETERSİZ ÖRNEKLEM (<30)"` olarak işaretlenir; sıfır kayıp içeren serilerde Profit Factor uydurma `9.99` yerine `—` (`null`) gösterilir ve `NQ-Probability Compass` olgunlaşmış örneklem yetersizse tahmin üretmez.
4. **Makro Seri Bağımlılıkları**: `USDT.D` ve `OTHERS.D` grafik serileri gerçek piyasa değeri (CoinGecko/makro) çıpasına ihtiyaç duyar; harici makro veri yokken tahmini sabit değerlerle sentetik seri üretilmez.
5. **Ham Skor vs Ampirik Olasılık**: `NQ-Reversal Matrix` (0–100) ve `Makro Yön Teşhisi` skorları kalibresiz ham gösterge skorlarıdır; kalibre olasılık tahmini yalnızca `CalibrationView` Platt ölçeklemesi ve `NQ-Probability Compass` üzerinden raporlanır.

6. **Sinyal güvenilirliği denetimi (Aralık 2026)**: Gerçek Binance verisiyle ölçülen sonuçlar, bilinen zayıflıklar ve yapılan düzeltmeler için bkz. `docs/SINYAL_DENETIMI_2026-12.md`.
