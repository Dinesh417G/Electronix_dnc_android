// Sign-in for ElectronIx Cloud: the server's own email one-time CODE
// (crates/ex-api/src/sign_in.rs). Since 2026-11-27 the app no longer signs in
// through the website's Supabase project: the server emails a 6-digit code, and
// trades a right code for a session token that api.ts keeps and sends.
//
// The server tells the app what it offers (GET /api/public-config), so one build
// works for local testing and production alike.

export interface PublicConfig {
  /** Whether this server emails sign-in codes (POST /api/auth/code exists). */
  email_sign_in: boolean;
  dev_sign_in: boolean;
  /**
   * Google's web client id when Sign in with Google is set up.
   * Null hides the button. The id is public.
   */
  google_client_id?: string | null;
  /** Whether this server can read drawings with AI (EX_ANTHROPIC_API_KEY or EX_GROQ_API_KEY set). */
  ai_drawing_reading: boolean;
  /** Who the drawing image goes to, e.g. "Anthropic (Claude)"; null when reading is off. */
  ai_drawing_provider?: string | null;
}

let configPromise: Promise<PublicConfig> | null = null;

export function loadPublicConfig(): Promise<PublicConfig> {
  configPromise ??= fetch("/api/public-config").then(async (res) => {
    if (!res.ok) throw new Error(`the server answered ${res.status} — is it running?`);
    return (await res.json()) as PublicConfig;
  });
  // A failed load (server down) must not be cached for ever.
  configPromise.catch(() => {
    configPromise = null;
  });
  return configPromise;
}

/** The server's answer to a sign-in call: its sentence, or a plain fallback. */
async function signInCall<T>(path: string, body: unknown, missing = "Email sign-in is not set up on this server yet."): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the ElectronIx server — check your internet connection and try again.");
  }
  if (!res.ok) {
    let message = "Sign-in failed — try again in a minute.";
    try {
      const data = await res.json();
      if (typeof data?.error === "string") message = data.error;
    } catch {
      /* not JSON — keep the plain sentence */
    }
    if (res.status === 404) message = missing;
    throw new Error(message);
  }
  return (await res.json()) as T;
}

/** Email a 6-digit code. Answers the address as the server will match it. */
export function requestCode(email: string): Promise<{ email: string; valid_secs: number }> {
  return signInCall("/api/auth/code", { email: email.trim() });
}

/** Trade the code for a session token (api.ts stores it). */
export function verifyCode(email: string, code: string): Promise<{ token: string; expires_at: number }> {
  return signInCall("/api/auth/verify", { email: email.trim(), code: code.replace(/[\s-]/g, "") });
}

/** Trade a Google ID token (from the button or One Tap) for a session. */
export function googleSignIn(credential: string): Promise<{ token: string; expires_at: number }> {
  return signInCall("/api/auth/google", { credential }, "Google sign-in is not set up on this server yet.");
}

interface GoogleCredential {
  credential?: string;
}

interface GoogleId {
  initialize(config: {
    client_id: string;
    callback: (response: GoogleCredential) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: "signin" | "signup" | "use";
    itp_support?: boolean;
    use_fedcm_for_prompt?: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number | boolean>): void;
  prompt(): void;
  cancel(): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

let googleScript: Promise<void> | null = null;

/** Load Google's sign-in library the first time the sign-in screen needs it. */
export function loadGoogleSignIn(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  googleScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      googleScript = null;
      reject(new Error("Could not load Google sign-in. Use the email code instead."));
    };
    document.head.appendChild(script);
  });
  return googleScript;
}
