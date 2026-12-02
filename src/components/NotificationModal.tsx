import React, { useEffect, useState } from 'react';
import { Bell, BellRing, CheckCircle2, ShieldAlert, Smartphone, Vibrate, X } from 'lucide-react';
import { Timeframe } from '../types/nexus';

export interface NotificationModalProps {
  open: boolean;
  onClose: () => void;
  notificationsEnabled: boolean;
  vibrationEnabled: boolean;
  strongSignalAlertsOnly: boolean;
  onUpdatePrefs: (patch: {
    notificationsEnabled?: boolean;
    vibrationEnabled?: boolean;
    strongSignalAlertsOnly?: boolean;
  }) => void;
  symbol: string;
  timeframe: Timeframe;
}

type BrowserPermState = NotificationPermission | 'unsupported';

function readNotificationPerm(): BrowserPermState {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export const NotificationModal: React.FC<NotificationModalProps> = ({
  open,
  onClose,
  notificationsEnabled,
  vibrationEnabled,
  strongSignalAlertsOnly,
  onUpdatePrefs,
  symbol,
  timeframe,
}) => {
  const [perm, setPerm] = useState<BrowserPermState>(() => readNotificationPerm());
  const [requesting, setRequesting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  const vibrateSupported =
    typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

  useEffect(() => {
    if (!open) return;
    setPerm(readNotificationPerm());
    setFeedback(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const requestBrowserPermission = async () => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      setPerm('unsupported');
      setFeedback({
        tone: 'warn',
        text: 'Bu tarayıcı masaüstü push bildirimlerini desteklemiyor; uygulama içi bildirim ve titreşim aktif kalacaktır.',
      });
      return;
    }
    setRequesting(true);
    try {
      const result = await Notification.requestPermission();
      setPerm(result);
      if (result === 'granted') {
        onUpdatePrefs({ notificationsEnabled: true });
        if (vibrationEnabled && vibrateSupported) {
          navigator.vibrate([80, 40, 80]);
        }
        setFeedback({
          tone: 'ok',
          text: 'Tarayıcı bildirim izni verildi. Güçlü sinyallerde ve fiyat alarmlarında anlık uyarı alacaksınız.',
        });
      } else if (result === 'denied') {
        onUpdatePrefs({ notificationsEnabled: false });
        setFeedback({
          tone: 'warn',
          text: 'Tarayıcı bildirim izni engellendi. Adres çubuğundaki kilit simgesinden bildirimlere izin verebilirsiniz.',
        });
      } else {
        setFeedback({
          tone: 'warn',
          text: 'Bildirim izni kararı beklemede bırakıldı.',
        });
      }
    } catch {
      setFeedback({
        tone: 'warn',
        text: 'Bildirim izni istenirken tarayıcı kısıtı oluştu.',
      });
    } finally {
      setRequesting(false);
    }
  };

  const handleTogglePush = async () => {
    const next = !notificationsEnabled;
    if (next && perm === 'default') {
      await requestBrowserPermission();
      return;
    }
    if (next && perm === 'denied') {
      setFeedback({
        tone: 'warn',
        text: 'Tarayıcı izni engelli görünüyor; tarayıcı ayarlarından izin verdikten sonra tekrar deneyin.',
      });
      return;
    }
    onUpdatePrefs({ notificationsEnabled: next });
  };

  const handleToggleVibration = () => {
    const next = !vibrationEnabled;
    onUpdatePrefs({ vibrationEnabled: next });
    if (next && vibrateSupported) {
      navigator.vibrate([70, 35, 70]);
      setFeedback({ tone: 'ok', text: 'Cihaz titreşimi aktif edildi.' });
    } else if (next && !vibrateSupported) {
      setFeedback({
        tone: 'warn',
        text: 'Tercih kaydedildi, ancak mevcut tarayıcı/cihaz donanım titreşimi API’sini desteklemiyor.',
      });
    }
  };

  const handleSendTest = () => {
    let sentPush = false;
    let sentVibrate = false;

    if (vibrationEnabled && vibrateSupported) {
      sentVibrate = navigator.vibrate([140, 60, 140]);
    }

    if (
      notificationsEnabled &&
      typeof window !== 'undefined' &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(`NEXUS QE · Test Uyarısı (${symbol})`, {
          body: `${symbol} (${timeframe}) güçlü sinyal ve fiyat alarmı bildirim hattı hazır.`,
          tag: 'nexus-qe-test-alert',
        });
        sentPush = true;
      } catch {
        sentPush = false;
      }
    }

    if (sentPush && sentVibrate) {
      setFeedback({ tone: 'ok', text: 'Test bildirimi ve cihaz titreşimi gönderildi.' });
    } else if (sentPush) {
      setFeedback({ tone: 'ok', text: 'Tarayıcı test bildirimi gönderildi.' });
    } else if (sentVibrate) {
      setFeedback({
        tone: 'ok',
        text: 'Test titreşimi tetiklendi. Tarayıcı bildirimi için izin vermeniz gerekir.',
      });
    } else {
      setFeedback({
        tone: 'warn',
        text: 'Test için önce tarayıcı bildirim iznini onaylayın veya titreşim destekli bir mobil cihaz kullanın.',
      });
    }
  };

  const permBadge =
    perm === 'granted'
      ? {
          cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
          label: 'İzin Verildi',
        }
      : perm === 'denied'
      ? {
          cls: 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400',
          label: 'Engellendi',
        }
      : perm === 'default'
      ? {
          cls: 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400',
          label: 'İzin Bekleniyor',
        }
      : {
          cls: 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500',
          label: 'Desteklenmiyor',
        };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="nexus-notif-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b101b]">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-500 shrink-0">
              <BellRing className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="nexus-notif-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-white truncate"
              >
                Sinyal &amp; Alarm Bildirim Merkezi
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Güçlü AL/SAT sinyalleri ve fiyat alarmları için anlık uyarı
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Bildirim penceresini kapat"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-xs">
          {/* Status Row */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-500">
                <Bell className="w-3.5 h-3.5 text-sky-500" />
                Tarayıcı İzni
              </div>
              <span className={`inline-block px-2 py-0.5 rounded border font-mono text-[10.5px] font-bold ${permBadge.cls}`}>
                {permBadge.label}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-500">
                <Smartphone className="w-3.5 h-3.5 text-emerald-500" />
                Titreşim Donanımı
              </div>
              <span
                className={`inline-block px-2 py-0.5 rounded border font-mono text-[10.5px] font-bold ${
                  vibrateSupported
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500'
                }`}
              >
                {vibrateSupported ? 'Destekleniyor' : 'Cihaz Desteği Yok'}
              </span>
            </div>
          </div>

          {/* Interactive Toggles */}
          <div className="space-y-2">
            <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 cursor-pointer hover:border-sky-500/40 transition-colors">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  Tarayıcı Push Bildirimleri
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Güçlü sinyal ve fiyat hedeflerinde masaüstü/mobil bildirim gösterir
                </div>
              </div>
              <input
                type="checkbox"
                checked={notificationsEnabled && perm !== 'denied'}
                onChange={() => void handleTogglePush()}
                className="w-4 h-4 accent-sky-500 rounded cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 cursor-pointer hover:border-emerald-500/40 transition-colors">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                  <Vibrate className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>Cihaz Titreşimi (Haptik Uyarı)</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Mobil cihazlarda güçlü AL/SAT veya fiyat alarmı kırılımında titreşim tetikler
                </div>
              </div>
              <input
                type="checkbox"
                checked={vibrationEnabled}
                onChange={handleToggleVibration}
                className="w-4 h-4 accent-emerald-500 rounded cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 cursor-pointer hover:border-amber-500/40 transition-colors">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  Yalnızca Güçlü Sinyallerde Bildir (%80+)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Sadece GÜÇLÜ AL / GÜÇLÜ SAT veya Güven ≥ %80 sinyallerinde gürültüsüz uyarır
                </div>
              </div>
              <input
                type="checkbox"
                checked={strongSignalAlertsOnly}
                onChange={() =>
                  onUpdatePrefs({ strongSignalAlertsOnly: !strongSignalAlertsOnly })
                }
                className="w-4 h-4 accent-amber-500 rounded cursor-pointer shrink-0"
              />
            </label>
          </div>

          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] leading-snug ${
                feedback.tone === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {feedback.tone === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
            {perm !== 'granted' && perm !== 'unsupported' && (
              <button
                type="button"
                disabled={requesting}
                onClick={() => void requestBrowserPermission()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white font-semibold cursor-pointer transition-colors"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>{requesting ? 'İzin İsteniyor...' : 'Bildirim İzni Ver'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSendTest}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 hover:border-sky-500 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer transition-colors"
            >
              <Vibrate className="w-3.5 h-3.5 text-sky-500" />
              <span>Test Bildirimi Gönder</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
