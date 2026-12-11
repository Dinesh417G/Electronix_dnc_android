// Android (Tauri) only: the app is served from the app bundle, not from the
// cloud server, so the web app's relative /api and /healthz paths are sent to
// the ElectronIx cloud through Tauri's HTTP plugin (native request, no CORS).
// In a normal browser this file does nothing.
export const CLOUD_BASE: string =
  (import.meta.env.VITE_CLOUD_BASE as string | undefined) ?? "https://cloud.electronix.co.in";

/** True inside the Android (Tauri) app, false in a normal browser. */
export function isNativeApp(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

/** Opens an outside page (checkout, billing portal) in the phone's browser.
 *  Inside the app a page like that would replace the app screen and send the
 *  person back to the cloud web site afterwards. */
export async function openExternal(url: string): Promise<void> {
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

export async function setupNativeFetch(): Promise<void> {
  if (!isNativeApp()) return;
  const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
  const browserFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("/api") || url.startsWith("/healthz")) {
      return tauriFetch(CLOUD_BASE + url, init);
    }
    return browserFetch(input, init);
  };
}

/** Android back button: go back a step inside the app when there is one. With
 *  nothing to go back to, the handler steps aside so the next press closes the
 *  app as usual. */
export async function setupBackButton(): Promise<void> {
  if (!isNativeApp()) return;
  const { onBackButtonPress } = await import("@tauri-apps/api/app");
  const listener = await onBackButtonPress(({ canGoBack }) => {
    if (canGoBack) {
      window.history.back();
    } else {
      void listener.unregister();
    }
  });
}
