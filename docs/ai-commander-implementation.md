# NEXUS AI COMMANDER — Mimari ve Uygulama Özeti

- **Baseline SHA:** `783c74dcb604bfa4caa7d5aedf885cfa44b1cc20`
- **Geliştirme Dalı:** `feature/nexus-ai-commander`
- **Maliyet Politikası:** `FREE_ONLY=true`, `AI_FREE_ONLY=true`, `AI_MAX_COST_USD=0`

## 1. Sunucu Taraflı Güvenlik ve Şifreli Erişim Kapısı
- `server/auth/password.ts`: OWASP uyumlu `crypto.scrypt` (`N=32768, r=8, p=1, keylen=64`) ve `crypto.timingSafeEqual` ile parola doğrulama; zayıf parola algılama (`isWeakPassword`).
- `server/auth/sessions.ts`: HMAC-SHA256 hash'li opak 32-bayt oturum kimlikleri, `HttpOnly`, `SameSite=Lax`, `Secure` (production) çerezler; 30 dk idle ve 12 saat absolute süre.
- `server/auth/rateLimit.ts`: Art arda 5 hatalı girişte 15 dakika kilit + IP tabanlı kayan pencere hız sınırlaması.
- `server/auth/loginPage.ts`: Ana uygulama bundle'ından tamamen izole minimal `/login` giriş sayfası.
- `server/auth/gate.ts`: `AUTH_REQUIRED=true` varsayılanı, production'da gizli anahtar yoksa **fail-closed**, CSRF token doğrulaması (`X-CSRF-Token`), `/assets/aistudio/*` üretim engelleyicisi ve `Cache-Control: no-store`.

## 2. FREE_ONLY_AI_ROUTER ve Doğrulanmış Ücretsiz Sağlayıcılar
- `server/ai/registry.ts`, `server/ai/budget.ts`, `server/ai/router.ts`:
  - **Aktif Ücretsiz Sağlayıcılar:**
    1. **Groq** (`openai/gpt-oss-120b` vb. allowlist, 30 RPM / 1000 RPD / 8K TPM ücretsiz katman)
    2. **OpenRouter** (`openrouter/free` ve `:free` modelleri, 20 RPM / 50 RPD ücretsiz katman)
    3. **Google Gemini** (`gemini-2.5-flash` / `gemini-2.5-flash-lite` ücretsiz katman)
    4. **NVIDIA NIM** (isteğe bağlı kişisel araştırma/prototipleme anahtarı ile)
    5. **Yerel NEXUS Kurallı Motor** (ücretsiz kota/anahtar yoksa sıfır maliyetli deterministik fallback)
  - **Devre Dışı Sağlayıcılar (Ücretsiz Garanti Yok):**
    - `GitHub Models` (30 Temmuz 2026'da kapatıldı)
    - `Cerebras Cloud` (yalnızca 30 günlük $5 deneme ve ödeme yöntemi gerektirir)
    - `Hugging Face Inference` (aylık $0.10 kredi sınırı)
    - `OpenCode Zen` (harici web API kullanımı 403 kısıtlı)
    - `DeepSeek Resmi API` (ücretli API)

## 3. 12 Uzman Ajan ve Canlı Veri Motoru
- `server/intelligence/snapshot.ts`: Canlı Binance Futures/Spot OHLCV + Ticker + Book Spread + Derivatives + Fear & Greed verilerini çeker, mevcut `evaluateSignalEngine` çekirdeğini doğrudan sunucuda çalıştırır ve zaman damgalı `DecisionSnapshot` üretir.
- `server/intelligence/scanner.ts`: Likit USDT paritelerini (`>= 10M USDT` hacim, stablecoin/kaldıraçlı token hariç) sınırlı eşzamanlılıkla (Render Free uyumlu) tarar ve risk ayarlı sıralama üretir.
- `server/intelligence/positions.ts`: Manuel ve Paper pozisyon takibi, kısmi/tam kapanış muhasebesi, PnL ve performans özeti.
- `server/intelligence/commander.ts`: 12 uzman ajan (`Data Guardian`, `Macro Strategist`, `Universe Hunter`, `Trend Architect`, `Reversal Specialist`, `Flow & Derivatives`, `Execution Researcher`, `Quant Validator`, `Portfolio Risk Officer`, `Position Mentor`, `Red Team Critic`, `Commander`) ile kanıta dayalı Türkçe karar sentezi ve `AiNarrativeSchema` doğrulaması. Risk vetosu LLM tarafından aşılamaz.

## 4. Arayüz Entegrasyonu
- `src/components/ai/AiCommanderView.tsx` ve `src/services/aiCommander.ts`: `AI KOMUTAN` sekmesi altında 4 alt görünüm: Sohbet & 12 Ajan, Fırsat Radarı, Pozisyon Mentorü & Paper, Sağlayıcılar & Güvenlik (şifre değiştirme ve çıkış dahil).
- Mevcut tüm Borsa26 sekmeleri (`DASHBOARD`, `GRAFİK`, `TARAYICI`, `KALİBRASYON`, `MAKRO`, `ANALİZ`, `AI ANALİZ`, `VERİ MERKEZİ`, `AYAR`) eksiksiz korunmuştur.
