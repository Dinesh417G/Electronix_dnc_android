// ElectronIx Cloud (WEB-PLAN.md §10): sign in, create a shop, then the shop's
// tools — drawing to program, quote, and the program library (P1). Mobile-first:
// one column, big touch targets.
//
// Sign-in is a Google account (button and One Tap) when the server has a client
// id, and the server's own emailed 6-digit code (lib/auth.ts). Development
// servers also offer a no-code sign-in.

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import logo from "./assets/logo-mark.png";
import {
  ApiError,
  Me,
  PLAN_REQUIRED_EVENT,
  SHOPS_CHANGED,
  Shop,
  ShopDeletion,
  accessToken,
  createShop,
  devSignIn,
  getMe,
  setToken,
  signOut as endSession,
  signOutEverywhere,
} from "./lib/api";
import { PublicConfig, googleSignIn, loadGoogleSignIn, loadPublicConfig, requestCode, verifyCode } from "./lib/auth";
import type { QuotePrefill } from "./lib/tools";
import { captureInviteFromUrl, clearPendingInvite, pendingInvite, setPendingInvite } from "./lib/invite";
import { takePlanTabOpening } from "./lib/planIntent";
import { usePwa } from "./lib/pwa";
import DeleteAccount from "./components/DeleteAccount";
import ShopBeingDeleted from "./components/ShopBeingDeleted";
import DrawingPage from "./pages/DrawingPage";
import HomePage from "./pages/HomePage";
import JoinShop, { EnterInviteCode } from "./pages/JoinShop";
import LandingPitch from "./pages/LandingPitch";
import ComparePage from "./pages/ComparePage";
import HubPage from "./pages/HubPage";
import LibraryPage from "./pages/LibraryPage";
import LogsPage from "./pages/LogsPage";
import MachinesPage from "./pages/MachinesPage";
import PeoplePage from "./pages/PeoplePage";
import PlansPage from "./pages/PlansPage";
import QuotePage from "./pages/QuotePage";
import { field, primaryButton, secondaryButton } from "./ui";

type Load =
  | { state: "loading" }
  | { state: "signed-out" }
  | { state: "ready"; me: Me }
  /** Signed in, but the server could not be reached (no internet). */
  | { state: "unreachable" };

