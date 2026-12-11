// Hub setup: set up a shop's Hub from the app, like the desktop ElectronIx DNC
// does on the Hub PC — the Hub's FTP server, its machines (serial converter or
// Ethernet Fanuc with FTP logins, remote request, library folders) and "Find
// machines" on the shop network.
//
// Every call goes app → cloud → the Hub's one connection → the Hub's own
// request handler (contract: .claude/session/artifacts/contract-hub-call.md).
// That means the Hub must be online to change anything; when it is not, what was
// last known stays on screen and the actions are off. FTP passwords never come
// back from the Hub — a saved login shows "password set", never the password.
//
// Roles: the owner and programmers add and edit machines and search the network;
// only the owner deletes a machine or changes the FTP server; an operator reads.

import { useEffect, useState } from "react";
import { listHubs, type Hub, type Role } from "../lib/api";
import {
  addHubMachine,
  deleteHubMachine,
  listHubMachines,
  updateHubMachine,
  type HubMachineInfo,
  type HubMachineSpec,
} from "../lib/hubApi";
import { card, field, label, primaryButton, secondaryButton } from "../ui";
import FtpServerCard from "../components/FtpServerCard";
import HubMachineForm, { type MachinePrefill } from "../components/HubMachineForm";
import HubScanDialog from "../components/HubScanDialog";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const PARITY_LETTER: Record<string, string> = { none: "N", even: "E", odd: "O", space: "S", mark: "M" };

/** "9600 8N1, XON/XOFF" */
function lineSummary(m: HubMachineInfo): string {
  const parity = PARITY_LETTER[m.parity] ?? m.parity;
  const flow = m.flow_control === "xon_xoff" ? "XON/XOFF" : "no flow control";
  return `${m.baud} ${m.data_bits}${parity}${m.stop_bits}, ${flow}`;
}

