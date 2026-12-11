#!/usr/bin/env bash
# GitHub'daki son sürümü çekip uygulamayı yeniden başlatır. Veriler (./data) korunur.
set -euo pipefail
cd "$(dirname "$0")/../.."
git pull --ff-only
cd deploy/oracle
sudo docker compose up -d --build
sudo docker image prune -f >/dev/null
sudo docker compose ps
