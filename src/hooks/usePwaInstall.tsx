import { useEffect, useState } from 'react';

// The (not-yet-standardised) beforeinstallprompt event fired by Chromium browsers.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** True when the app runs as an installed PWA (standalone / home-screen), not a tab. */
function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    // iOS Safari exposes navigator.standalone instead of display-mode.
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Best-effort iOS detection (incl. iPadOS reporting as Mac with touch). */
function detectIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const iOSDevice = /iphone|ipad|ipod/i.test(ua);
  const iPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return iOSDevice || iPadOS;
}

/**
 * Drives a custom "Install app" affordance:
 * - Chromium (Android / desktop): captures `beforeinstallprompt` so the app can trigger
 *   the native prompt on demand via `promptInstall()`.
 * - iOS Safari (no such event): exposes `isIOS` so the UI can show manual instructions.
 * Hides itself once installed (standalone) or after a successful install.
 */
export function usePwaInstall() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(detectStandalone);
  const isIOS = detectIOS();

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      // Prevent the mini-infobar so we can present our own affordance instead.
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  /** Shows the native install prompt (Chromium). Returns the user's choice. */
  const promptInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferred) return 'unavailable';
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    // The event can only be used once.
    setDeferred(null);
    return outcome;
  };

  return {
    /** Chromium install prompt is available right now. */
    canPrompt: deferred !== null,
    promptInstall,
    isIOS,
    isStandalone: installed,
  };
}
