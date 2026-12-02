import React, { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  Maximize2,
  Share2,
  ShieldAlert,
  X,
} from 'lucide-react';
import { SignalAssessment, Timeframe } from '../types/nexus';
import { formatPct, formatPrice } from '../utils/format';

export interface ChartCaptureOptions {
  showSub1: boolean;
  showSub2: boolean;
  showGuideHeader: boolean;
}

interface ChartShareModalProps {
  open: boolean;
  onClose: () => void;
  onEnterCaptureMode: (opts: ChartCaptureOptions) => void;
  symbol: string;
  timeframe: Timeframe;
  livePrice: number;
  pct24h: number | null;
  theme: 'dark' | 'light';
  assessment: SignalAssessment | null;
  activeOverlayLabels: string[];
  subPanel1Label: string;
  subPanel1Summary: string;
  subPanel2Label: string | null;
  subPanel2Summary: string | null;
  captureCanvases: () => {
    main: HTMLCanvasElement | null;
    sub1: HTMLCanvasElement | null;
    sub2: HTMLCanvasElement | null;
  };
}

function drawRoundedPanelHeader(
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  barHeight: number,
  scale: number,
  isDark: boolean,
  title: string,
  summary: string
) {
  ctx.fillStyle = isDark ? '#0f1626' : '#f1f5f9';
  ctx.fillRect(0, y, width, barHeight);

  ctx.fillStyle = isDark ? '#1e293b' : '#cbd5e1';
  ctx.fillRect(0, y, width, Math.max(1, Math.round(scale)));
  ctx.fillRect(0, y + barHeight - Math.max(1, Math.round(scale)), width, Math.max(1, Math.round(scale)));

  const padX = Math.round(16 * scale);
  const fontSize = Math.round(12 * scale);
  ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.textBaseline = 'middle';

  ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
  ctx.fillText(title, padX, y + barHeight / 2, width * 0.46);

  if (summary) {
    ctx.font = `600 ${Math.round(11 * scale)}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.fillStyle = isDark ? '#38bdf8' : '#0284c7';
    ctx.textAlign = 'right';
    ctx.fillText(summary, width - padX, y + barHeight / 2, width * 0.48);
    ctx.textAlign = 'left';
  }
}

export const ChartShareModal: React.FC<ChartShareModalProps> = ({
  open,
  onClose,
  onEnterCaptureMode,
  symbol,
  timeframe,
  livePrice,
  pct24h,
  theme,
  assessment,
  activeOverlayLabels,
  subPanel1Label,
  subPanel1Summary,
  subPanel2Label,
  subPanel2Summary,
  captureCanvases,
}) => {
  const [includeSub1, setIncludeSub1] = useState(true);
  const [includeSub2, setIncludeSub2] = useState(Boolean(subPanel2Label));
  const [includeGuideHeader, setIncludeGuideHeader] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  useEffect(() => {
    setIncludeSub2(Boolean(subPanel2Label));
  }, [subPanel2Label]);

  const buildCompositeCanvas = useCallback((): HTMLCanvasElement | null => {
    const { main, sub1, sub2 } = captureCanvases();
    if (!main || main.width === 0 || main.height === 0) return null;

    const isDark = theme === 'dark';
    const targetW = Math.max(main.width, sub1?.width ?? 0, sub2?.width ?? 0, 1080);
    const scale = targetW / 960;

    const mainH = Math.round(main.height * (targetW / main.width));
    const useSub1 = includeSub1 && sub1 && sub1.width > 0 && sub1.height > 0;
    const useSub2 = includeSub2 && subPanel2Label && sub2 && sub2.width > 0 && sub2.height > 0;

    const subBarH = Math.round(34 * scale);
    const sub1H = useSub1 ? Math.round(sub1.height * (targetW / sub1.width)) : 0;
    const sub2H = useSub2 ? Math.round(sub2.height * (targetW / sub2.width)) : 0;
    const headerH = includeGuideHeader ? Math.round(62 * scale) : Math.round(42 * scale);
    const footerH = Math.round(28 * scale);

    const totalH =
      headerH +
      mainH +
      (useSub1 ? subBarH + sub1H : 0) +
      (useSub2 ? subBarH + sub2H : 0) +
      footerH;

    const out = document.createElement('canvas');
    out.width = targetW;
    out.height = totalH;
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    // Background
    ctx.fillStyle = isDark ? '#090d16' : '#ffffff';
    ctx.fillRect(0, 0, targetW, totalH);

    // Header strip
    ctx.fillStyle = isDark ? '#0b101b' : '#f8fafc';
    ctx.fillRect(0, 0, targetW, headerH);
    ctx.fillStyle = isDark ? '#1e293b' : '#cbd5e1';
    ctx.fillRect(0, headerH - Math.max(1, Math.round(scale)), targetW, Math.max(1, Math.round(scale)));

    const padX = Math.round(18 * scale);
    ctx.textBaseline = 'middle';

    // Left: Symbol + Timeframe + Price + 24h %
    const priceText = `$${formatPrice(livePrice)}`;
    const pctText = pct24h !== null ? formatPct(pct24h) : '';
    const leftTitleY = includeGuideHeader ? Math.round(22 * scale) : Math.round(headerH / 2);

    ctx.font = `800 ${Math.round(17 * scale)}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
    const symPart = `${symbol} · ${timeframe}`;
    ctx.fillText(symPart, padX, leftTitleY);
    const symWidth = ctx.measureText(symPart).width;

    ctx.font = `700 ${Math.round(15 * scale)}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.fillStyle = isDark ? '#e2e8f0' : '#1e293b';
    const priceX = padX + symWidth + Math.round(14 * scale);
    ctx.fillText(priceText, priceX, leftTitleY);
    const priceWidth = ctx.measureText(priceText).width;

    if (pctText) {
      ctx.font = `700 ${Math.round(13 * scale)}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
      ctx.fillStyle = (pct24h ?? 0) >= 0 ? '#10b981' : '#f43f5e';
      ctx.fillText(pctText, priceX + priceWidth + Math.round(10 * scale), leftTitleY);
    }

    // Right: Directional Signal Guidance (if enabled)
    if (includeGuideHeader && assessment) {
      const verdictText =
        assessment.simpleVerdict.action !== 'BEKLE'
          ? `${assessment.simpleVerdict.badgeText} · Güven %${assessment.confidence}`
          : `NÖTR · Güven %${assessment.confidence}`;
      ctx.font = `800 ${Math.round(13 * scale)}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
      ctx.fillStyle =
        assessment.simpleVerdict.action === 'AL'
          ? '#10b981'
          : assessment.simpleVerdict.action === 'SAT'
          ? '#f43f5e'
          : isDark
          ? '#94a3b8'
          : '#64748b';
      ctx.textAlign = 'right';
      ctx.fillText(verdictText, targetW - padX, leftTitleY);
      ctx.textAlign = 'left';

      // Second line: Active overlay indicators & formations
      const overlayLine =
        activeOverlayLabels.length > 0
          ? `Yönlendiriciler: ${activeOverlayLabels.join(' · ')}`
          : 'Temiz Fiyat & Trend Görünümü';
      ctx.font = `500 ${Math.round(11 * scale)}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = isDark ? '#94a3b8' : '#475569';
      ctx.fillText(overlayLine, padX, Math.round(44 * scale), targetW - padX * 2);
    }

    let cursorY = headerH;

    // Main Price Chart
    ctx.drawImage(main, 0, cursorY, targetW, mainH);
    cursorY += mainH;

    // SubPanel 1
    if (useSub1 && sub1) {
      drawRoundedPanelHeader(
        ctx,
        targetW,
        cursorY,
        subBarH,
        scale,
        isDark,
        subPanel1Label,
        subPanel1Summary
      );
      cursorY += subBarH;
      ctx.drawImage(sub1, 0, cursorY, targetW, sub1H);
      cursorY += sub1H;
    }

    // SubPanel 2
    if (useSub2 && sub2 && subPanel2Label) {
      drawRoundedPanelHeader(
        ctx,
        targetW,
        cursorY,
        subBarH,
        scale,
        isDark,
        subPanel2Label,
        subPanel2Summary ?? ''
      );
      cursorY += subBarH;
      ctx.drawImage(sub2, 0, cursorY, targetW, sub2H);
      cursorY += sub2H;
    }

    // Minimal clean footer
    ctx.fillStyle = isDark ? '#0b101b' : '#f8fafc';
    ctx.fillRect(0, cursorY, targetW, footerH);
    ctx.fillStyle = isDark ? '#1e293b' : '#cbd5e1';
    ctx.fillRect(0, cursorY, targetW, Math.max(1, Math.round(scale)));

    const nowStr = new Date().toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    ctx.font = `600 ${Math.round(10 * scale)}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.fillStyle = isDark ? '#64748b' : '#64748b';
    ctx.fillText(`NEXUS QE · ${symbol} (${timeframe})`, padX, cursorY + footerH / 2);
    ctx.textAlign = 'right';
    ctx.fillText(nowStr, targetW - padX, cursorY + footerH / 2);
    ctx.textAlign = 'left';

    return out;
  }, [
    captureCanvases,
    theme,
    includeSub1,
    includeSub2,
    includeGuideHeader,
    subPanel2Label,
    symbol,
    timeframe,
    livePrice,
    pct24h,
    assessment,
    activeOverlayLabels,
    subPanel1Label,
    subPanel1Summary,
    subPanel2Summary,
  ]);

  useEffect(() => {
    if (!open) {
      setPreviewUrl(null);
      setFeedback(null);
      return;
    }
    const timer = setTimeout(() => {
      try {
        const canvas = buildCompositeCanvas();
        if (canvas) {
          setPreviewUrl(canvas.toDataURL('image/png'));
        }
      } catch {
        setFeedback({
          tone: 'warn',
          text: 'Grafik görüntüsü yakalanırken tarayıcı kısıtı oluştu; Tam Ekran Temiz Modu kullanabilirsiniz.',
        });
      }
    }, 60);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, buildCompositeCanvas, onClose]);

  if (!open) return null;

  const fileName = `NEXUS-${symbol}-${timeframe}-${new Date().toISOString().slice(0, 10)}.png`;

  const handleDownloadPng = () => {
    const canvas = buildCompositeCanvas();
    if (!canvas) {
      setFeedback({ tone: 'warn', text: 'Grafik henüz yüklenmedi.' });
      return;
    }
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setFeedback({ tone: 'ok', text: `${fileName} cihazınıza indirildi.` });
    }, 'image/png');
  };

  const handleShareOrCopy = () => {
    const canvas = buildCompositeCanvas();
    if (!canvas) {
      setFeedback({ tone: 'warn', text: 'Grafik henüz yüklenmedi.' });
      return;
    }
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], fileName, { type: 'image/png' });

      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        (!navigator.canShare || navigator.canShare({ files: [file] }))
      ) {
        try {
          await navigator.share({
            files: [file],
            title: `${symbol} (${timeframe}) Grafik Analizi`,
            text: `${symbol} · ${timeframe} · $${formatPrice(livePrice)}`,
          });
          setFeedback({ tone: 'ok', text: 'Grafik paylaşım ekranı açıldı.' });
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }

      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof ClipboardItem !== 'undefined'
      ) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          setFeedback({ tone: 'ok', text: 'Grafik görseli panoya kopyalandı.' });
          return;
        } catch {
          // fallback below
        }
      }

      handleDownloadPng();
    }, 'image/png');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="nexus-share-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[92dvh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b101b] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-500 shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="nexus-share-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-white truncate"
              >
                Grafik Kaydet &amp; Paylaş ({symbol} · {timeframe})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Bildirim çubuğu ve menüler olmadan temiz fiyat + indikatör paylaşım çıktısı
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3.5 flex-1">
          {/* Panel Selection Checkboxes */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] px-2.5 py-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeGuideHeader}
                onChange={() => setIncludeGuideHeader((v) => !v)}
                className="accent-sky-500"
              />
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Zaman Dilimi &amp; Yönlendirici Başlık
              </span>
            </label>

            <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] px-2.5 py-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSub1}
                onChange={() => setIncludeSub1((v) => !v)}
                className="accent-sky-500"
              />
              <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[240px]">
                İndikatör 1 ({subPanel1Label})
              </span>
            </label>

            {subPanel2Label && (
              <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSub2}
                  onChange={() => setIncludeSub2((v) => !v)}
                  className="accent-sky-500"
                />
                <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[240px]">
                  İndikatör 2 ({subPanel2Label})
                </span>
              </label>
            )}
          </div>

          {/* Live Composite Preview */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#060910] p-2 flex items-center justify-center min-h-[220px]">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt={`${symbol} ${timeframe} paylaşım önizlemesi`}
                className="w-full h-auto max-h-[52dvh] object-contain rounded-lg shadow-sm"
              />
            ) : (
              <div className="text-xs font-mono text-slate-500 py-10">
                Grafik önizlemesi hazırlanıyor...
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                feedback.tone === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {feedback.tone === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b101b] shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onEnterCaptureMode({
                showSub1: includeSub1,
                showSub2: includeSub2 && Boolean(subPanel2Label),
                showGuideHeader: includeGuideHeader,
              });
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-sky-500 text-slate-800 dark:text-slate-100 text-xs font-semibold cursor-pointer transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5 text-sky-500" />
            <span>Tam Ekran Temiz Görünüm</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShareOrCopy}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer transition-colors"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Paylaş / Kopyala</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PNG Kaydet</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
