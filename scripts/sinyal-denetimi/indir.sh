#!/usr/bin/env bash
# Binance resmi aylık spot kline arşivini indirir (data.binance.vision, S3 kaynağı).
# Kullanım: BINANCE_DATA=/tmp/bdata bash scripts/sinyal-denetimi/indir.sh
set -euo pipefail
OUT="${BINANCE_DATA:-/tmp/bdata}"
BASE="https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/spot/monthly/klines"
for s in BTCUSDT ETHUSDT SOLUSDT BNBUSDT XRPUSDT DOGEUSDT; do
  for tf in 1h 4h; do
    mkdir -p "$OUT/$s/$tf"
    for y in 2025 2026; do for m in 01 02 03 04 05 06 07 08 09 10 11 12; do
      [ "$y$m" -gt 202611 ] && continue
      f="$s-$tf-$y-$m.zip"
      curl -sf -m 60 -o "$OUT/$s/$tf/$f" "$BASE/$s/$tf/$f" && unzip -o -q "$OUT/$s/$tf/$f" -d "$OUT/$s/$tf" && rm "$OUT/$s/$tf/$f"
    done; done
  done
done
echo "Veri: $OUT"
