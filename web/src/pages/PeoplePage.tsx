// People in a shop (plan §6.1): who is here, with which role, and invitation
// links for new people. Only an owner invites, changes roles or removes someone;
// everyone else sees the list and can leave. The server enforces all of it
// (crates/ex-api/src/members.rs) — this screen hides what a role cannot use and
// asks before anything that takes access away.

import { FormEvent, useEffect, useState } from "react";
import {
  InvitationCreated,
  People,
  Role,
  createInvitation,
  getPeople,
  leaveShop,
  removeMember,
  revokeInvitation,
  setMemberRole,
} from "../lib/api";
import { inviteLink } from "../lib/invite";
import { card, field, label, primaryButton, secondaryButton, smallField } from "../ui";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const day = (unix: number) => new Date(unix * 1000).toLocaleDateString("en-IN", { dateStyle: "medium" });

export const ROLE_TEXT: Record<Role, string> = {
  owner: "Owner — everything, including people",
  programmer: "Programmer — uploads, approves and releases programs",
  operator: "Operator — views programs, sends released ones",
};

export default function PeoplePage({
  shopId,
  shopName,
  role,
  onLeft,
  onMyRoleChanged,
}: {
  shopId: number;
  shopName: string;
  role: Role;
  /** The caller left this shop. */
  onLeft: () => void;
  /** The caller's own role changed (an owner stepped down): reload it. */
  onMyRoleChanged: () => void;
}) {
  const [people, setPeople] = useState<People | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The link just made. Held here, not in InviteCard, so cancelling that
  // invitation also takes its link off the screen — nobody shares a dead link.
  const [made, setMade] = useState<InvitationCreated | null>(null);
  const isOwner = role === "owner";

  useEffect(() => {
    let live = true;
    setPeople(null);
    setError(null);
    getPeople(shopId)
      .then((p) => live && setPeople(p))
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [shopId, role]);

  const run = async (work: () => Promise<People>) => {
    setBusy(true);
    setActionError(null);
    setConfirm(null);
    try {
      const next = await work();
      setPeople(next);
      const mine = next.members.find((m) => m.user_id === next.you);
      if (mine && mine.role !== role) onMyRoleChanged();
    } catch (e) {
      setActionError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await leaveShop(shopId);
      onLeft();
    } catch (e) {
      setActionError(message(e));
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <p className="text-danger">{error}</p>;
  if (!people) return <p className="text-muted">Loading…</p>;

  return (
    <div className="space-y-4">
      {isOwner && (
        <InviteCard
          shopId={shopId}
          shopName={shopName}
          made={made}
          setMade={setMade}
          onCreated={() => getPeople(shopId).then(setPeople).catch(() => {})}
        />
      )}

      {isOwner && people.invitations && people.invitations.length > 0 && (
        <section className={card}>
          <h2 className="mb-2 text-lg font-semibold">Invitations not used yet</h2>
          <ul className="divide-y divide-edge">
            {people.invitations.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="min-w-0">
                  <span className="block font-medium">{inv.label || "No label"}</span>
                  <span className="block text-xs text-muted">
                    {inv.role} · works until {day(inv.expires_at)}
                  </span>
                </span>
                {confirm === `revoke-${inv.id}` ? (
                  <span className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      className="rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white mouse:py-1"
                      onClick={() => {
                        if (made?.invitation.id === inv.id) setMade(null);
                        void run(() => revokeInvitation(shopId, inv.id));
                      }}
                    >
                      Yes, cancel it
                    </button>
                    <button type="button" className={secondaryButton} onClick={() => setConfirm(null)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button type="button" className={secondaryButton} onClick={() => setConfirm(`revoke-${inv.id}`)}>
                    Cancel
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={card}>
        <h2 className="mb-2 text-lg font-semibold">People in {shopName}</h2>
        {actionError && <p className="mb-2 text-sm text-danger">{actionError}</p>}
        <ul className="divide-y divide-edge">
          {people.members.map((m) => {
            const you = m.user_id === people.you;
            return (
              <li key={m.user_id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="min-w-0 break-all font-medium">
                    {m.email ?? `User ${m.user_id}`}
                    {you && <span className="text-muted"> (you)</span>}
                  </span>
                  <span className="text-xs text-muted">joined {day(m.joined_at)}</span>
                </div>
                {isOwner ? (
                  <div className="flex flex-wrap gap-2">
                    <select
                      aria-label={`Role of ${m.email ?? m.user_id}`}
                      value={m.role}
                      disabled={busy}
                      className={`${smallField} w-auto`}
                      onChange={(e) => {
                        const next = e.target.value as Role;
                        // Making an owner hands over the shop: ask first.
                        if (next === "owner") setConfirm(`owner-${m.user_id}`);
                        else void run(() => setMemberRole(shopId, m.user_id, next));
                      }}
                    >
                      <option value="owner">Owner</option>
                      <option value="programmer">Programmer</option>
                      <option value="operator">Operator</option>
                    </select>
                    {!you &&
                      (confirm === `remove-${m.user_id}` ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            className="rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white mouse:py-1"
                            onClick={() => void run(() => removeMember(shopId, m.user_id))}
                          >
                            Yes, remove
                          </button>
                          <button type="button" className={secondaryButton} onClick={() => setConfirm(null)}>
                            Keep
                          </button>
                        </>
                      ) : (
                        <button type="button" className={secondaryButton} onClick={() => setConfirm(`remove-${m.user_id}`)}>
                          Remove
                        </button>
                      ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted">{ROLE_TEXT[m.role]}</p>
                )}
                {confirm === `owner-${m.user_id}` && (
                  <div className="rounded-lg border border-warn bg-field p-3 text-sm">
                    <p>
                      Make {m.email ?? "this person"} an owner? Owners can invite and remove anyone — including you.
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white mouse:py-1"
                        onClick={() => void run(() => setMemberRole(shopId, m.user_id, "owner"))}
                      >
                        Yes, make owner
                      </button>
                      <button type="button" className={secondaryButton} onClick={() => setConfirm(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={card}>
        <h2 className="mb-2 font-semibold">What each role can do</h2>
        <ul className="space-y-1 text-sm text-muted">
          {(Object.keys(ROLE_TEXT) as Role[]).map((r) => (
            <li key={r}>{ROLE_TEXT[r]}</li>
          ))}
        </ul>
        <div className="mt-4">
          {confirm === "leave" ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                className="rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white mouse:py-1"
                onClick={() => void leave()}
              >
                Yes, leave {shopName}
              </button>
              <button type="button" className={secondaryButton} onClick={() => setConfirm(null)}>
                Stay
              </button>
            </div>
          ) : (
            <button type="button" className={secondaryButton} onClick={() => setConfirm("leave")}>
              Leave shop
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function InviteCard({
  shopId,
  shopName,
  made,
  setMade,
  onCreated,
}: {
  shopId: number;
  shopName: string;
  made: InvitationCreated | null;
  setMade: (m: InvitationCreated | null) => void;
  onCreated: () => void;
}) {
  const [role, setRole] = useState<"operator" | "programmer">("operator");
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCopied(false);
    setMade(null);
    try {
      setMade(await createInvitation(shopId, role, who));
      setWho("");
      onCreated();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const link = made ? inviteLink(made.code) : "";
  const text = made
    ? `Join ${shopName} on ElectronIx Cloud as ${made.invitation.role}: ${link}\nCode: ${made.code_display} — works once, until ${day(made.invitation.expires_at)}.`
    : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError("could not copy — select the link and copy it by hand");
    }
  };

  return (
    <section className={card}>
      <h2 className="mb-1 text-lg font-semibold">Invite someone</h2>
      <p className="mb-3 text-sm text-muted">
        Make a link and send it on WhatsApp. It lets one person in, with the role you pick, for 7 days.
      </p>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className={label} htmlFor="invite-role">
            Role
          </label>
          <select
            id="invite-role"
            value={role}
            onChange={(e) => setRole(e.target.value as "operator" | "programmer")}
            className={field}
          >
            <option value="operator">{ROLE_TEXT.operator}</option>
            <option value="programmer">{ROLE_TEXT.programmer}</option>
          </select>
        </div>
        <div>
          <label className={label} htmlFor="invite-who">
            Who is it for? (only you see this)
          </label>
          <input
            id="invite-who"
            maxLength={80}
            placeholder="e.g. Ravi — lathe 2"
            value={who}
            onChange={(e) => setWho(e.target.value)}
            className={field}
          />
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Making…" : "Make invitation link"}
        </button>
      </form>

      {made && (
        <div className="mt-4 space-y-2 rounded-lg border border-accent bg-field p-3 text-sm">
          <p className="font-medium">
            Invitation for {made.invitation.role === "operator" ? "an" : "a"} {made.invitation.role}
            {made.invitation.label ? ` (${made.invitation.label})` : ""}
          </p>
          <input readOnly value={link} aria-label="Invitation link" className={`${smallField} font-mono`} onFocus={(e) => e.target.select()} />
          <p>
            Code: <span className="font-mono font-semibold tracking-wide">{made.code_display}</span>
          </p>
          <p className="text-xs text-muted">
            Send it now — for safety it is shown only once. Anyone who has the link can use it, so send it only to that
            person.
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              className="rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white mouse:py-1"
              href={`https://wa.me/?text=${encodeURIComponent(text)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Share on WhatsApp
            </a>
            <button type="button" className={secondaryButton} onClick={() => void copy()}>
              {copied ? "Copied ✓" : "Copy message"}
            </button>
            <button type="button" className={secondaryButton} onClick={() => setMade(null)}>
              Done
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
