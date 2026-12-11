// Invitation links: `https://<app>/#invite=<code>`.
//
// The code rides in the URL *fragment*, which browsers never send to a server —
// so it stays out of access logs and Referer headers. On load the app moves it
// into storage and wipes it from the address bar, then offers to join once the
// person has signed in. Storage (not memory) because signing in by an email link
// can come back in a new tab.

import { CLOUD_BASE, isNativeApp } from "./nativeFetch";

const KEY = "electronix.cloud.invite";

/** Take an invitation code out of the address bar, if one is there, and keep it. */
export function captureInviteFromUrl(): void {
  const m = /^#invite=([A-Za-z0-9-]+)$/.exec(window.location.hash);
  if (!m) return;
  setPendingInvite(m[1]);
  history.replaceState(null, "", window.location.pathname + window.location.search);
}

export function pendingInvite(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setPendingInvite(code: string): void {
  try {
    localStorage.setItem(KEY, code);
  } catch {
    /* storage blocked: the person can still type the code */
  }
}

export function clearPendingInvite(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing stored */
  }
}

export function inviteLink(code: string): string {
  // In the Android app the page origin is the app itself, so the shared link
  // points at the cloud web site instead.
  const origin = isNativeApp() ? CLOUD_BASE : window.location.origin;
  return `${origin}/#invite=${code}`;
}