export default function App() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [error, setError] = useState<string | null>(null);
  // An invitation link (#invite=…) is captured before anything renders, so it
  // survives signing in.
  const [invite, setInvite] = useState<string | null>(() => {
    captureInviteFromUrl();
    return pendingInvite();
  });
  const [preferredShop, setPreferredShop] = useState<number | null>(null);

  const forgetInvite = () => {
    clearPendingInvite();
    setInvite(null);
  };

  const refresh = useCallback(async () => {
    if (!(await accessToken())) {
      setLoad({ state: "signed-out" });
      return;
    }
    try {
      setLoad({ state: "ready", me: await getMe() });
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        // Keep what is on screen if there is something; otherwise say so plainly.
        setLoad((l) => (l.state === "ready" ? l : { state: "unreachable" }));
        return;
      }
      if (e instanceof ApiError && e.status === 401) setLoad({ state: "signed-out" });
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // After a failed start, try again by itself: when the phone says it is back
  // online, when the app comes back to the front, and every 10 s — the last
  // because a shop's Wi-Fi with its broadband down never fires "online".
  useEffect(() => {
    if (load.state !== "unreachable") return;
    const retry = () => void refresh();
    const onVisible = () => document.visibilityState === "visible" && retry();
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(retry, 10_000);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, [load.state, refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A shop deleted or brought back (Danger zone, Undo): reload the shop list.
  useEffect(() => {
    const reload = () => void refresh();
    window.addEventListener(SHOPS_CHANGED, reload);
    return () => window.removeEventListener(SHOPS_CHANGED, reload);
  }, [refresh]);

  const signOut = () => {
    void endSession().finally(() => setLoad({ state: "signed-out" }));
  };

  // Lost phone: end every session. On success, the same screen change as Sign out.
  // A failed call rejects so the header can show the sentence and stay signed in.
  const onSignOutEverywhere = async () => {
    await signOutEverywhere();
    setLoad({ state: "signed-out" });
  };

  // Inside a shop the app is a full-width shell (sidebar on desktop); sign-in and
  // first-run screens stay one readable column.
  const wide = load.state === "ready" && !invite && load.me.shops.length > 0;
  // Signed out, the page is the front door: a wide two-column landing on desktop
  // (what it is, beside the sign-in), with the header lined up to the same width.
  const landing = load.state === "signed-out";
  const mainClass = wide
    ? "pb-28 pt-4 sm:pb-16 lg:pt-6"
    : landing
      ? `${LANDING_WIDTH} pb-16 pt-6 lg:pt-14`
      : "mx-auto max-w-3xl px-4 pb-28 pt-6 sm:pb-16";
  return (
    <div className="min-h-screen bg-canvas text-primary">
      <Header
        email={load.state === "ready" ? load.me.user.email : null}
        onSignOut={signOut}
        onSignOutEverywhere={onSignOutEverywhere}
        onAccountDeleted={() => setLoad({ state: "signed-out" })}
        width={landing ? LANDING_WIDTH : undefined}
      />
      <AppBanners />
      {/* Bottom padding leaves room for the phone's bottom tab bar. */}
      <main className={mainClass}>
        {error && (
          <p role="alert" className="mx-4 mb-4 rounded-lg border border-danger bg-card px-4 py-3 text-danger lg:mx-6">
            {error}
          </p>
        )}
        {load.state === "loading" && <p className="text-muted">Loading…</p>}
        {load.state === "unreachable" && (
          <section className="space-y-3 rounded-xl border border-edge bg-card p-5">
            <h1 className="text-lg font-semibold">Can't reach ElectronIx</h1>
            <p className="text-sm text-muted">
              This phone has no internet right now, or the shop's connection is down. Your programs are safe on the
              server; they will be here once the connection is back.
            </p>
            <button type="button" className={primaryButton} onClick={() => void refresh()}>
              Try again
            </button>
          </section>
        )}
        {load.state === "signed-out" && <SignIn onSignedIn={refresh} invited={invite !== null} />}
        {load.state === "ready" && invite && (
          <JoinShop
            code={invite}
            onJoined={(shop) => {
              forgetInvite();
              setPreferredShop(shop.id);
              void refresh();
            }}
            onDismiss={forgetInvite}
          />
        )}
        {load.state === "ready" &&
          !invite &&
          (load.me.shops.length === 0 ? (
            <div className="space-y-4">
              <CreateShop onCreated={refresh} />
              <EnterInviteCode
                onCode={(code) => {
                  setPendingInvite(code);
                  setInvite(code);
                }}
              />
            </div>
          ) : (
            <ShopHome
              shops={load.me.shops}
              deleting={load.me.deleting ?? []}
              preferredShopId={preferredShop}
              onShopsChanged={refresh}
            />
          ))}
      </main>
    </div>
  );
}

/** The signed-out landing's column: header and page share it so their edges line up. */
const LANDING_WIDTH = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8";

function Header({
  email,
  onSignOut,
  onSignOutEverywhere,
  onAccountDeleted,
  width,
}: {
  email: string | null;
  onSignOut: () => void;
  onSignOutEverywhere: () => Promise<void>;
  onAccountDeleted: () => void;
  width?: string;
}) {
  const pwa = usePwa();
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  const [endingEverywhere, setEndingEverywhere] = useState(false);
  const [everywhereError, setEverywhereError] = useState<string | null>(null);

  // Sign out (this device or every device) drops the email. Close the confirm step
  // so the next sign-in does not open on the question.
  useEffect(() => {
    if (email) return;
    setConfirmEverywhere(false);
    setEndingEverywhere(false);
    setEverywhereError(null);
  }, [email]);

  const cancelEverywhere = () => {
    setConfirmEverywhere(false);
    setEverywhereError(null);
  };

  const confirmEverywhereSignOut = async () => {
    setEndingEverywhere(true);
    setEverywhereError(null);
    try {
      await onSignOutEverywhere();
      setConfirmEverywhere(false);
    } catch (err) {
      setEverywhereError(err instanceof Error ? err.message : String(err));
    } finally {
      setEndingEverywhere(false);
    }
  };

  return (
    // Installed on a phone the app draws under the status bar (viewport-fit=cover):
    // keep the header below it.
    <header className="no-print border-b border-edge bg-card" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <div className={`flex flex-wrap items-center gap-3 py-2.5 ${width ?? "mx-auto max-w-[2560px] px-4 lg:px-6"}`}>
        <img src={logo} alt="" className="h-8 w-8 shrink-0" />
        <span className="min-w-0 leading-tight">
          <span className="block text-lg font-semibold">ElectronIx Cloud</span>
          <span className="hidden text-xs text-muted sm:block">Programs, machines and quotes for your shop</span>
        </span>
        <span className="ml-auto flex flex-wrap items-center justify-end gap-3">
          {width && !email && (
            // The signed-out landing's own links (it is the only header given a width).
            <nav className="flex items-center gap-1 text-sm font-medium sm:gap-2">
              <a href="#plans" className="rounded-lg px-3 py-2 text-muted hover:text-primary">
                Plans
              </a>
              <a href="#sign-in" className="rounded-lg border border-edge px-3 py-2 hover:border-accent">
                Sign in
              </a>
            </nav>
          )}
          {pwa.canInstall && (
            <button
              type="button"
              onClick={() => void pwa.install()}
              className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-white"
            >
              Install app
            </button>
          )}
          {email && (
            <span className="flex flex-wrap items-center justify-end gap-2">
              <span className="hidden max-w-[16rem] truncate text-sm text-muted md:inline">{email}</span>
              <button
                onClick={onSignOut}
                className="min-h-[2.75rem] mouse:min-h-9 rounded-lg border border-edge px-3 text-sm font-medium text-muted hover:border-accent hover:text-primary"
                title={email}
              >
                Sign out
              </button>
              {confirmEverywhere ? (
                <span className="flex flex-col items-end gap-1">
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    <span className="text-sm">Sign out on every phone and PC?</span>
                    <button
                      type="button"
                      className={secondaryButton}
                      disabled={endingEverywhere}
                      onClick={() => void confirmEverywhereSignOut()}
                    >
                      {endingEverywhere ? "Signing out…" : "Yes, sign out everywhere"}
                    </button>
                    <button type="button" className={secondaryButton} disabled={endingEverywhere} onClick={cancelEverywhere}>
                      Cancel
                    </button>
                  </span>
                  {everywhereError && (
                    <p role="alert" className="text-right text-sm text-danger">
                      {everywhereError}
                    </p>
                  )}
                </span>
              ) : (
                <button type="button" className={secondaryButton} onClick={() => setConfirmEverywhere(true)}>
                  Sign out everywhere
                </button>
              )}
              {!confirmEverywhere && <DeleteAccount onDeleted={onAccountDeleted} />}
            </span>
          )}
        </span>
      </div>
    </header>
  );
}

/** Offline, update-ready and iPhone install notices, under the header. */
function AppBanners() {
  const pwa = usePwa();
  return (
    <div className="no-print mx-auto max-w-[2560px] space-y-2 px-4 pt-3 empty:hidden lg:px-6">
      {!pwa.online && (
        <p role="status" className="rounded-lg border border-warn bg-card px-4 py-2 text-sm">
          No connection to ElectronIx — offline, or the internet is down. What is on screen stays; programs, approvals
          and invitations need the connection.
        </p>
      )}
      {pwa.updateReady && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent bg-card px-4 py-2 text-sm">
          <span>A new version of the app is ready.</span>
          <button type="button" onClick={pwa.applyUpdate} className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-white">
            Reload now
          </button>
        </div>
      )}
      {pwa.showIosHint && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-edge bg-card px-4 py-2 text-sm">
          <span>
            Put ElectronIx on your home screen: tap <span className="font-semibold">Share</span>, then{" "}
            <span className="font-semibold">Add to Home Screen</span>.
          </span>
          <button type="button" onClick={pwa.dismissIosHint} className="text-muted underline">
            Close
          </button>
        </div>
      )}
    </div>
  );
}

function SignIn({ onSignedIn, invited }: { onSignedIn: () => void; invited: boolean }) {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadPublicConfig()
      .then(setConfig)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) return <p className="text-danger">{error}</p>;
  if (!config) return <p className="text-muted">Loading…</p>;

  const real = config.email_sign_in;
  // Desktop: what the product is on the left, the sign-in on the right, plans
  // below. Phone: the sign-in comes first, so a returning user never scrolls.
  return (
    <div className="space-y-14 lg:space-y-24">
      <section className="grid items-center gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-16">
        <div className="order-2 lg:order-1">
          <LandingPitch />
        </div>
        <div id="sign-in" className="order-1 w-full scroll-mt-6 space-y-4 lg:order-2 lg:max-w-md lg:justify-self-end">
          {invited && (
            <p className="rounded-xl border border-accent bg-card px-4 py-3 text-sm">
              You have been invited to a shop. Sign in with your email to join it.
            </p>
          )}
          {config.google_client_id && (
            <GoogleSignIn clientId={config.google_client_id} onSignedIn={onSignedIn} />
          )}
          {real && (
            <EmailCodeSignIn
              onSignedIn={onSignedIn}
              heading={config.google_client_id ? "Email a code" : "Sign in"}
            />
          )}
          {config.dev_sign_in && <DevSignIn onSignedIn={onSignedIn} />}
          {!real && !config.dev_sign_in && !config.google_client_id && (
            <p className="rounded-xl border border-edge bg-card p-5 text-muted">Sign-in is not set up on this server yet.</p>
          )}
          <a href="#plans" className="block text-center text-sm font-medium text-accent-dim underline">
            See plans and prices
          </a>
        </div>
      </section>

      <section id="plans" className="scroll-mt-6 border-t border-edge pt-12 lg:pt-16">
        <PlansPage />
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-6 text-sm text-muted">
        <span>ElectronIx Cloud — programs, machines and quotes for CNC job shops.</span>
        <span>Fanuc controls over serial and FTP.</span>
      </footer>
    </div>
  );
}

/**
 * Google's button, plus One Tap when this browser already has a Google session.
 * The library is loaded only when this screen is shown. Automatic sign-in is
 * off: a shared shop PC must not sign in as whoever last used Chrome.
 */
function GoogleSignIn({ clientId, onSignedIn }: { clientId: string; onSignedIn: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const onSignedInRef = useRef(onSignedIn);
  onSignedInRef.current = onSignedIn;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    let gone = false;
    loadGoogleSignIn()
      .then(() => {
        const id = window.google?.accounts.id;
        if (gone || !id) return;
        parent.replaceChildren();
        id.initialize({
          client_id: clientId,
          callback: (response) => {
            const credential = response.credential;
            if (!credential || gone) return;
            setBusy(true);
            setError(null);
            void googleSignIn(credential)
              .then(({ token }) => {
                if (gone) return;
                setToken(token);
                onSignedInRef.current();
              })
              .catch((err: unknown) => {
                if (!gone) setError(err instanceof Error ? err.message : String(err));
              })
              .finally(() => {
                if (!gone) setBusy(false);
              });
          },
          auto_select: false,
          cancel_on_tap_outside: true,
          context: "signin",
          itp_support: true,
          use_fedcm_for_prompt: true,
        });
        const width = Math.min(400, Math.max(240, parent.clientWidth || 280));
        id.renderButton(parent, {
          type: "standard",
          theme: "outline",
          size: "large",
          text: "signin_with",
          shape: "rectangular",
          width,
          logo_alignment: "left",
        });
        id.prompt();
      })
      .catch((err: unknown) => {
        if (!gone) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      gone = true;
      window.google?.accounts.id.cancel();
    };
  }, [clientId]);

  return (
    <div className="space-y-3 rounded-2xl border border-edge bg-card p-6 shadow-sm sm:p-8">
      <h1 className="text-xl font-semibold">Sign in</h1>
      <p className="text-sm text-muted">
        If you have a Google account, use it. No code to type — and if you are new, it creates your account.
      </p>
      <div ref={host} className="flex min-h-11 justify-center" />
      {busy && <p className="text-sm text-muted">Signing in…</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

/** The real sign-in: email address, then the 6-digit code from the email. */
function EmailCodeSignIn({
  onSignedIn,
  heading = "Sign in",
}: {
  onSignedIn: () => void;
  heading?: string;
}) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [validMinutes, setValidMinutes] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendCode = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const sent = await requestCode(email);
      setEmail(sent.email);
      setValidMinutes(Math.max(1, Math.round(sent.valid_secs / 60)));
      setCode("");
      setStep("code");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const checkCode = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token } = await verifyCode(email, code);
      setToken(token);
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (step === "email") {
    return (
      <form onSubmit={sendCode} className="space-y-4 rounded-2xl border border-edge bg-card p-6 shadow-sm sm:p-8">
        <h1 className="text-xl font-semibold">{heading}</h1>
        <p className="text-sm text-muted">
          We'll email you a 6-digit code. No password needed — and if you are new, the same code creates your account.
        </p>
        <input
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          placeholder="name@shop.in"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={field}
        />
        {error && <p className="text-sm text-danger">{error}</p>}
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Sending…" : "Send code"}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={checkCode} className="space-y-4 rounded-2xl border border-edge bg-card p-6 shadow-sm sm:p-8">
      <h1 className="text-xl font-semibold">Enter the code</h1>
      <p className="text-sm text-muted">
        We sent a code to <span className="font-medium text-primary">{email.trim()}</span>. It works for{" "}
        {validMinutes} minutes. It can take a minute to arrive; check spam too.
      </p>
      <input
        required
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern="[0-9 ]{6,12}"
        placeholder="123456"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className={`${field} text-center font-mono text-2xl tracking-widest`}
      />
      {error && <p className="text-sm text-danger">{error}</p>}
      <button type="submit" disabled={busy} className={primaryButton}>
        {busy ? "Checking…" : "Sign in"}
      </button>
      <div className="flex justify-between text-sm">
        <button type="button" className="text-muted underline" onClick={() => setStep("email")}>
          Use a different email
        </button>
        <button type="button" className="text-muted underline" disabled={busy} onClick={() => void sendCode()}>
          Send a new code
        </button>
      </div>
    </form>
  );
}

/** Development sign-in: shown only when the server says it exists (EX_DEV_AUTH=1). */
function DevSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token } = await devSignIn(email);
      setToken(token);
      onSignedIn();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? "Development sign-in is not switched on for this server."
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-dashed border-edge bg-card p-5">
      <h2 className="font-semibold">Development sign-in</h2>
      <p className="text-sm text-muted">Local testing only: any email address works, no code.</p>
      <input
        type="email"
        required
        placeholder="name@shop.in"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className={field}
      />
      {error && <p className="text-sm text-danger">{error}</p>}
      <button type="submit" disabled={busy} className={primaryButton}>
        {busy ? "Signing in…" : "Sign in (development)"}
      </button>
    </form>
  );
}

