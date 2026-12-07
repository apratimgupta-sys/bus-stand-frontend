import { create } from 'zustand';

/** Chromium's install prompt event (not in lib.dom). */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export type InstallPlatform = 'chromium' | 'ios' | 'other';

interface InstallStore {
  /** A deferred browser prompt is held and promptInstall() can show it. */
  canPrompt: boolean;
  /** Running as an installed app, or just installed. */
  installed: boolean;
  platform: InstallPlatform;
}

export const useInstallStore = create<InstallStore>(() => ({ canPrompt: false, installed: false, platform: 'other' }));

// The one stored event. It can be used once, so it is dropped after prompt() and after appinstalled.
let deferred: BeforeInstallPromptEvent | null = null;

export function isStandalone(): boolean {
  try {
    return window.matchMedia?.('(display-mode: standalone)').matches === true || (navigator as unknown as { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

/** iPhone/iPad Safari, where there is no prompt API and the person must use Share > Add to Home Screen. */
export function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const iPadOnDesktopUa = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1; // iPadOS 13+ reports a Mac
  if (!/iPhone|iPad|iPod/.test(ua) && !iPadOnDesktopUa) return false;
  return !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\//.test(ua); // other iOS browsers: not covered
}

/** Re-reads the environment (standalone, iOS). Runs at load; exported so tests can change the environment. */
export function refreshInstallState(): void {
  const ios = isIosSafari();
  useInstallStore.setState((s) => ({
    installed: s.installed || isStandalone(),
    platform: ios ? 'ios' : deferred ? 'chromium' : 'other',
  }));
}

function onBeforeInstallPrompt(e: Event): void {
  e.preventDefault(); // keep it for our own button instead of Chrome's mini-infobar
  deferred = e as BeforeInstallPromptEvent;
  useInstallStore.setState((s) => ({ canPrompt: true, platform: s.platform === 'ios' ? 'ios' : 'chromium' }));
}

function onAppInstalled(): void {
  deferred = null;
  useInstallStore.setState({ installed: true, canPrompt: false });
}

// Registered at module load: main.tsx imports this before React renders, because the event can fire
// before any component has mounted.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('appinstalled', onAppInstalled);
  refreshInstallState();
}

/** Shows the browser's install dialog. Resolves with the person's choice; 'unavailable' when no prompt is held. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = deferred;
  if (!event) return 'unavailable';
  deferred = null; // single use, whatever the outcome
  useInstallStore.setState({ canPrompt: false });
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    return outcome;
  } catch {
    return 'unavailable';
  }
}
