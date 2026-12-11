// Android (Tauri) only: the app is served from the app bundle, not from the
// cloud server, so the web app's relative /api and /healthz paths are sent to
// the ElectronIx cloud through Tauri's HTTP plugin (native request, no CORS).
// In a normal browser this file does nothing.
export const CLOUD_BASE: string =
  (import.meta.env.VITE_CLOUD_BASE as string | undefined) ?? "https://cloud.electronix.co.in";

export async function setupNativeFetch(): Promise<void> {
  if (!("__TAURI_INTERNALS__" in window)) return;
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
