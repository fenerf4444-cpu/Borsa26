# Borsa26 — Uyumayan Ücretsiz Barındırma

Render Free, 15 dakika istek gelmezse uygulamayı uyutur; tekrar açılması ~1 dakika sürer.
Uyurken **Pozisyon Bekçisi (watchdog) ve tarayıcı da durur**, ayrıca her yeniden başlatmada
`positions.json`, alarmlar ve kalibrasyon dosyaları silinir.

## Seçenekler (12 Aralık 2026'da yeniden kontrol edildi)

| Platform | Uyur mu? | Güç | Kart | Not |
|---|---|---|---|---|
| **Oracle Cloud Always Free (önerilen)** | Hayır, gerçek sanal sunucu | 2 OCPU, 12 GB RAM (Ampere A1) | Evet (doğrulama, ön ödemeli kart olmaz) | Render'dan ~20 kat CPU. Kalıcı disk var. Bölge: **Frankfurt** |
| Render Free (şu anki) | 15 dk boşta kalınca uyur, ~1 dk'da uyanır | 0.1 CPU, 512 MB | Hayır | Dış ping ile uyanık tutulabilir; veri her dağıtımda silinir |
| Koyeb Free | 1 saat boşta kalınca uyur, saniyeler içinde uyanır | 0.1 vCPU, 512 MB | Evet ($29 geçici provizyon) | Frankfurt seçilebilir. Uyanması hızlı ama güç Render ile aynı |
| Railway Free | Giden trafik yoksa uyur; aylık $5 kredi bitince durur | 1 vCPU, 0.5 GB | Hayır | 7/24 çalışan bu uygulamada $5 ay bitmeden tükenir |
| Fly.io | – | – | 7 gün sonra evet | 23 Kasım 2026'dan beri yalnızca $5/ay kullanım kredisi; sürekli ücretsiz değil |
| Hugging Face Spaces | – | – | – | Temmuz 2026'dan beri Docker Space ücretsiz hesapta açılamıyor (PRO gerekir) |
| Google Cloud Run / Azure Container Apps | İstek yokken sıfıra iner | İstek başına | Evet | Arka planda çalışan bekçi/tarayıcı durur; uygun değil |
| Vercel / Cloudflare / Google e2-micro | – | – | – | ABD IP'leri veya sunucusuz yapı nedeniyle Binance vadeli API'si `451` engeline takılır |

Kısacası Render'dan gerçekten daha hızlı olup ücretsiz kalan tek seçenek Oracle. Daha hızlı olan
her seçenek kart doğrulaması istiyor.

## Uygulamanın kendisi de daha hızlı açılıyor

`npm run build` artık sunucuyu da `server.bundle.mjs` dosyasına önceden derliyor, `npm start` onu
düz Node ile çalıştırıyor. Önceden her açılışta `tsx` tüm TypeScript'i yeniden derliyordu.
Ölçüm (tek çekirdek): `/api/health` cevabına kadar **1,1 sn → 0,25 sn**, bellek **~195 MB → ~80 MB**.
Render'ın 0.1 CPU'sunda bu fark onlarca saniyeye denk gelir ve 512 MB sınırında çökme riskini azaltır.
Paket dosyası yoksa `npm start` eskisi gibi `tsx server.ts` ile çalışır.

Render'da *Build Command* `npm install --legacy-peer-deps && npm run build`, *Start Command*
`npm start` olmalı. (Düz `npm install` bu projede Vite 8 ile esbuild arasındaki peer-dependency
çakışması yüzünden hata verir; Bun kullanıyorsanız `bun install --frozen-lockfile && bun run build`.)

**Binance notu:** Binance; ABD, Kanada (Ontario), İngiltere ve Hollanda gibi bölgelerden ve bazı
veri merkezi IP'lerinden gelen istekleri `451 Restricted location` ile reddeder. Bu yüzden Oracle'da
ana bölge olarak **Germany Central (Frankfurt)** seçin. Ana bölge sonradan değiştirilemez.

## A) Oracle Cloud Always Free kurulumu (~20 dk)

