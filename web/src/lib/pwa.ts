// The installable-app plumbing (WEB-PLAN.md §6.3): service-worker registration
// and updates, Android's install prompt, iPhone's "Add to Home Screen" hint, and
// online/offline. One hook, usePwa(), for the screens.
//
// The worker is registered in production builds only: under `vite dev` a cached
// shell would hide the very edits being made.

import { useEffect, useState } from "react";
import { isNativeApp } from "./nativeFetch";

/** Chrome's install prompt event (not in the DOM typings). */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const IOS_HINT_KEY = "electronix.cloud.ios-install-hint-dismissed";

let deferredPrompt: InstallPromptEvent | null = null;
/** Whether the last API call reached the server. `navigator.onLine` alone says
 *  only that the phone has a network — on a shop's Wi-Fi with the broadband
 *  down it stays true while nothing gets through. */
let reachable = true;
let waitingWorker: ServiceWorker | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Called by the API client after every request (lib/api.ts). */
export function markReachable(ok: boolean): void {
  if (reachable !== ok) {
    reachable = ok;
    notify();
  }
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // Other iOS browsers cannot add to the home screen the same way.
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
}

/** Call once, before the first render. */
export function setupPwa(): void {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // show our own button instead of the browser's mini-bar
    deferredPrompt = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notify();
  });
  window.addEventListener("online", () => {
    // Optimistic: the next request proves it either way.
    reachable = true;
    notify();
  });
  window.addEventListener("offline", notify);

  // Not in the Android app: its screens come from the app itself, and a cached
  // shell there would only hide app updates.
  if (!import.meta.env.PROD || isNativeApp() || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        const track = (w: ServiceWorker | null) => {
          if (!w) return;
          w.addEventListener("statechange", () => {
            // An update is ready only when an older worker is already in charge.
            if (w.state === "installed" && navigator.serviceWorker.controller) {
              waitingWorker = w;
              notify();
            }
          });
        };
        if (reg.waiting && navigator.serviceWorker.controller) {
          waitingWorker = reg.waiting;
          notify();
        }
        reg.addEventListener("updatefound", () => track(reg.installing));
      })
      .catch((err) => {
        // The app works without it (no offline shell, no install) — but say why.
        console.warn("ElectronIx: service worker not registered:", err);
      });
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (waitingWorker && !reloading) {
        reloading = true;
        window.location.reload();
      }
    });
  });
}

function readIosHintDismissed(): boolean {
  try {
    return localStorage.getItem(IOS_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

export interface Pwa {
  /** The phone has a network AND the last request reached the server. */
  online: boolean;
  /** Android/desktop Chrome offered to install: show our button. */
  canInstall: boolean;
  install: () => Promise<void>;
  /** iPhone Safari, not installed, hint not dismissed. */
  showIosHint: boolean;
  dismissIosHint: () => void;
  /** A new version is installed and waiting. */
  updateReady: boolean;
  applyUpdate: () => void;
}

export function usePwa(): Pwa {
  const [, setTick] = useState(0);
  const [iosDismissed, setIosDismissed] = useState(readIosHintDismissed);
  useEffect(() => {
    const l = () => setTick((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);

  return {
    online: navigator.onLine && reachable,
    canInstall: deferredPrompt !== null && !isStandalone(),
    install: async () => {
      const p = deferredPrompt;
      if (!p) return;
      await p.prompt();
      await p.userChoice.catch(() => undefined);
      deferredPrompt = null;
      notify();
    },
    showIosHint: !iosDismissed && isIosSafari() && !isStandalone(),
    dismissIosHint: () => {
      try {
        localStorage.setItem(IOS_HINT_KEY, "1");
      } catch {
        /* shown again next time; harmless */
      }
      setIosDismissed(true);
    },
    updateReady: waitingWorker !== null,
    applyUpdate: () => waitingWorker?.postMessage("skip-waiting"),
  };
}