function CreateShop({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createShop(name);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-edge bg-card p-5">
      <h1 className="text-xl font-semibold">Name your shop</h1>
      <p className="text-sm text-muted">
        Your programs, machines and people live inside the shop. You can add more later.
      </p>
      <input
        required
        maxLength={120}
        placeholder="e.g. Sri Murugan Engineering"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={field}
      />
      {error && <p className="text-sm text-danger">{error}</p>}
      <button type="submit" disabled={busy} className={primaryButton}>
        {busy ? "Creating…" : "Create shop"}
      </button>
    </form>
  );
}

type Tab = "home" | "drawing" | "quote" | "library" | "compare" | "machines" | "hub" | "logs" | "people" | "plan";

/** `short` labels the phone's bottom bar; `icon` is a 24×24 stroke path. */
const TABS: { id: Tab; text: string; short: string; icon: string }[] = [
  { id: "home", text: "Home", short: "Home", icon: "M3 11l9-7 9 7 M5 10v10h5v-6h4v6h5V10" },
  { id: "drawing", text: "Drawing → Program", short: "Program", icon: "M4 4h12l4 4v12H4z M8 12h8 M8 16h5" },
  { id: "quote", text: "Quote", short: "Quote", icon: "M7 5h10 M7 9h10 M7 5c4 0 6 2 6 4s-2 4-6 4l7 6" },
  { id: "library", text: "Library", short: "Library", icon: "M3 6h7l2 2h9v11H3z" },
  { id: "compare", text: "Compare", short: "Compare", icon: "M4 4h6v16H4z M14 4h6v16h-6z M6.5 9h1 M16.5 9h1 M6.5 13h1 M16.5 13h1" },
  { id: "machines", text: "Machines", short: "Machines", icon: "M3 5h18v11H3z M8 20h8 M12 16v4 M7 9h4 M7 12h7" },
  { id: "hub", text: "Hub setup", short: "Hub", icon: "M4 4h16v6H4z M4 14h16v6H4z M7 7h.01 M7 17h.01 M11 7h6 M11 17h6" },
  { id: "logs", text: "Logs", short: "Logs", icon: "M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5" },
  {
    id: "people",
    text: "People",
    short: "People",
    icon: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6 M16 5.5a3 3 0 0 1 0 5.5 M18 14c2 .7 3 2.8 3 6",
  },
  { id: "plan", text: "Plan", short: "Plan", icon: "M3 7h18v11H3z M3 11h18 M7 15h4" },
];

