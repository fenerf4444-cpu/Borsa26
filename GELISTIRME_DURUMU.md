# GELİŞTİRME DURUMU — Borsa26 NEXUS AI COMMANDER

**Tarih:** 2026-11-27  
**Depo:** `C:\Users\sinan\.gemini\antigravity\scratch\Borsa26` (`feature/nexus-ai-commander` dalı)  
**Baseline Yedek Dalı:** `main` (`783c74dcb604bfa4caa7d5aedf885cfa44b1cc20`)

## Tamamlanan ve Doğrulanan İşlemler
1. **Güvenli Yedek ve Dal Yapısı:** `main` dalı bozulmadan korundu; tüm geliştirmeler `feature/nexus-ai-commander` dalında yapıldı.
2. **Sunucu Taraflı Şifreli Giriş ve Güvenlik (`server/auth/*`):**
   - `scrypt` parola doğrulaması (`scripts/hash-password.ts` ile `stdin` üzerinden hash üretimi; şifre kaynak koduna yazılmadı).
   - `HttpOnly`, `SameSite=Lax`, `Secure` (production) oturum çerezleri, 30 dk idle / 12 saat absolute süre, çıkışta oturum iptali, şifre değiştirmede tüm oturumların iptali.
   - Art arda 5 hatalı girişte 15 dakika geçici kilit + IP hız sınırı + CSRF token (`X-CSRF-Token`) + güvenlik başlıkları + `public/assets/aistudio/*` üretim erişim engeli.
   - Production'da secret yoksa fail-closed davranış.
3. **Ücretsiz AI Sağlayıcı Araştırması ve `FREE_ONLY_AI_ROUTER` (`server/ai/*`):**
   - Resmi dokümanlardan doğrulanan kalıcı ücretsiz sağlayıcılar: **Groq** (`openai/gpt-oss-120b`), **OpenRouter** (`openrouter/free` / `:free`), **Google Gemini** (`gemini-2.5-flash`), **NVIDIA NIM** (kişisel araştırma), **Yerel NEXUS Kurallı Motor** (sıfır maliyetli fallback).
   - Ücretsiz garantisi olmayan/kapanan sağlayıcılar devre dışı bırakıldı: **GitHub Models** (30 Temmuz 2026'da kapatıldı), **Cerebras** (yalnızca 30 günlük $5 deneme + kart gereksinimi), **Hugging Face** ($0.10/ay sınır), **OpenCode Zen** (403 kısıtı), **DeepSeek Resmi API** (ücretli).
   - Ücretli modele geçiş kesinlikle engellendi (`AI_FREE_ONLY=true`, `AI_MAX_COST_USD=0`), günlük/dakikalık kota, circuit breaker ve single-flight önbellek eklendi.
4. **12 Uzman Ajan ve Finansal Karar Merkezi (`server/intelligence/*`):**
   - `Data Guardian`, `Macro Strategist`, `Universe Hunter`, `Trend Architect`, `Reversal Specialist`, `Flow & Derivatives`, `Execution Researcher`, `Quant Validator`, `Portfolio Risk Officer`, `Position Mentor`, `Red Team Critic`, `Commander`.
   - Mevcut `evaluateSignalEngine` çekirdeği doğrudan sunucuda yeniden kullanıldı; her işlem adayında giriş aralığı, hedefler, stop-loss, geçersizlik koşulu, net R/R ve risk vetosu üretildi.
5. **Arayüz (`src/components/ai/AiCommanderView.tsx`, `TopNav.tsx`, `App.tsx`):**
   - `AI KOMUTAN` sekmesi eklendi; sohbet, 12 ajan raporu, canlı fırsat radarı, manuel/paper pozisyon mentorü ve şifre değiştirme ekranı kuruldu.
   - Mevcut tüm sekmeler ve grafik/tarayıcı/kalibrasyon yetenekleri korundu.
6. **Doğrulama:**
   - `npm run lint` (PASS), `npm run build` (PASS), `verify-nq4.ts` (PASS), `verify-data-brain.ts` (PASS), `verify-ai-commander.ts` (PASS).
   - Yerel üretim sunucusunda (`http://127.0.0.1:3099/`) tarayıcı ile login (`1907`), AI Komutan sohbeti, canlı Binance taraması ve 390px mobil görünüm test edildi (PASS).

## Kullanıcı İşlemi Bekleyen Adımlar (Canlı Yayın İçin)
Aşağıdaki adımlar bilgisayarınızda/tarayıcınızda ilgili hesap oturumları açık olmadığı için sizin tarafınızdan yapılmalıdır:
1. **GitHub Push / Merge:** Yerelde `gh auth login` (veya GitHub kimlik doğrulaması) yaptıktan sonra `feature/nexus-ai-commander` dalını GitHub'a gönderin ve `main` ile birleştirin.
2. **Parola Hash Üretimi:** Proje klasöründe `npx tsx scripts/hash-password.ts` çalıştırıp `1907` (veya seçeceğiniz güçlü şifre) için `APP_PASSWORD_HASH` ve `SESSION_SECRET` üretin.
3. **Render Environment:** `https://dashboard.render.com/` → **Borsa26** → **Environment** içine `AUTH_REQUIRED=true`, `APP_PASSWORD_HASH`, `SESSION_SECRET`, `AI_FREE_ONLY=true`, `FREE_ONLY=true`, `AI_MAX_COST_USD=0` ve (isteğe bağlı) ücretsiz `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `GEMINI_API_KEY` ekleyin.
4. **Canlı Doğrulama:** Render deploy tamamlandıktan sonra `https://borsa26.onrender.com/` adresini açıp şifre ekranını ve ilk giriş sonrası şifre güçlendirmeyi tamamlayın.
