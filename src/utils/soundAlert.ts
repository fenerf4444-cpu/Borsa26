import { SignalNotificationDirection } from '../types/nexus';

let sharedAudioCtx: AudioContext | null = null;
let swRegisterPromise: Promise<ServiceWorkerRegistration | null> | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx) return sharedAudioCtx;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedAudioCtx = new Ctor();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export async function unlockAlertAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export async function playSignalAlertSound(
  kind: SignalNotificationDirection | 'ALARM' | 'TEST' = 'TEST'
): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') return false;

    const now = ctx.currentTime;
    const notes: { freq: number; start: number; dur: number; gain: number; type: OscillatorType }[] =
      kind === 'AL' || kind === 'DİP'
        ? [
            { freq: 523.25, start: 0, dur: 0.14, gain: 0.16, type: 'triangle' },
            { freq: 659.25, start: 0.1, dur: 0.14, gain: 0.18, type: 'triangle' },
            { freq: 783.99, start: 0.2, dur: 0.24, gain: 0.2, type: 'sine' },
          ]
        : kind === 'SAT' || kind === 'TEPE'
        ? [
            { freq: 783.99, start: 0, dur: 0.14, gain: 0.16, type: 'triangle' },
            { freq: 622.25, start: 0.1, dur: 0.14, gain: 0.18, type: 'triangle' },
            { freq: 493.88, start: 0.2, dur: 0.24, gain: 0.2, type: 'sine' },
          ]
        : [
            { freq: 587.33, start: 0, dur: 0.12, gain: 0.16, type: 'sine' },
            { freq: 880.0, start: 0.11, dur: 0.22, gain: 0.19, type: 'triangle' },
          ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = n.type;
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      g.gain.setValueAtTime(0.0001, now + n.start);
      g.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

export function ensureNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (!swRegisterPromise) {
    swRegisterPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => reg)
      .catch(() => null);
  }
  return swRegisterPromise;
}

export async function dispatchSystemBrowserNotification(
  title: string,
  body: string,
  tag: string,
  vibratePattern?: number[]
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  try {
    const reg = await ensureNotificationServiceWorker();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, {
        body,
        tag,
        badge: '/assets/aistudio/image_21499e55.png',
        ...(vibratePattern ? { vibrate: vibratePattern } : {}),
      } as NotificationOptions);
      return true;
    }
  } catch {
    // fallback to standard window Notification
  }

  try {
    new Notification(title, { body, tag });
    return true;
  } catch {
    return false;
  }
}
