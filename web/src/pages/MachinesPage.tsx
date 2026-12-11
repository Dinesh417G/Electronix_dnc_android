// Machines (WEB-PLAN.md §6.2): the shop's machines as its Hub reports them,
// what has been sent to them, the Hubs themselves, and the owner's switches for
// remote sending and AI drawing reading. This screen shows the machines and
// sends to them — and links each one to the lathe it is, so a send can show
// that lathe's virtual machine check (send_check.rs). Adding, changing and
// deleting a machine (addresses, serial settings, FTP logins) is done on the
// "Hub setup" tab (HubPage.tsx): it asks the Hub itself, so FTP passwords never
// come back to the app.

import { FormEvent, useEffect, useState } from "react";
import {
  Hub,
  Machine,
  MachineProfile,
  PROFILES_CHANGED,
  Role,
  claimHub,
  getShopSettings,
  linkMachineLathe,
  listHubs,
  listMachineProfiles,
  listMachines,
  revokeHub,
  setAiDrawings,
  setRemoteSend,
} from "../lib/api";
import { card, field, label, primaryButton, secondaryButton, smallField } from "../ui";
import DangerZone from "../components/DangerZone";
import MachineProfiles from "../components/MachineProfiles";
import SendProgramPanel from "../components/SendProgramPanel";
import TransferList from "../components/TransferList";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ago = (unix: number | null) => {
  if (!unix) return "never";
  const s = Math.max(0, Math.round(Date.now() / 1000 - unix));
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(unix * 1000).toLocaleDateString("en-IN");
};

