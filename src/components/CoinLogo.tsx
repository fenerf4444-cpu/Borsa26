import React, { useState } from 'react';
import { extractBaseAsset, getCoinLogoUrls, getSymbolBadgeColor } from '../services/universe';

interface CoinLogoProps {
  symbol: string;
  size?: number;
  className?: string;
}

export const CoinLogo: React.FC<CoinLogoProps> = ({ symbol, size = 24, className = '' }) => {
  const [urlIndex, setUrlIndex] = useState(0);
  const urls = getCoinLogoUrls(symbol);
  const base = extractBaseAsset(symbol).slice(0, 3).toUpperCase();
  const bg = getSymbolBadgeColor(symbol);

  if (urlIndex >= urls.length) {
    return (
      <span
        style={{ width: size, height: size, backgroundColor: bg }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full text-[9px] font-bold tracking-tight text-white select-none ${className}`}
        aria-label={symbol}
      >
        {base}
      </span>
    );
  }

  return (
    <img
      src={urls[urlIndex]}
      alt={symbol}
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setUrlIndex((i) => i + 1)}
      style={{ width: size, height: size }}
      className={`inline-block shrink-0 rounded-full bg-slate-200 dark:bg-slate-800 object-cover ${className}`}
    />
  );
};
