#!/usr/bin/env bash
# Borsa26 — Oracle Cloud Always Free (Ubuntu 22.04/24.04, Ampere A1) tek seferlik kurulum.
# VM'e SSH ile girdikten sonra:
#   git clone https://github.com/fenerf4444-cpu/Borsa26.git && cd Borsa26
#   bash deploy/oracle/setup.sh
set -euo pipefail
cd "$(dirname "$0")"

echo "==> Docker kuruluyor"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo systemctl enable --now docker

echo "==> 80/443 portları işletim sistemi güvenlik duvarında açılıyor"
# Oracle Ubuntu imajları iptables ile 22 dışındaki her şeyi engeller.
for p in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null \
    || sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport "$p" -j ACCEPT
done
if command -v netfilter-persistent >/dev/null 2>&1; then
  sudo netfilter-persistent save
fi

echo "==> Takas alanı (derleme sırasında bellek taşmasına karşı)"
if ! sudo swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> Ortam değişkenleri"
if [ ! -f .env ]; then
  PUBLIC_IP="$(curl -fsS https://api.ipify.org || true)"
  DEFAULT_DOMAIN="${PUBLIC_IP//./-}.sslip.io"
  read -r -p "Alan adı [${DEFAULT_DOMAIN}]: " DOMAIN
  DOMAIN="${DOMAIN:-$DEFAULT_DOMAIN}"
  cp env.template .env
  sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|; s|^APP_URL=.*|APP_URL=https://${DOMAIN}|" .env
  SECRET="$(openssl rand -hex 32)"
  sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=${SECRET}|" .env
  echo
  echo ">> deploy/oracle/.env oluşturuldu. Render'daki anahtarlarınızı (GROQ_API_KEY,"
  echo ">> APP_PASSWORD_HASH vb.) şimdi bu dosyaya yapıştırın:  nano deploy/oracle/.env"
  echo ">> Sonra bu betiği tekrar çalıştırın."
  exit 0
fi

mkdir -p data
sudo chown -R 1000:1000 data   # konteyner 'node' (uid 1000) kullanıcısıyla çalışır

echo "==> İmaj derleniyor ve başlatılıyor (ilk derleme birkaç dakika sürebilir)"
sudo docker compose --env-file .env up -d --build
sudo docker compose ps
DOMAIN="$(grep '^DOMAIN=' .env | cut -d= -f2)"
echo
echo "Hazır: https://${DOMAIN}  (sertifika ilk açılışta ~30 sn içinde alınır)"
echo "Güncellemek için: bash deploy/oracle/update.sh"