function Dot({ on }: { on: boolean }) {
  return <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${on ? "bg-accent" : "bg-edge"}`} />;
}

export default function MachinesPage({ shopId, shopName, role }: { shopId: number; shopName: string; role: Role }) {
  const [machines, setMachines] = useState<Machine[] | null>(null);
  const [remoteSend, setRemote] = useState(true);
  const [aiDrawings, setAiDrawingsOn] = useState(true);
  const [hubs, setHubs] = useState<Hub[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [lathes, setLathes] = useState<MachineProfile[]>([]);
  const [lathesChanged, setLathesChanged] = useState(0);
  const [linkError, setLinkError] = useState<string | null>(null);
  /** The machine whose "Send a program" panel is open. */
  const [sendTo, setSendTo] = useState<number | null>(null);
  const isOwner = role === "owner";
  const canLink = role !== "operator";

  useEffect(() => {
    let live = true;
    listMachineProfiles(shopId)
      .then((r) => live && setLathes(r.profiles))
      .catch(() => live && setLathes([]));
    return () => {
      live = false;
    };
  }, [shopId, lathesChanged]);

  // Lathes are edited in the section below and on other tabs, which stay mounted.
  useEffect(() => {
    const bump = () => setLathesChanged((n) => n + 1);
    window.addEventListener(PROFILES_CHANGED, bump);
    return () => window.removeEventListener(PROFILES_CHANGED, bump);
  }, []);

  const link = async (machineId: number, profileId: number | null) => {
    setLinkError(null);
    try {
      setMachines(await linkMachineLathe(shopId, machineId, profileId));
      window.dispatchEvent(new Event(PROFILES_CHANGED));
    } catch (e) {
      setLinkError(message(e));
    }
  };

  useEffect(() => {
    let live = true;
    Promise.all([listMachines(shopId), listHubs(shopId), getShopSettings(shopId)])
      .then(([m, h, settings]) => {
        if (!live) return;
        setMachines(m.machines);
        setRemote(m.remote_send_enabled);
        setAiDrawingsOn(settings.ai_drawings_allowed);
        setHubs(h);
        setError(null);
      })
      .catch((e) => live && setError(message(e)));
    // Online dots go stale; look again every 15 s while this tab is open.
    const t = setTimeout(() => setReload((n) => n + 1), 15000);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [shopId, reload]);

  if (error) return <p className="text-danger">{error}</p>;
  if (!machines || !hubs) return <p className="text-muted">Loading…</p>;

  return (
    <div className="space-y-4">
      {!remoteSend && (
        <p role="status" className="rounded-lg border border-warn bg-card px-4 py-3 text-sm">
          Remote sending is switched off for this shop. Programs can still be loaded at the machines.
        </p>
      )}
      {!aiDrawings && (
        <p role="status" className="rounded-lg border border-warn bg-card px-4 py-3 text-sm">
          AI drawing reading is switched off for this shop.
        </p>
      )}

      {/* A wide screen (27" and up) shows two columns: the machines and what was sent
          to them on the left, the Hubs and the shop's settings on the right. */}
      <div className="space-y-4 2xl:grid 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] 2xl:items-start 2xl:gap-4 2xl:space-y-0">
      <div className="min-w-0 space-y-4">
      <section className={card}>
        <h2 className="mb-2 text-lg font-semibold">Machines</h2>
        <p className="mb-2 text-sm text-muted">To add or change a machine, use the “Hub setup” tab.</p>
        {machines.length === 0 ? (
          <p className="text-sm text-muted">
            {hubs.length === 0
              ? "No Hub is paired yet. Pair the shop's Hub below; its machines appear here by themselves."
              : "The Hub has not reported any machines yet. Open the Hub setup tab → Find machines: it searches the shop network from the Hub PC for converters and Ethernet Fanucs, and you name each one you add. (ElectronIx DNC → Machines on the Hub PC does the same.)"}
          </p>
        ) : (
          <ul className="divide-y divide-edge">
            {machines.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block font-medium">{m.name}</span>
                  <span className="block text-xs text-muted">
                    {m.kind === "ftp" ? "Ethernet (FTP)" : "Serial (RS-232)"} · {m.hub_name}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-3 text-xs text-muted">
                  <LathePicker machine={m} lathes={lathes} canLink={canLink} onLink={(id) => void link(m.id, id)} />
                  <span className="flex items-center gap-1.5">
                    <Dot on={m.hub_online} /> {m.hub_online ? "Hub online" : "Hub offline"}
                  </span>
                  {remoteSend && (
                    <button
                      type="button"
                      aria-expanded={sendTo === m.id}
                      onClick={() => setSendTo(sendTo === m.id ? null : m.id)}
                      className={
                        sendTo === m.id
                          ? secondaryButton
                          : "rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-dim mouse:py-1"
                      }
                    >
                      {sendTo === m.id ? "Close" : "Send a program"}
                    </button>
                  )}
                </span>
                {sendTo === m.id && (
                  <SendProgramPanel shopId={shopId} machine={m} role={role} />
                )}
              </li>
            ))}
          </ul>
        )}
        {linkError && <p className="mt-2 text-sm text-danger">{linkError}</p>}
      </section>

      <section className={card}>
        <h2 className="mb-2 text-lg font-semibold">Sent to machines</h2>
        <TransferList shopId={shopId} />
        <p className="mt-3 text-xs text-muted">
          Every log — the Hub's own history, flow (XON/XOFF), FTP and remote requests — is on the Logs tab.
        </p>
      </section>
      </div>

      <div className="min-w-0 space-y-4">

      <section className={card}>
        <h2 className="mb-2 text-lg font-semibold">Hubs</h2>
        {hubs.length === 0 && <p className="text-sm text-muted">No Hub paired.</p>}
        <ul className="divide-y divide-edge">
          {hubs.map((h) => (
            <HubRow
              key={h.id}
              hub={h}
              isOwner={isOwner}
              onRemove={async () => {
                setHubs(await revokeHub(shopId, h.id));
                setReload((n) => n + 1);
              }}
            />
          ))}
        </ul>
        {isOwner && <PairHub shopId={shopId} onPaired={() => setReload((n) => n + 1)} />}
      </section>

      <section className={card}>
        <h2 className="mb-2 text-lg font-semibold">Lathes for the virtual machine check</h2>
        <MachineProfiles shopId={shopId} canEdit={role === "owner" || role === "programmer"} />
      </section>

      {isOwner && (
        <section className={card}>
          <h2 className="mb-1 text-lg font-semibold">Remote sending</h2>
          <p className="mb-3 text-sm text-muted">
            When off, nobody can send a program to a machine from the app — not even you. Loading at the machine still works.
          </p>
          <button
            type="button"
            className={remoteSend ? secondaryButton : `${primaryButton} w-auto`}
            onClick={() =>
              void setRemoteSend(shopId, !remoteSend)
                .then((r) => setRemote(r.remote_send_enabled))
                .catch((e) => setError(message(e)))
            }
          >
            {remoteSend ? "Switch remote sending off" : "Switch remote sending on"}
          </button>
        </section>
      )}

      {isOwner && (
        <section className={card}>
          <h2 className="mb-1 text-lg font-semibold">AI drawing reading</h2>
          <p className="mb-3 text-sm text-muted">
            Drawings you read are sent to an AI service outside India (USA). Switch this off to keep this shop's drawings away from it.
          </p>
          <button
            type="button"
            className={aiDrawings ? secondaryButton : `${primaryButton} w-auto`}
            onClick={() =>
              void setAiDrawings(shopId, !aiDrawings)
                .then((r) => setAiDrawingsOn(r.ai_drawings_allowed))
                .catch((e) => setError(message(e)))
            }
          >
            {aiDrawings ? "Switch off" : "Switch on"}
          </button>
        </section>
      )}

      {isOwner && <DangerZone shopId={shopId} shopName={shopName} />}
      </div>
      </div>
    </div>
  );
}

function HubRow({ hub, isOwner, onRemove }: { hub: Hub; isOwner: boolean; onRemove: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <li className="space-y-2 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span>
          <span className="font-medium">{hub.name}</span>
          <span className="block text-xs text-muted">
            {hub.online ? "online" : `last seen ${ago(hub.last_seen_at)}`}
            {hub.agent_version ? ` · version ${hub.agent_version}` : ""}
          </span>
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <Dot on={hub.online} /> {hub.online ? "Online" : "Offline"}
        </span>
      </div>
      {isOwner &&
        (confirm ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white mouse:py-1"
              onClick={() => void onRemove().catch((e) => setError(message(e)))}
            >
              Yes, remove — its machines leave this list
            </button>
            <button type="button" className={secondaryButton} onClick={() => setConfirm(false)}>
              Keep
            </button>
          </div>
        ) : (
          <button type="button" className={secondaryButton} onClick={() => setConfirm(true)}>
            Remove Hub
          </button>
        ))}
      {error && <p className="text-danger">{error}</p>}
    </li>
  );
}

function PairHub({ shopId, onPaired }: { shopId: number; onPaired: () => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const hub = await claimHub(shopId, code, name);
      setDone(hub.name);
      setCode("");
      setName("");
      onPaired();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 space-y-3 rounded-lg border border-edge bg-field p-3">
      <h3 className="font-semibold">Pair a Hub</h3>
      <p className="text-sm text-muted">
        The Hub shows an 8-character code on its screen for 15 minutes. Type it here — you need to be able to see the Hub.
      </p>
      <div>
        <label className={label} htmlFor="hub-code">
          Code on the Hub
        </label>
        <input
          id="hub-code"
          required
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="ABCD-EFGH"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className={`${field} font-mono uppercase tracking-widest`}
        />
      </div>
      <div>
        <label className={label} htmlFor="hub-name">
          Name (optional)
        </label>
        <input id="hub-name" maxLength={80} placeholder="e.g. Shop floor" value={name} onChange={(e) => setName(e.target.value)} className={field} />
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {done && <p className="text-sm text-accent-dim">Paired “{done}”. Its machines appear above once it connects.</p>}
      <button type="submit" disabled={busy} className={`${primaryButton} w-auto`}>
        {busy ? "Pairing…" : "Pair Hub"}
      </button>
    </form>
  );
}

/** Which lathe profile a Hub machine is — what its send-time check is read on. */
function LathePicker({
  machine,
  lathes,
  canLink,
  onLink,
}: {
  machine: Machine;
  lathes: MachineProfile[];
  canLink: boolean;
  onLink: (profileId: number | null) => void;
}) {
  const linked = lathes.find((l) => l.id === machine.profile_id);
  if (!canLink) return <span>Lathe for the check: {linked ? linked.name : "not linked"}</span>;
  if (lathes.length === 0) return <span>Add a lathe below to show its check when sending</span>;
  return (
    <label className="flex items-center gap-1.5">
      <span>Lathe for the check</span>
      <select
        aria-label={`Lathe for ${machine.name}'s check`}
        value={machine.profile_id ?? ""}
        onChange={(e) => onLink(e.target.value === "" ? null : Number(e.target.value))}
        className={`${smallField} w-auto`}
      >
        <option value="">Not linked</option>
        {lathes.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}
