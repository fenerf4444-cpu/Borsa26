import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  ShieldAlert,
  Smartphone,
  Vibrate,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AppSettings,
  SignalNotificationDirection,
  SignalNotificationRuleConfig,
  Timeframe,
} from '../types/nexus';
import { DEFAULT_ALERT_RULES } from '../utils/storage';
import {
  ALERT_DIRECTION_OPTIONS,
  ALERT_FORMATION_OPTIONS,
  ALERT_LAYER_OPTIONS,
  ALERT_PANEL_OPTIONS,
  ALERT_TIMEFRAME_OPTIONS,
} from '../engine/notificationEvaluator';
import {
  dispatchSystemBrowserNotification,
  playSignalAlertSound,
  unlockAlertAudio,
} from '../utils/soundAlert';

export interface NotificationModalProps {
  open: boolean;
  onClose: () => void;
  notificationsEnabled: boolean;
  vibrationEnabled: boolean;
  soundAlertsEnabled?: boolean;
  strongSignalAlertsOnly: boolean;
  alertRules?: SignalNotificationRuleConfig;
  onUpdatePrefs: (
    patch: Partial<
      Pick<
        AppSettings,
        | 'notificationsEnabled'
        | 'vibrationEnabled'
        | 'soundAlertsEnabled'
        | 'strongSignalAlertsOnly'
        | 'alertRules'
      >
    >
  ) => void;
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
  soundAlertsEnabled = true,
  strongSignalAlertsOnly,
  alertRules,
  onUpdatePrefs,
  symbol,
  timeframe,
}) => {
  const [perm, setPerm] = useState<BrowserPermState>(() => readNotificationPerm());
  const [requesting, setRequesting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  const rules: SignalNotificationRuleConfig = alertRules ?? DEFAULT_ALERT_RULES;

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

  const updateRules = (patch: Partial<SignalNotificationRuleConfig>) => {
    onUpdatePrefs({
      alertRules: {
        ...rules,
        ...patch,
      },
    });
  };

  const toggleDirection = (dir: SignalNotificationDirection) => {
    const exists = rules.directions.includes(dir);
    if (exists && rules.directions.length <= 1) return; // keep at least one
    const next = exists
      ? rules.directions.filter((d) => d !== dir)
      : [...rules.directions, dir];
    updateRules({ directions: next });
  };

  const toggleTimeframe = (tf: Timeframe) => {
    if (rules.timeframes.length === 0) {
      updateRules({ timeframes: [tf] });
      return;
    }
    const exists = rules.timeframes.includes(tf);
    const next = exists ? rules.timeframes.filter((t) => t !== tf) : [...rules.timeframes, tf];
    updateRules({ timeframes: next });
  };

  const toggleMultiOption = (
    field: 'formations' | 'layers' | 'panels',
    key: string
  ) => {
    const current = rules[field];
    if (key === 'ALL') {
      updateRules({ [field]: ['ALL'] });
      return;
    }
    const withoutAll = current.filter((x) => x !== 'ALL');
    const exists = withoutAll.includes(key);
    const next = exists ? withoutAll.filter((x) => x !== key) : [...withoutAll, key];
    updateRules({ [field]: next.length === 0 ? ['ALL'] : next });
  };

  const requestBrowserPermission = async () => {
    await unlockAlertAudio();
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      setPerm('unsupported');
      setFeedback({
        tone: 'warn',
        text: 'Bu tarayıcı masaüstü/mobil push bildirimlerini desteklemiyor; sesli uyarı ve uygulama içi bildirim aktif kalacaktır.',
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
        if (soundAlertsEnabled) {
          void playSignalAlertSound('TEST');
        }
        setFeedback({
          tone: 'ok',
          text: 'Tarayıcı/telefon bildirim izni verildi. Seçtiğiniz formasyon, katman ve panel sinyallerinde anlık uyarı alacaksınız.',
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
    await unlockAlertAudio();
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

  const handleToggleSound = async () => {
    const next = !soundAlertsEnabled;
    onUpdatePrefs({ soundAlertsEnabled: next });
    if (next) {
      await unlockAlertAudio();
      const played = await playSignalAlertSound('TEST');
      setFeedback({
        tone: 'ok',
        text: played
          ? 'Sesli uyarı aktif edildi ve ses motoru test edildi.'
          : 'Sesli uyarı aktif edildi.',
      });
    }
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
        text: 'Tercih kaydedildi, ancak mevcut tarayıcı/cihaz titreşim API’sini desteklemiyor.',
      });
    }
  };

  const handleSendTest = async () => {
    await unlockAlertAudio();
    let sentPush = false;
    let sentVibrate = false;
    let sentSound = false;

    if (soundAlertsEnabled) {
      sentSound = await playSignalAlertSound('AL');
    }

    if (vibrationEnabled && vibrateSupported) {
      sentVibrate = navigator.vibrate([140, 60, 140]);
    }

    if (
      notificationsEnabled &&
      typeof window !== 'undefined' &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      sentPush = await dispatchSystemBrowserNotification(
        `NEXUS QE · Test Sinyali (${symbol})`,
        `${symbol} (${timeframe}) seçili formasyon/katman/panel bildirim ve ses hattı hazır.`,
        'nexus-qe-test-alert',
        vibrationEnabled ? [140, 60, 140] : undefined
      );
    }

    const activeChannels = [
      sentPush ? 'tarayıcı/telefon bildirimi' : null,
      sentSound ? 'uyarı sesi' : null,
      sentVibrate ? 'titreşim' : null,
    ].filter(Boolean);

    if (activeChannels.length > 0) {
      setFeedback({
        tone: 'ok',
        text: `Test gönderildi (${activeChannels.join(', ')}).${
          !sentPush && notificationsEnabled ? ' Push için tarayıcı iznini onaylayın.' : ''
        }`,
      });
    } else {
      setFeedback({
        tone: 'warn',
        text: 'Test için önce sesli uyarıyı açın veya tarayıcı bildirim iznini onaylayın.',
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
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="nexus-notif-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-[#0b101b] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-500 shrink-0">
              <BellRing className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="nexus-notif-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-white truncate"
              >
                Bildirim Merkezi &amp; Özel Sinyal Kuralları
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Seçtiğiniz formasyon, katman, panel ve zamansallıkta telefon/tarayıcı bildirimi + sesli alarm
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Bildirim penceresini kapat"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 space-y-4 text-xs overflow-y-auto">
          {/* Status Row */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                <Bell className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                <span className="truncate">Tarayıcı/Mobil</span>
              </div>
              <span className={`inline-block px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${permBadge.cls}`}>
                {permBadge.label}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                {soundAlertsEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span className="truncate">Sesli Uyarı</span>
              </div>
              <span
                className={`inline-block px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${
                  soundAlertsEnabled
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500'
                }`}
              >
                {soundAlertsEnabled ? 'Açık (Ses)' : 'Kapalı'}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b101b] p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                <Smartphone className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="truncate">Titreşim</span>
              </div>
              <span
                className={`inline-block px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${
                  vibrateSupported
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500'
                }`}
              >
                {vibrateSupported ? 'Destekli' : 'Yok'}
              </span>
            </div>
          </div>

          {/* Delivery Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 cursor-pointer hover:border-sky-500/40 transition-colors">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  Tarayıcı / Telefon Push
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  Masaüstü ve mobil bildirim tepsisine düşer
                </div>
              </div>
              <input
                type="checkbox"
                checked={notificationsEnabled && perm !== 'denied'}
                onChange={() => void handleTogglePush()}
                className="w-4 h-4 accent-sky-500 rounded cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 cursor-pointer hover:border-amber-500/40 transition-colors">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                  <Volume2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Sesli Sinyal Alarmı</span>
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  AL/DİP yükselir ses, SAT/TEPE alçalan uyarı
                </div>
              </div>
              <input
                type="checkbox"
                checked={soundAlertsEnabled}
                onChange={() => void handleToggleSound()}
                className="w-4 h-4 accent-amber-500 rounded cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 cursor-pointer hover:border-emerald-500/40 transition-colors">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                  <Vibrate className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>Cihaz Titreşimi</span>
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  Telefonda sinyal gelince haptik titreşim
                </div>
              </div>
              <input
                type="checkbox"
                checked={vibrationEnabled}
                onChange={handleToggleVibration}
                className="w-4 h-4 accent-emerald-500 rounded cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 cursor-pointer hover:border-violet-500/40 transition-colors">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  Özel Kural Tarayıcısı Aktif
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  Aşağıdaki formasyon, katman ve panel kurallarını izle
                </div>
              </div>
              <input
                type="checkbox"
                checked={rules.enabled}
                onChange={() => updateRules({ enabled: !rules.enabled })}
                className="w-4 h-4 accent-violet-500 rounded cursor-pointer shrink-0"
              />
            </label>
          </div>

          {/* Custom Filter Rules */}
          <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b101b]/80 p-3">
            {/* 1. Signal Directions */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  1. Sinyal Yönü (AL / SAT / TEPE / DİP)
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  {rules.directions.join(', ')}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {ALERT_DIRECTION_OPTIONS.map((opt) => {
                  const active = rules.directions.includes(opt.key);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => toggleDirection(opt.key)}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                        active
                          ? opt.tone === 'bull'
                            ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                            : 'border-rose-500/60 bg-rose-500/15 text-rose-600 dark:text-rose-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-slate-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Timeframes */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  2. Zamansallıklar
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateRules({
                      timeframes: rules.timeframes.length === 0 ? ['15m', '1h', '4h'] : [],
                    })
                  }
                  className="text-[10px] font-mono font-semibold text-sky-500 hover:underline cursor-pointer"
                >
                  {rules.timeframes.length === 0 ? 'Özel Seç' : 'Tüm Zamanları Seç'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => updateRules({ timeframes: [] })}
                  className={`px-2 py-1 rounded-md border text-[10.5px] font-mono font-bold cursor-pointer ${
                    rules.timeframes.length === 0
                      ? 'border-sky-500 bg-sky-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-slate-500'
                  }`}
                >
                  Tümü
                </button>
                {ALERT_TIMEFRAME_OPTIONS.map((tf) => {
                  const active = rules.timeframes.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => toggleTimeframe(tf)}
                      className={`px-2 py-1 rounded-md border text-[10.5px] font-mono font-bold cursor-pointer ${
                        active
                          ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-slate-500'
                      }`}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Formations */}
            <div className="space-y-1.5">
              <span className="block text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                3. Formasyon Filtresi
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALERT_FORMATION_OPTIONS.map((opt) => {
                  const active = rules.formations.includes(opt.key);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => toggleMultiOption('formations', opt.key)}
                      className={`px-2 py-1 rounded-md border text-[10.5px] font-semibold cursor-pointer ${
                        active
                          ? 'border-violet-500/60 bg-violet-500/15 text-violet-600 dark:text-violet-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-slate-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Layers */}
            <div className="space-y-1.5">
              <span className="block text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                4. Grafik Katmanları
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALERT_LAYER_OPTIONS.map((opt) => {
                  const active = rules.layers.includes(opt.key);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => toggleMultiOption('layers', opt.key)}
                      className={`px-2 py-1 rounded-md border text-[10.5px] font-semibold cursor-pointer ${
                        active
                          ? 'border-teal-500/60 bg-teal-500/15 text-teal-600 dark:text-teal-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-slate-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 5. Panels */}
            <div className="space-y-1.5">
              <span className="block text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                5. Alt İndikatör Panelleri
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALERT_PANEL_OPTIONS.map((opt) => {
                  const active = rules.panels.includes(opt.key);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => toggleMultiOption('panels', opt.key)}
                      className={`px-2 py-1 rounded-md border text-[10.5px] font-semibold cursor-pointer ${
                        active
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-slate-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 6. Scope & Confidence */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-slate-200/80 dark:border-slate-800/80">
              <div className="space-y-1">
                <span className="block text-[10px] font-mono font-bold uppercase text-slate-500">
                  Takip Kapsamı
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { k: 'ACTIVE', l: 'Aktif Coin' },
                      { k: 'WATCHLIST', l: 'İzleme' },
                      { k: 'ALL', l: 'Tümü (Top)' },
                    ] as const
                  ).map((sc) => (
                    <button
                      key={sc.k}
                      type="button"
                      onClick={() => updateRules({ scope: sc.k })}
                      className={`px-1.5 py-1 rounded border text-[10px] font-semibold cursor-pointer ${
                        rules.scope === sc.k
                          ? 'border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-slate-500'
                      }`}
                    >
                      {sc.l}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <span className="block text-[10px] font-mono font-bold uppercase text-slate-500">
                  Minimum Güven Eşiği
                </span>
                <div className="grid grid-cols-4 gap-1">
                  {[60, 70, 78, 85].map((conf) => (
                    <button
                      key={conf}
                      type="button"
                      onClick={() => {
                        updateRules({ minConfidence: conf });
                        onUpdatePrefs({ strongSignalAlertsOnly: conf >= 80 });
                      }}
                      className={`px-1.5 py-1 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
                        rules.minConfidence === conf
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1626] text-slate-500'
                      }`}
                    >
                      %{conf}+
                    </button>
                  ))}
                </div>
              </div>
            </div>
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
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-[#0b101b] shrink-0 text-xs">
          {perm !== 'granted' && perm !== 'unsupported' && (
            <button
              type="button"
              disabled={requesting}
              onClick={() => void requestBrowserPermission()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white font-semibold cursor-pointer transition-colors"
            >
              <BellRing className="w-3.5 h-3.5" />
              <span>{requesting ? 'İzin İsteniyor...' : 'Tarayıcı / Telefon İzni Ver'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSendTest()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/90 hover:border-sky-500 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer transition-colors"
          >
            <Volume2 className="w-3.5 h-3.5 text-amber-500" />
            <span>Test Bildirimi + Ses Gönder</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="sm:w-24 px-3 py-2 rounded-xl bg-slate-900 dark:bg-sky-600 text-white font-semibold cursor-pointer hover:opacity-90"
          >
            Kaydet
          </button>
        </div>
      </div>
    </div>
  );
};