1. **Hesap:** https://www.oracle.com/cloud/free/ → kayıt olun, *Home Region* = **Germany Central (Frankfurt)**.
   Kart yalnızca doğrulama içindir; hesabı *Pay As You Go*'ya yükseltmedikçe ücret çıkmaz.
2. **VM oluşturun:** Compute → Instances → *Create instance*
   - Image: **Canonical Ubuntu 24.04**
   - Shape: **Ampere → VM.Standard.A1.Flex**, 2 OCPU, 12 GB (Always Free sınırı)
   - Networking: *Assign a public IPv4 address* açık
   - SSH anahtarını indirin.
   - "Out of host capacity" hatası alırsanız başka *Availability Domain* deneyin veya birkaç saat sonra tekrar deneyin.
3. **Portları açın:** Instance → Subnet → *Default Security List* → *Add Ingress Rules*:
   kaynak `0.0.0.0/0`, TCP, hedef port `80` ve `443`.
4. **Kurulum:**
   ```bash
   ssh -i anahtar.key ubuntu@<GENEL_IP>
   git clone https://github.com/fenerf4444-cpu/Borsa26.git && cd Borsa26
   bash deploy/oracle/setup.sh      # 1. çalıştırma: .env oluşturur
   nano deploy/oracle/.env          # Render'daki APP_PASSWORD_HASH, GROQ_API_KEY vb. yapıştırın
   bash deploy/oracle/setup.sh      # 2. çalıştırma: derler ve başlatır
   ```
   Alan adınız yoksa betik `130-61-12-34.sslip.io` biçiminde ücretsiz bir adres önerir; Caddy
   bunun için otomatik Let's Encrypt HTTPS sertifikası alır.
5. **Binance erişimini doğrulayın:**
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://fapi.binance.com/fapi/v1/ping   # 200 olmalı
   ```
6. **Güncelleme:** her yeni sürümde `bash deploy/oracle/update.sh` (veriler `deploy/oracle/data/` içinde korunur).

Notlar
- Oracle, 7 gün boyunca CPU/ağ/bellek kullanımı %20'nin altında kalan Always Free VM'leri geri alabilir.
  Bekçi ve tarayıcı sürekli çalıştığı için bu genelde sorun olmaz; yine de hesabınıza ayda bir giriş yapın.
- Konteyner çökerse Docker otomatik yeniden başlatır (`restart: unless-stopped` + sağlık kontrolü).

## B) Render'da kalırsanız: uyanık tutma

Depoda `.github/workflows/keep-alive.yml` görevi zaten var; `/api/health` adresine 10 dakikada bir
istek atar. GitHub zamanlanmış görevleri yoğunlukta 15 dakikadan fazla gecikebildiği için ek güvence olarak:

1. https://cron-job.org veya https://uptimerobot.com üzerinde ücretsiz hesap açın.
2. Yeni izleyici: `https://borsa26.onrender.com/api/health`, her **10 dakikada** bir (GET).
3. Render ayda 750 ücretsiz saat verir; tek servis 7/24 ≈ 744 saat eder. **Render'da başka ücretsiz
   servis çalıştırmayın**, yoksa saat biter ve servis ay sonuna kadar askıya alınır.

Bu yöntem uyumayı çözer ama Render'ın geçici diski nedeniyle her yeniden dağıtımda pozisyonlar yine sıfırlanır.

Oracle'a geçtikten sonra GitHub → Settings → Secrets and variables → Actions → Variables altında
`KEEPALIVE_URL` değişkenini `https://<alan-adınız>/api/health` yapın ya da Actions sekmesinden
"Keep Render awake" görevini devre dışı bırakın.

## Ortam değişkenleri (yeni)

| Değişken | Açıklama |
|---|---|
| `NEXUS_DATA_DIR` | Pozisyon/alarm/kalibrasyon/veri seti klasörü. Varsayılan `./nexus-data`; Docker'da `/data` (kalıcı birim). |
| `TRUST_PROXY` | Önündeki vekil sunucu sayısı (varsayılan `1`: Render yönlendiricisi veya Caddy). Giriş kilidinin gerçek istemci IP'sini görmesi için. |
