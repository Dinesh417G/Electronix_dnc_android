// Joining a shop from an invitation: show what the code opens (shop, role) and
// let the signed-in person accept or say no. Nothing joins without the tap.

import { FormEvent, useEffect, useState } from "react";
import { InvitePreview, Shop, acceptInvitation, previewInvitation } from "../lib/api";
import { card, field, primaryButton, secondaryButton } from "../ui";
import { ROLE_TEXT } from "./PeoplePage";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function JoinShop({
  code,
  onJoined,
  onDismiss,
}: {
  code: string;
  onJoined: (shop: Shop) => void;
  /** Forget this invitation (declined, or it cannot be used). */
  onDismiss: () => void;
}) {
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setPreview(null);
    setError(null);
    previewInvitation(code)
      .then((p) => live && setPreview(p))
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [code]);

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      onJoined(await acceptInvitation(code));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${card} space-y-3 border-accent`}>
      <h1 className="text-xl font-semibold">Invitation</h1>
      {!preview && !error && <p className="text-muted">Checking the invitation…</p>}
      {error && <p className="text-danger">{error}</p>}
      {preview && preview.current_role && (
        <p>
          You are already in <span className="font-semibold">{preview.shop_name}</span> as {preview.current_role}. This
          invitation is meant for someone else.
        </p>
      )}
      {preview && !preview.current_role && (
        <>
          <p>
            Join <span className="font-semibold">{preview.shop_name}</span> as{" "}
            <span className="font-semibold">{preview.role}</span>?
          </p>
          <p className="text-sm text-muted">{ROLE_TEXT[preview.role]}</p>
          <button type="button" disabled={busy} className={primaryButton} onClick={() => void join()}>
            {busy ? "Joining…" : `Join ${preview.shop_name}`}
          </button>
        </>
      )}
      <button type="button" className={secondaryButton} onClick={onDismiss}>
        {preview && !preview.current_role ? "Not now" : "Close"}
      </button>
    </section>
  );
}

/** For someone who got the code by phone or text rather than as a link. */
export function EnterInviteCode({ onCode }: { onCode: (code: string) => void }) {
  const [code, setCode] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.trim()) onCode(code.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-edge bg-card p-5">
      <h2 className="font-semibold">Joining someone else's shop?</h2>
      <p className="text-sm text-muted">Open the invitation link they sent, or type its code here.</p>
      <input
        placeholder="abcd-efgh-jkmn-pqrs-tvwx"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className={`${field} font-mono`}
        aria-label="Invitation code"
      />
      <button type="submit" className={secondaryButton}>
        Check code
      </button>
    </form>
  );
}