function ShopHome({
  shops,
  deleting,
  preferredShopId,
  onShopsChanged,
}: {
  shops: Shop[];
  /** Shops being deleted: such a shop shows its date (and Undo) instead of its pages. */
  deleting: ShopDeletion[];
  /** Switch to this shop (just joined). */
  preferredShopId: number | null;
  /** Membership changed (left a shop): reload the shop list. */
  onShopsChanged: () => void;
}) {
  const [shopId, setShopId] = useState(preferredShopId ?? shops[0].id);
  useEffect(() => {
    if (preferredShopId !== null) setShopId(preferredShopId);
  }, [preferredShopId]);
  const shop = shops.find((s) => s.id === shopId) ?? shops[0];
  const frozen = deleting.find((d) => d.shop_id === shop.id);
  // Back from Stripe (`#billing=…`): open the plan page, which reads the hash.
  // Back from Stripe, or a plan picked before sign-in (opened once): the Plan tab.
  const [tab, setTabState] = useState<Tab>(() =>
    window.location.hash.startsWith("#billing=") || takePlanTabOpening() ? "plan" : "home",
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const setTab = (t: Tab) => {
    setTabState(t);
    setMoreOpen(false);
    window.scrollTo({ top: 0 });
  };
  const [planNeeded, setPlanNeeded] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setPlanNeeded((e as CustomEvent<string>).detail);
    window.addEventListener(PLAN_REQUIRED_EVENT, on);
    return () => window.removeEventListener(PLAN_REQUIRED_EVENT, on);
  }, []);
  const [prefill, setPrefill] = useState<QuotePrefill | null>(null);
  const [openProgram, setOpenProgram] = useState<{ id: number; nonce: number } | null>(null);

  const shopPicker =
    shops.length > 1 ? (
      <select value={shop.id} onChange={(e) => setShopId(Number(e.target.value))} className={field} aria-label="Shop">
        {shops.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    ) : (
      <h1 className="truncate text-xl font-semibold">{shop.name}</h1>
    );
  const roleChip = (
    <span className="inline-block rounded-full border border-edge px-2 py-0.5 text-xs font-medium capitalize text-muted">{shop.role}</span>
  );
  const icon = (d: string, cls = "h-5 w-5") => (
    <svg viewBox="0 0 24 24" className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
  // The phone's bottom bar has room for five; the rest sit under More.
  const PHONE: Tab[] = ["home", "drawing", "quote", "library", "machines"];
  const inMore = !PHONE.includes(tab);

  return (
    <div className="mx-auto flex max-w-[2560px] gap-6 px-4 lg:px-6">
      {/* Desktop (≥ 1024 px): navigation in a sidebar. */}
      <aside className="no-print sticky top-4 hidden h-fit w-60 shrink-0 lg:block">
        <div className="rounded-2xl border border-edge bg-card p-3 shadow-sm">
          <div className="space-y-1.5 px-1 pb-3">
            {shopPicker}
            {roleChip}
          </div>
          <nav className="space-y-1 border-t border-edge pt-3" aria-label="Tools">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={`flex min-h-[2.75rem] mouse:min-h-9 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium ${
                  tab === t.id ? "bg-accent text-white shadow-sm" : "text-muted hover:bg-field hover:text-primary"
                }`}
              >
                {icon(t.icon)}
                {t.text}
              </button>
            ))}
          </nav>
        </div>
      </aside>

      <div className="min-w-0 flex-1 space-y-4">
        {/* Phones and tablets: the shop at the top; tablets also get the tab row. */}
        <div className="no-print space-y-2 lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">{shopPicker}</div>
            {roleChip}
          </div>
          <nav className="hidden gap-1 overflow-x-auto rounded-xl border border-edge bg-card p-1 sm:flex" aria-label="Tools">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={`flex min-h-[2.75rem] mouse:min-h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium ${
                  tab === t.id ? "bg-accent text-white" : "text-muted hover:text-primary"
                }`}
              >
                {icon(t.icon, "h-4 w-4")}
                {t.text}
              </button>
            ))}
          </nav>
        </div>
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-edge bg-card sm:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        aria-label="Tools"
      >
        {TABS.filter((t) => PHONE.includes(t.id)).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? "page" : undefined}
            className={`flex flex-col items-center gap-0.5 py-2 text-xs font-medium ${
              tab === t.id ? "text-accent-dim" : "text-muted"
            }`}
          >
            {icon(t.icon, "h-6 w-6")}
            {t.short}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setMoreOpen((o) => !o)}
          aria-expanded={moreOpen}
          className={`flex flex-col items-center gap-0.5 py-2 text-xs font-medium ${inMore || moreOpen ? "text-accent-dim" : "text-muted"}`}
        >
          {icon("M5 12h.01 M12 12h.01 M19 12h.01", "h-6 w-6")}
          More
        </button>
      </nav>
      {moreOpen && (
        <div className="no-print fixed inset-0 z-30 sm:hidden" onClick={() => setMoreOpen(false)}>
          <div className="absolute inset-0 bg-black opacity-30" />
          <div
            className="absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-edge bg-card p-3 shadow-lg"
            style={{ paddingBottom: "calc(4.5rem + env(safe-area-inset-bottom))" }}
            onClick={(e) => e.stopPropagation()}
          >
            {TABS.filter((t) => !PHONE.includes(t.id)).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex min-h-[3rem] w-full items-center gap-3 rounded-xl px-3 text-left font-medium ${
                  tab === t.id ? "bg-accent text-white" : "hover:bg-field"
                }`}
              >
                {icon(t.icon)}
                {t.text}
              </button>
            ))}
          </div>
        </div>
      )}
      {planNeeded && tab !== "plan" && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn bg-card p-4 text-sm">
          <p className="min-w-0 flex-1">{planNeeded}.</p>
          <span className="flex gap-2">
            <button type="button" className="rounded-lg bg-accent px-4 py-2 font-semibold text-white" onClick={() => { setTab("plan"); setPlanNeeded(null); }}>
              See plans
            </button>
            <button type="button" className="rounded-lg px-3 py-2 text-muted" onClick={() => setPlanNeeded(null)} aria-label="Dismiss">
              ✕
            </button>
          </span>
        </div>
      )}
      {frozen ? (
        <ShopBeingDeleted shopName={shop.name} deletion={frozen} />
      ) : (
      <>
      {/* Pages stay mounted so typed numbers survive switching tabs. */}
      <div hidden={tab !== "home"}>
        {tab === "home" && (
          <HomePage
            shopId={shop.id}
            shopName={shop.name}
            role={shop.role}
            onGo={(t) => setTab(t)}
            onOpenProgram={(id) => {
              setOpenProgram({ id, nonce: Date.now() });
              setTab("library");
            }}
          />
        )}
      </div>
      <div hidden={tab !== "drawing"} className="max-w-4xl">
        <DrawingPage
          shopId={shop.id}
          role={shop.role}
          onUseInQuote={(p) => {
            setPrefill(p);
            setTab("quote");
          }}
          onOpenInLibrary={(id) => {
            setOpenProgram({ id, nonce: Date.now() });
            setTab("library");
          }}
        />
      </div>
      <div hidden={tab !== "quote"} className="max-w-4xl">
        <QuotePage prefill={prefill} />
      </div>
      <div hidden={tab !== "library"}>
        <LibraryPage shopId={shop.id} role={shop.role} open={openProgram} active={tab === "library"} />
      </div>
      <div hidden={tab !== "compare"}>
        {/* Kept mounted (it never polls): two programs picked for a compare survive a tab switch. */}
        <ComparePage shopId={shop.id} role={shop.role} />
      </div>
      <div hidden={tab !== "machines"}>
        {tab === "machines" && <MachinesPage shopId={shop.id} shopName={shop.name} role={shop.role} />}
      </div>
      <div hidden={tab !== "hub"}>
        {tab === "hub" && <HubPage shopId={shop.id} role={shop.role} />}
      </div>
      <div hidden={tab !== "logs"}>
        {tab === "logs" && <LogsPage shopId={shop.id} role={shop.role} />}
      </div>
      <div hidden={tab !== "people"} className="max-w-5xl">
        {tab === "people" && (
          <PeoplePage
            shopId={shop.id}
            shopName={shop.name}
            role={shop.role}
            onLeft={() => {
              setTab("home");
              onShopsChanged();
            }}
            onMyRoleChanged={onShopsChanged}
          />
        )}
      </div>
      <div hidden={tab !== "plan"} className="max-w-6xl">{tab === "plan" && <PlansPage shopId={shop.id} role={shop.role} />}</div>
      </>
      )}
      </div>
    </div>
  );
}
