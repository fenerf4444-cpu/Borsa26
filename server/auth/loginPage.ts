export function renderLoginPageHtml(configMissing: boolean): string {
  const banner = configMissing
    ? `<div class="alert alert-warn">Sunucu kimlik doğrulama yapılandırması eksik (<code>APP_PASSWORD_HASH</code> / <code>SESSION_SECRET</code>). Render Environment üzerinden tanımlayın.</div>`
    : '';

  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>NEXUS QE — Güvenli Giriş</title>
  <meta name="robots" content="noindex,nofollow" />
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at 20% 20%, #0f1c36 0%, #070b14 60%, #05080f 100%);
      color: #e2e8f0;
    }
    .card {
      width: 100%;
      max-width: 400px;
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(56, 189, 248, 0.18);
      border-radius: 16px;
      padding: 28px 24px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      backdrop-filter: blur(12px);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #38bdf8;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.25);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 14px;
    }
    h1 {
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #f8fafc;
      margin-bottom: 6px;
    }
    .sub {
      font-size: 13px;
      color: #94a3b8;
      line-height: 1.5;
      margin-bottom: 22px;
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      color: #cbd5e1;
      margin-bottom: 8px;
    }
    .input-wrap {
      position: relative;
      margin-bottom: 16px;
    }
    input[type="password"], input[type="text"] {
      width: 100%;
      padding: 12px 44px 12px 14px;
      border-radius: 10px;
      border: 1px solid rgba(148, 163, 184, 0.25);
      background: rgba(2, 6, 23, 0.75);
      color: #f8fafc;
      font-size: 15px;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    input:focus {
      border-color: #38bdf8;
      box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.18);
    }
    .toggle-btn {
      position: absolute;
      right: 10px;
      top: 50%;
      transform: translateY(-50%);
      background: transparent;
      border: none;
      color: #94a3b8;
      cursor: pointer;
      font-size: 12px;
      padding: 4px 6px;
    }
    .submit-btn {
      width: 100%;
      padding: 12px 16px;
      border-radius: 10px;
      border: none;
      background: linear-gradient(135deg, #0284c7, #2563eb);
      color: #ffffff;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: opacity 0.15s ease, transform 0.1s ease;
    }
    .submit-btn:hover:not(:disabled) { opacity: 0.94; }
    .submit-btn:active:not(:disabled) { transform: scale(0.99); }
    .submit-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .alert {
      margin-top: 14px;
      padding: 10px 12px;
      border-radius: 10px;
      font-size: 12.5px;
      line-height: 1.45;
    }
    .alert-err {
      background: rgba(244, 63, 94, 0.12);
      border: 1px solid rgba(244, 63, 94, 0.35);
      color: #fda4af;
      display: none;
    }
    .alert-warn {
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.35);
      color: #fcd34d;
      margin-bottom: 16px;
    }
    .footer-note {
      margin-top: 18px;
      font-size: 11px;
      color: #64748b;
      text-align: center;
      line-height: 1.45;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">NEXUS QE 4.0 · ÖZEL TERMİNAL</div>
    <h1>Kişisel Erişim Kapısı</h1>
    <p class="sub">Canlı piyasa verileri, AI Komutan ve analiz araçlarına erişmek için terminal şifrenizi girin.</p>
    ${banner}
    <form id="login-form" autocomplete="off">
      <label for="password">Erişim Şifresi</label>
      <div class="input-wrap">
        <input id="password" name="password" type="password" required autofocus placeholder="••••••••" />
        <button type="button" class="toggle-btn" id="toggle-vis" aria-label="Şifreyi göster">Göster</button>
      </div>
      <button type="submit" class="submit-btn" id="submit-btn" ${configMissing ? 'disabled' : ''}>Terminali Aç</button>
      <div class="alert alert-err" id="error-box" role="alert"></div>
    </form>
    <p class="footer-note">HttpOnly oturum koruması aktif · 5 hatalı denemede geçici kilit uygulanır.</p>
  </main>
  <script>
    (function () {
      var form = document.getElementById('login-form');
      var pwd = document.getElementById('password');
      var btn = document.getElementById('submit-btn');
      var err = document.getElementById('error-box');
      var toggle = document.getElementById('toggle-vis');

      toggle.addEventListener('click', function () {
        var isPwd = pwd.type === 'password';
        pwd.type = isPwd ? 'text' : 'password';
        toggle.textContent = isPwd ? 'Gizle' : 'Göster';
      });

      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        err.style.display = 'none';
        btn.disabled = true;
        btn.textContent = 'Doğrulanıyor...';
        try {
          var res = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ password: pwd.value })
          });
          var data = await res.json().catch(function () { return {}; });
          if (res.ok && data.ok) {
            window.location.replace('/');
            return;
          }
          err.textContent = data.error || 'Giriş başarısız.';
          err.style.display = 'block';
          pwd.value = '';
          pwd.focus();
        } catch (ex) {
          err.textContent = 'Sunucuya bağlanılamadı.';
          err.style.display = 'block';
        } finally {
          btn.disabled = false;
          btn.textContent = 'Terminali Aç';
        }
      });
    })();
  </script>
</body>
</html>`;
}