function Dot({ on }: { on: boolean }) {
  return <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${on ? "bg-accent" : "bg-edge"}`} />;
}

/** `null` = closed; `{}` = add; `{ prefill }` = add one a search found; `{ initial }` = edit it. */
type FormState = null | { initial?: HubMachineInfo; prefill?: MachinePrefill };

export default function HubPage({ shopId, role }: { shopId: number; role: Role }) {
  const canEdit = role === "owner" || role === "programmer";
  const isOwner = role === "owner";

  const [hubs, setHubs] = useState<Hub[] | null>(null);
  const [hubsError, setHubsError] = useState<string | null>(null);
  const [hubId, setHubId] = useState<number | null>(null);
  const [tick, setTick] = useState(0);

  const [machines, setMachines] = useState<HubMachineInfo[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const [form, setForm] = useState<FormState>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // The shop's Hubs. Online dots go stale, so look again every 15 s while this tab is open.
  useEffect(() => {
    let live = true;
    listHubs(shopId)
      .then((h) => {
        if (!live) return;
        setHubs(h);
        setHubsError(null);
        // Keep the chosen Hub; otherwise take the first online one (or just the first).
        setHubId((cur) => (cur !== null && h.some((x) => x.id === cur) ? cur : (h.find((x) => x.online) ?? h[0])?.id ?? null));
      })
      .catch((e) => live && setHubsError(message(e)));
    const t = window.setTimeout(() => setTick((n) => n + 1), 15000);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [shopId, tick]);

  const hub = hubs?.find((h) => h.id === hubId) ?? null;
  const online = hub?.online ?? false;

  // A different Hub is a different list: forget the last one's machines and any open form.
  useEffect(() => {
    setMachines(null);
    setListError(null);
    setForm(null);
    setScanning(false);
    setConfirmDelete(null);
    setNotice(null);
    setFormError(null);
  }, [shopId, hubId]);

  // The Hub's machines, asked of the Hub itself. Not asked while it is offline;
  // when it comes back online (or after a save) this runs again.
  useEffect(() => {
    if (hubId === null || !online) return;
    let live = true;
    listHubMachines(shopId, hubId)
      .then((r) => {
        if (!live) return;
        setMachines(r.machines);
        setListError(null);
      })
      .catch((e) => live && setListError(message(e)));
    return () => {
      live = false;
    };
  }, [shopId, hubId, online, reload]);

  const save = async (spec: HubMachineSpec) => {
    if (hubId === null) return;
    setSaving(true);
    setFormError(null);
    try {
      if (form?.initial) {
        await updateHubMachine(shopId, hubId, form.initial.id, spec);
        setNotice(`Saved ${spec.name}.`);
      } else {
        await addHubMachine(shopId, hubId, spec);
        setNotice(`Added ${spec.name}.`);
      }
      setForm(null);
      setReload((n) => n + 1);
    } catch (e) {
      setFormError(message(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (m: HubMachineInfo) => {
    if (hubId === null) return;
    setDeleteError(null);
    try {
      await deleteHubMachine(shopId, hubId, m.id);
      setConfirmDelete(null);
      setNotice(`Deleted ${m.name}.`);
      setReload((n) => n + 1);
    } catch (e) {
      setDeleteError(message(e));
    }
  };

  if (hubsError) return <p role="alert" className="text-danger">{hubsError}</p>;
  if (!hubs) return <p className="text-muted">Loading…</p>;

  if (hubs.length === 0 || hubId === null || !hub) {
    return (
      <section className={card}>
        <h2 className="mb-2 text-lg font-semibold">Hub setup</h2>
        <p className="text-sm text-muted">
          No Hub is paired with this shop yet. Pair one first: Machines → Hubs → Pair a Hub (you need to be able to see the
          Hub PC's screen). Its machines and FTP server can then be set up here.
        </p>
      </section>
    );
  }

  const known = machines ?? [];

  return (
    // A wide screen (27" and up): the Hub and its FTP server on the left, its machines
    // (or the machine form) on the right.
    <div className="space-y-4 2xl:grid 2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] 2xl:items-start 2xl:gap-4 2xl:space-y-0">
      <div className="min-w-0 space-y-4">
      <section className={card}>
        <h2 className="mb-2 text-lg font-semibold">Hub setup</h2>
        <p className="mb-3 text-sm text-muted">
          Set up the Hub PC from here, the same as ElectronIx DNC does on the Hub PC itself: its FTP server and its
          machines.
        </p>
        {hubs.length > 1 ? (
          <div>
            <label className={label} htmlFor="hub-pick">
              Hub
            </label>
            <select
              id="hub-pick"
              className={field}
              value={hubId}
              onChange={(e) => setHubId(Number(e.target.value))}
            >
              {hubs.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} — {h.online ? "online" : "offline"}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm">
            <span className="font-medium">{hub.name}</span>
            <Dot on={hub.online} /> <span className="text-muted">{hub.online ? "online" : "offline"}</span>
          </p>
        )}
        {!online && (
          <p role="status" className="mt-3 rounded-lg border border-warn bg-field px-4 py-3 text-sm">
            This Hub is offline — check the Hub PC is on and connected to the internet. What was last known stays on this
            page; nothing can be changed until the Hub is back.
          </p>
        )}
        {!canEdit && <p className="mt-3 text-sm text-muted">You can look at this page; only the owner or a programmer can change machines.</p>}
      </section>

      <FtpServerCard shopId={shopId} hubId={hubId} online={online} role={role} />
      </div>

      <div className="min-w-0 space-y-4">
      {scanning && canEdit && (
        <HubScanDialog
          shopId={shopId}
          hubId={hubId}
          onAdd={(prefill) => {
            setScanning(false);
            setFormError(null);
            setNotice(null);
            setForm({ prefill });
          }}
          onClose={() => setScanning(false)}
        />
      )}

      {form && canEdit ? (
        <HubMachineForm
          // A new key per opening resets every field for the next machine.
          key={form.initial ? `edit-${form.initial.id}` : JSON.stringify(form.prefill ?? {})}
          shopId={shopId}
          hubId={hubId}
          initial={form.initial}
          prefill={form.prefill}
          busy={saving}
          error={formError}
          onSubmit={(spec) => void save(spec)}
          onCancel={() => {
            setForm(null);
            setFormError(null);
          }}
        />
      ) : (
        <section className={card}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Machines on this Hub</h2>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={`${secondaryButton} min-h-[44px] mouse:min-h-8`}
                  disabled={!online}
                  onClick={() => {
                    setNotice(null);
                    setScanning(true);
                  }}
                >
                  Find machines
                </button>
                <button
                  type="button"
                  className={`${primaryButton} min-h-[44px] mouse:min-h-8 w-auto`}
                  disabled={!online}
                  onClick={() => {
                    setNotice(null);
                    setFormError(null);
                    setScanning(false);
                    setForm({});
                  }}
                >
                  + Add machine
                </button>
              </div>
            )}
          </div>

          {notice && (
            <p role="status" className="mb-3 text-sm text-accent-dim">
              {notice}
            </p>
          )}
          {listError && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {listError}
            </p>
          )}

          {machines === null && !listError && <p className="text-sm text-muted">{online ? "Loading…" : "Nothing known yet — the Hub is offline."}</p>}
          {machines !== null && known.length === 0 && (
            <p className="text-sm text-muted">
              This Hub has no machines yet. Press <b className="text-primary">Find machines</b> to look for converters and
              Ethernet Fanucs on its network, or <b className="text-primary">+ Add machine</b> to type one in.
            </p>
          )}

          <ul className="divide-y divide-edge">
            {known.map((m) => (
              <MachineRow
                key={m.id}
                m={m}
                canEdit={canEdit && online}
                canDelete={isOwner && online}
                confirming={confirmDelete === m.id}
                deleteError={confirmDelete === m.id ? deleteError : null}
                onEdit={() => {
                  setNotice(null);
                  setFormError(null);
                  setScanning(false);
                  setForm({ initial: m });
                }}
                onAskDelete={() => {
                  setDeleteError(null);
                  setConfirmDelete(m.id);
                }}
                onKeep={() => setConfirmDelete(null)}
                onDelete={() => void remove(m)}
              />
            ))}
          </ul>
        </section>
      )}
      </div>
    </div>
  );
}

function MachineRow({
  m,
  canEdit,
  canDelete,
  confirming,
  deleteError,
  onEdit,
  onAskDelete,
  onKeep,
  onDelete,
}: {
  m: HubMachineInfo;
  canEdit: boolean;
  canDelete: boolean;
  confirming: boolean;
  deleteError: string | null;
  onEdit: () => void;
  onAskDelete: () => void;
  onKeep: () => void;
  onDelete: () => void;
}) {
  const isFtp = m.transport === "ftp";
  const logins =
    m.ftp_accounts.length > 0
      ? m.ftp_accounts.map((a) => ({ user: a.username, home: a.home_path }))
      : m.ftp_username
        ? [{ user: m.ftp_username, home: null as string | null }]
        : [];
  const af = m.auto_fetch;
  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-base font-medium">
            {m.name}{" "}
            <span className="rounded bg-field px-1.5 py-0.5 align-middle text-xs font-medium text-muted">
              {isFtp ? "Ethernet (FTP)" : "Serial (RS-232)"}
            </span>
          </p>
        </div>
        {(canEdit || canDelete) && (
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={onEdit}>
                Edit
              </button>
            )}
            {canDelete && !confirming && (
              <button
                type="button"
                className="min-h-[44px] mouse:min-h-8 rounded-lg border border-danger bg-card px-3 py-2 text-sm font-medium text-danger mouse:py-1"
                onClick={onAskDelete}
              >
                Delete
              </button>
            )}
          </div>
        )}
      </div>

      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-[10rem_1fr]">
        {isFtp ? (
          <>
            <dt className="text-muted">FTP logins</dt>
            <dd className="break-all">
              {logins.length === 0 ? (
                <span className="text-warn">none yet — add one so the control can sign in</span>
              ) : (
                <ul className="space-y-0.5">
                  {logins.map((l) => (
                    <li key={l.user}>
                      <span className="font-mono">{l.user}</span>
                      <span className="text-muted"> — password set</span>
                      {l.home && <span className="text-muted"> — home </span>}
                      {l.home && <span className="font-mono">{l.home}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </>
        ) : (
          <>
            <dt className="text-muted">Converter</dt>
            <dd className="font-mono">
              {m.converter_ip}:{m.tcp_port}
            </dd>
            <dt className="text-muted">Line settings</dt>
            <dd>
              {lineSummary(m)}
              {m.framing === "none" ? ", no % lines" : ""}
            </dd>
          </>
        )}
        <dt className="text-muted">Library folder</dt>
        <dd className="break-all font-mono">{m.library_path ?? <span className="font-sans text-muted">not set</span>}</dd>
        {!isFtp && (
          <>
            <dt className="text-muted">Remote request</dt>
            <dd>{af.enabled ? `on — O${String(af.trigger_program).padStart(4, "0")}` : "off"}</dd>
          </>
        )}
        {m.notes && (
          <>
            <dt className="text-muted">Notes</dt>
            <dd className="break-words">{m.notes}</dd>
          </>
        )}
      </dl>

      {confirming && (
        <div className="space-y-2 rounded-lg border border-danger bg-field p-3">
          <p>
            Delete <b>{m.name}</b> from this Hub? Its FTP logins stop working. The programs in its library folder are not
            deleted.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-[44px] mouse:min-h-8 rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white mouse:py-1"
              onClick={onDelete}
            >
              Yes, delete {m.name}
            </button>
            <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={onKeep}>
              Keep it
            </button>
          </div>
          {deleteError && (
            <p role="alert" className="text-danger">
              {deleteError}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
