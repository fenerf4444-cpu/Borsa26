# NEXUS AI COMMANDER — Kurulum ve Yayınlama Rehberi

## 1. Parola Hash ve Session Secret Oluşturma
Şifre hiçbir zaman kaynak koduna veya GitHub'a yazılmaz. Yerel terminalde:

```bash
npx tsx scripts/hash-password.ts
```

Komut `stdin` üzerinden parolanızı ister (ör. başlangıç için `1907`, ilk girişte daha güçlü bir şifreyle değiştirmeniz önerilir) ve şu iki değişkeni üretir:
- `APP_PASSWORD_HASH=scrypt$...`
- `SESSION_SECRET=...`

## 2. Render Environment Ayarları
https://dashboard.render.com/ → **Borsa26** → **Environment** bölümüne şu değişkenleri ekleyin:

- `NODE_ENV=production`
- `AUTH_REQUIRED=true`
- `APP_PASSWORD_HASH=<script çıktısı>`
- `SESSION_SECRET=<script çıktısı>`
- `AI_FREE_ONLY=true`
- `FREE_ONLY=true`
- `AI_MAX_COST_USD=0`
- `AI_DAILY_CALL_LIMIT=60`
- `AI_RPM_LIMIT=4`
- `AI_PRIMARY_PROVIDER=groq`

## 3. Ücretsiz AI Sağlayıcı Anahtarları (İsteğe Bağlı ama Önerilen)
Anahtar girilmese bile sistem yerel NEXUS kurallı motoruyla çalışmaya devam eder. Ücretsiz AI yorumu için aşağıdaki resmi bağlantılardan yalnızca ücretsiz katman anahtarı oluşturup Render Environment'a ekleyin:

- **Groq (Önerilen Birincil):** https://console.groq.com/keys → `GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`
- **OpenRouter (Yedek):** https://openrouter.ai/keys → `OPENROUTER_API_KEY`, `OPENROUTER_MODEL=openrouter/free`
- **Google Gemini (Yedek):** https://aistudio.google.com/apikey → `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`
- **NVIDIA NIM (Opsiyonel):** https://build.nvidia.com/ → `NVIDIA_API_KEY`

## 4. Firebase Kontrolü
https://console.firebase.google.com/ → **Authentication → Settings → Authorized domains** altında `borsa26.onrender.com` alan adının ekli olduğunu doğrulayın.

## 5. Rollback Planı
Yayın sonrası beklenmeyen bir sorun olursa Render Dashboard → **Deploys** üzerinden bir önceki sağlıklı commit'e (`783c74dcb604bfa4caa7d5aedf885cfa44b1cc20`) geri dönün veya `AUTH_REQUIRED=true` koruyarak ortam değişkenlerini kontrol edin.
