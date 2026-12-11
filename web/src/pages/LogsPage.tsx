// Logs: what was sent from the app, and the Hub's own history, flow (XON/XOFF),
// FTP and remote-request logs — the web twin of the desktop's Logs / Flow Logs /
// FTP Logs pages. The Hub's logs are read through ElectronIx Cloud, which asks the
// Hub over its one WebSocket (hub_call, see lib/hubApi.ts), so they are only as
// live as the Hub is: an offline Hub keeps its last data on screen and is not polled.
//
// Polling: the visible section refreshes every 3 s while this tab is on screen, the
// browser tab is visible and the Hub is online. App.tsx renders this page only while
// the Logs tab is active, so leaving the tab unmounts it and every timer dies with it.

import { useCallback, useEffect, useRef, useState } from "react";
import TransferList from "../components/TransferList";
import { Hub, Machine, Role, listHubs, listMachines } from "../lib/api";
import {
  FlowEvent,
  FlowLogEntry,
  FtpLogEntry,
  HubMachineInfo,
  HubTransfer,
  getFlowLog,
  getFtpLog,
  getHubTransfers,
  listHubMachines,
} from "../lib/hubApi";
import { card, field, secondaryButton } from "../ui";

type Section = "sent" | "hub" | "flow" | "ftp";

const SECTIONS: { id: Section; label: string }[] = [
  { id: "sent", label: "Sent from the app" },
  { id: "hub", label: "Hub history" },
  { id: "flow", label: "Flow log" },
  { id: "ftp", label: "FTP log" },
];

const POLL_MS = 3000;
const HUB_POLL_MS = 15000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ─── formatting, as the desktop shows it ─────────────────────────────────────

const fmtTime = (ms: number) => (ms ? new Date(ms).toLocaleTimeString([], { hour12: false }) : "—");
const fmtClock = (d: Date) => d.toLocaleTimeString([], { hour12: false });
// The Hub stamps "YYYY-MM-DD HH:MM:SS" (UTC, SQLite datetime('now')); shown as it is.
const fmtStamp = (s: string | null) => s ?? "—";
const modeText = (m: string) => (m === "dripfeed" ? "Drip-feed" : m === "bulk" ? "Bulk" : m);
const dirText = (d: string) => (d === "download" ? "PC→CNC" : "CNC→PC");
const oNum = (n: number) => `O${String(n).padStart(4, "0")}`;

const resultClass = (result: string) =>
  result === "success"
    ? "text-accent"
    : result === "failed"
      ? "text-danger"
      : result === "running"
        ? "text-muted"
        : "text-primary";

const levelClass = (level: string) => {
  switch (level) {
    case "error":
      return "text-danger";
    case "warn":
      return "text-warn";
    case "data":
      return "text-accent-dim";
    case "auth":
      return "text-accent";
    default:
      return "text-muted";
  }
};

const kindClass = (event: FlowEvent): string => {
  switch (event.kind) {
    case "aborted":
    case "resume_timeout":
    case "link_closed_while_paused":
    case "upload_rejected":
      return "text-danger";
    case "paused":
    case "remote_request_not_found":
    case "remote_request_timed_out":
    case "remote_request_superseded":
    case "remote_request_cancelled":
      return "text-warn";
    case "resumed":
    case "completed":
    case "remote_request_completed":
      return "text-accent";
    case "upload_received":
      return event.warning ? "text-warn" : "text-accent";
    default:
      return "text-muted";
  }
};

const isRemote = (e: FlowEvent) => e.kind.startsWith("remote_request");

/** The remote-request events in the desktop's words (the row carries the "Remote request:" label). */
function remoteText(e: FlowEvent): string | null {
  switch (e.kind) {
    case "remote_request_received":
      return e.target === null
        ? "received — no parseable (O####) comment, nothing sent"
        : `received — wants ${oNum(e.target)}`;
    case "remote_request_not_found":
      return `${oNum(e.target)} — no ${e.content_scan ? "name or content" : "file-name"} match among ${e.files_seen} library file(s), nothing sent`;
    case "remote_request_armed":
      return `${oNum(e.target)} → ${e.file} — armed (${e.mode}, ${e.wait_secs}s window)`;
    case "remote_request_sending":
      return `${oNum(e.target)} → sending ${e.file}…`;
    case "remote_request_completed":
      return `${oNum(e.target)} → sent ${e.file}, ${e.bytes} byte(s)`;
    case "remote_request_timed_out":
      return `${oNum(e.target)} — no DC1 within ${e.waited_secs}s, back to listening`;
    case "remote_request_superseded":
      return `${oNum(e.old_target)} superseded by ${oNum(e.new_target)}`;
    case "remote_request_cancelled":
      return `${oNum(e.target)} cancelled — ${e.reason}`;
    default:
      return null;
  }
}

/** The newest event of one machine as a status sentence. */
function statusLine(newest: FlowLogEntry | undefined, nowMs: number): { text: string; cls: string } {
  if (!newest) return { text: "No flow events yet for this machine.", cls: "text-muted" };
  const e = newest.event;
  const remote = remoteText(e);
  if (remote !== null) return { text: `Remote request: ${remote}`, cls: kindClass(e) };
  switch (e.kind) {
    case "started":
      return { text: `Sending — ${e.lines_total} line(s), flow control ${e.flow_control}`, cls: "text-muted" };
    case "waiting_initial_xon":
      return { text: "Waiting for the CNC's initial XON (DC1)…", cls: "text-muted" };
    case "initial_xon_seen":
      return { text: "XON (DC1) seen — sending", cls: "text-muted" };
    case "initial_xon_timeout":
      return { text: "No initial XON (DC1) — sending anyway", cls: "text-warn" };
    case "paused": {
      const secs = Math.max(0, Math.floor((nowMs - newest.ts_ms) / 1000));
      return {
        text: `PAUSED by XOFF (DC3) — after ${e.lines_sent}/${e.lines_total} line(s) — ${secs}s and counting`,
        cls: "text-danger font-medium",
      };
    }
    case "resumed":
      return { text: `Resumed — was paused ${(e.paused_ms / 1000).toFixed(1)}s`, cls: "text-accent" };
    case "resume_timeout":
      return { text: "STOPPED — held in XOFF too long with no XON to resume", cls: "text-danger font-medium" };
    case "link_closed_while_paused":
      return { text: "STOPPED — link closed while paused by XOFF", cls: "text-danger font-medium" };
    case "aborted":
      return { text: `STOPPED — ${e.reason}`, cls: "text-danger font-medium" };
    case "completed":
      return {
        text: `Done — ${e.bytes_sent} byte(s), ${e.lines_sent} line(s), ${e.pauses} pause(s)`,
        cls: "text-accent",
      };
    case "upload_rejected":
      return { text: `RECEIVE REJECTED — ${e.hint}`, cls: "text-danger font-medium" };
    case "upload_received":
      return e.warning
        ? { text: `Received WITH WARNING — ${e.bytes} byte(s) — ${e.warning}`, cls: "text-warn font-medium" }
        : { text: `Received — ${e.bytes} byte(s)`, cls: "text-accent" };
    default:
      return { text: newest.message, cls: "text-muted" };
  }
}

// ─── polling ─────────────────────────────────────────────────────────────────

/**
 * Loads `load()` when `canLoad` turns true or `key` changes, then every `ms` while
 * `running`, `canLoad` and the browser tab is visible. A changed `key` clears the data;
 * `canLoad` going false (Hub offline, section hidden) keeps it. The newest request wins.
 */
function useLive<T>(
  load: () => Promise<T>,
  key: string,
  canLoad: boolean,
  running: boolean,
  ms: number = POLL_MS,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const canLoadRef = useRef(canLoad);
  canLoadRef.current = canLoad;
  const seq = useRef(0);
  const lastKey = useRef<string | null>(null);

  const run = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const d = await loadRef.current();
      if (mine !== seq.current) return;
      setData(d);
      setError(null);
      setUpdatedAt(new Date());
    } catch (e) {
      if (mine === seq.current) setError(message(e));
    }
  }, []);

  useEffect(() => {
    if (lastKey.current !== key) {
      lastKey.current = key;
      seq.current++;
      setData(null);
      setError(null);
      setUpdatedAt(null);
    }
    if (canLoad) void run();
  }, [key, canLoad, run]);

  // Dies with the component; an answer arriving after unmount is dropped.
  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );

  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === "visible") {
        if (canLoadRef.current) void run();
        setTick((n) => n + 1);
      }
    };
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [run]);

  useEffect(() => {
    if (!running || !canLoad || document.visibilityState !== "visible") return;
    const timer = setTimeout(() => {
      void run();
      setTick((n) => n + 1);
    }, ms);
    return () => clearTimeout(timer);
  }, [running, canLoad, ms, tick, run]);

  return { data, error, updatedAt, refresh: run };
}

// ─── the page ────────────────────────────────────────────────────────────────

export default function LogsPage({ shopId, role }: { shopId: number; role: Role }) {
  void role;
  const [section, setSection] = useState<Section>("sent");
  const [hubChoice, setHubChoice] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  // Filters: a cloud machine id for the app's sends, a Hub machine id for the Hub's logs.
  const [sentMachine, setSentMachine] = useState("");
  const [hubMachine, setHubMachine] = useState("");
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [sentUpdated, setSentUpdated] = useState<Date | null>(null);
  const [sentBump, setSentBump] = useState(0);

  const hubs = useLive<Hub[]>(() => listHubs(shopId), `hubs:${shopId}`, true, true, HUB_POLL_MS);
  const hub = hubs.data?.find((h) => h.id === hubChoice) ?? hubs.data?.[0] ?? null;
  const hubId = hub?.id ?? 0;
  const online = hub?.online ?? false;

  const cloudMachines = useLive<Machine[]>(
    () => listMachines(shopId).then((r) => r.machines),
    `cm:${shopId}`,
    section === "sent",
    false,
  );
  // The Hub's own machine names, for the filters and the flow log's machine column.
  const hubMachines = useLive<HubMachineInfo[]>(
    () => listHubMachines(shopId, hubId).then((r) => r.machines),
    `hm:${shopId}:${hubId}`,
    online && section !== "sent",
    false,
  );
  const history = useLive<HubTransfer[]>(
    () => getHubTransfers(shopId, hubId, 200).then((r) => r.transfers),
    `ht:${shopId}:${hubId}`,
    online && section === "hub",
    !paused,
  );
  const flow = useLive<FlowLogEntry[]>(
    () => getFlowLog(shopId, hubId, hubMachine === "" ? null : Number(hubMachine), 300).then((r) => r.entries),
    `fl:${shopId}:${hubId}:${hubMachine}`,
    online && section === "flow",
    !paused,
  );
  const ftp = useLive<FtpLogEntry[]>(
    () => getFtpLog(shopId, hubId, 300).then((r) => r.entries),
    `ftp:${shopId}:${hubId}`,
    online && section === "ftp",
    !paused,
  );

  const active = section === "hub" ? history : section === "flow" ? flow : section === "ftp" ? ftp : null;
  const updated = section === "sent" ? sentUpdated : (active?.updatedAt ?? null);
  const onHubSection = section !== "sent";

  const refreshNow = () => {
    if (section === "sent") setSentBump((n) => n + 1);
    else void active?.refresh();
  };

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Logs" className="flex flex-wrap gap-2">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={section === s.id}
            onClick={() => setSection(s.id)}
            className={`min-h-[44px] mouse:min-h-8 rounded-lg border px-4 text-sm font-semibold ${
              section === s.id
                ? "border-accent bg-accent text-white"
                : "border-edge bg-card text-primary hover:border-accent"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      <section className={`${card} space-y-4`}>
        {/* Hub picker, and the controls every section shares. */}
        <div className="flex flex-wrap items-end gap-3">
          {onHubSection && hubs.data && hubs.data.length > 1 && (
            <label className="block min-w-0 flex-1 sm:flex-none">
              <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-muted">Hub</span>
              <select
                className={`${field} sm:w-auto sm:min-w-56`}
                value={hubId}
                onChange={(e) => {
                  setHubChoice(Number(e.target.value));
                  setHubMachine("");
                }}
              >
                {hubs.data.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} {h.online ? "" : "(offline)"}
                  </option>
                ))}
              </select>
            </label>
          )}

          {section === "sent" && (
            <MachineSelect
              label="Machine"
              value={sentMachine}
              onChange={setSentMachine}
              options={(cloudMachines.data ?? []).map((m) => ({ id: m.id, name: m.name }))}
            />
          )}
          {(section === "hub" || section === "flow") && (
            <MachineSelect
              label="Machine"
              value={hubMachine}
              onChange={setHubMachine}
              options={(hubMachines.data ?? []).map((m) => ({ id: m.id, name: m.name }))}
            />
          )}
          {section === "flow" && (
            <label className="flex min-h-[44px] mouse:min-h-8 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 mouse:h-4 mouse:w-4"
                checked={remoteOnly}
                onChange={(e) => setRemoteOnly(e.target.checked)}
              />
              Remote requests only
            </label>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted">{updated ? `updated ${fmtClock(updated)}` : "not loaded yet"}</span>
            <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={refreshNow}>
              Refresh
            </button>
            <button
              type="button"
              className={`${secondaryButton} min-h-[44px] mouse:min-h-8`}
              aria-pressed={paused}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? "Resume" : "Pause"}
            </button>
          </div>
        </div>

        {onHubSection && hubs.error && !hubs.data && <p className="text-sm text-danger">{hubs.error}</p>}
        {onHubSection && hubs.data && hubs.data.length === 0 && (
          <p className="text-sm text-muted">No Hub is paired in this shop yet. Pair one on the Hub tab.</p>
        )}
        {onHubSection && hub && !hub.online && (
          <p className="text-sm text-warn">
            {hub.name} is offline — showing the last data it sent
            {active?.data ? "" : " (none yet)"}; it is not refreshed until the Hub is back.
          </p>
        )}
        {paused && <p className="text-xs text-muted">Paused — this page is not refreshing by itself.</p>}

        {section === "sent" && (
          <TransferList
            shopId={shopId}
            machineId={sentMachine === "" ? undefined : Number(sentMachine)}
            limit={100}
            idleMs={POLL_MS}
            paused={paused}
            refreshKey={sentBump}
            onUpdated={setSentUpdated}
          />
        )}

        {section === "hub" && hub && (
          <HubHistoryView
            state={history}
            machine={hubMachine}
            hubName={hub.name}
          />
        )}
        {section === "flow" && hub && (
          <FlowView
            state={flow}
            machines={hubMachines.data ?? []}
            machine={hubMachine}
            remoteOnly={remoteOnly}
          />
        )}
        {section === "ftp" && hub && <FtpView state={ftp} />}
      </section>
    </div>
  );
}

function MachineSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { id: number; name: string }[];
}) {
  return (
    <label className="block min-w-0 flex-1 sm:flex-none">
      <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <select className={`${field} sm:w-auto sm:min-w-56`} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All machines</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

type Live<T> = { data: T[] | null; error: string | null };

/** The API's sentence, plus the "Loading…" state; null once there is data to draw. */
function Status<T>({ state, empty }: { state: Live<T>; empty: string }) {
  return (
    <>
      {state.error && <p className="text-sm text-danger">{state.error}</p>}
      {!state.data && !state.error && <p className="text-sm text-muted">Loading…</p>}
      {state.data && state.data.length === 0 && <p className="text-sm text-muted">{empty}</p>}
    </>
  );
}

// ─── Hub history ─────────────────────────────────────────────────────────────

function HubHistoryView({ state, machine, hubName }: { state: Live<HubTransfer>; machine: string; hubName: string }) {
  const rows = (state.data ?? []).filter((t) => machine === "" || t.machine_id === Number(machine));
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">
        {hubName}'s own transfer history: sends and receives from the desktop app, FTP fetches and remote requests,
        and the sends made from this app. Times are as the Hub records them (UTC). Serial + FTP.
      </p>
      <Status state={{ data: state.data && rows, error: state.error }} empty="No transfers recorded yet. Completed downloads, uploads, drip-feeds and FTP RETR/STOR appear here." />
      {rows.length > 0 && (
        <>
          <p className="text-xs text-muted">{rows.length} transfer(s)</p>
          <ul className="divide-y divide-edge md:hidden">
            {rows.map((t) => (
              <li key={t.id} className="space-y-0.5 py-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="min-w-0 break-words font-medium">{t.machine_name}</span>
                  <span className={`text-xs font-semibold ${resultClass(t.result)}`}>{t.result}</span>
                </div>
                <p className="text-xs text-muted">
                  {dirText(t.direction)} · {modeText(t.mode)} · {t.bytes.toLocaleString("en-IN")} bytes
                </p>
                <p className="break-words font-mono text-xs text-muted">
                  {fmtStamp(t.started_at)} → {fmtStamp(t.finished_at)}
                </p>
                {t.error && <p className="break-words text-xs text-danger">{t.error}</p>}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border border-edge md:block">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-field">
                <tr className="border-b border-edge text-left text-muted">
                  <th className="px-3 py-1.5 font-medium">Started</th>
                  <th className="px-3 py-1.5 font-medium">Finished</th>
                  <th className="px-3 py-1.5 font-medium">Machine</th>
                  <th className="px-3 py-1.5 font-medium">Dir</th>
                  <th className="px-3 py-1.5 font-medium">Mode</th>
                  <th className="px-3 py-1.5 text-right font-medium">Bytes</th>
                  <th className="px-3 py-1.5 font-medium">Result</th>
                  <th className="px-3 py-1.5 font-medium">Error</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className="border-b border-edge">
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">{fmtStamp(t.started_at)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">{fmtStamp(t.finished_at)}</td>
                    <td className="px-3 py-1.5 text-primary">{t.machine_name}</td>
                    <td className="px-3 py-1.5 text-muted">{dirText(t.direction)}</td>
                    <td className="px-3 py-1.5 text-muted">{modeText(t.mode)}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-muted">{t.bytes.toLocaleString("en-IN")}</td>
                    <td className={`px-3 py-1.5 ${resultClass(t.result)}`}>{t.result}</td>
                    <td className="px-3 py-1.5 text-danger">{t.error ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Flow log ────────────────────────────────────────────────────────────────

function FlowView({
  state,
  machines,
  machine,
  remoteOnly,
}: {
  state: Live<FlowLogEntry>;
  machines: HubMachineInfo[];
  machine: string;
  remoteOnly: boolean;
}) {
  // Newest first, like the desktop.
  const all = [...(state.data ?? [])].sort((a, b) => b.ts_ms - a.ts_ms);
  const rows = remoteOnly ? all.filter((e) => isRemote(e.event)) : all;
  const nameOf = (id: number) => machines.find((m) => m.id === id)?.name ?? `#${id}`;
  const status = machine === "" ? null : statusLine(all[0], Date.now());
  const label = (e: FlowLogEntry) => {
    const r = remoteText(e.event);
    return r === null ? { remote: false, text: e.message } : { remote: true, text: r };
  };

  return (
    <div className="space-y-3">
      {status && <div className={`rounded-lg border border-edge bg-field p-3 text-sm ${status.cls}`}>{status.text}</div>}
      <details className="text-sm text-muted">
        <summary className="min-h-[44px] mouse:min-h-8 cursor-pointer py-2 mouse:py-1">What this log shows</summary>
        <p className="rounded-lg border border-edge bg-field p-3">
          For a <strong className="text-primary">send</strong> (download/drip-feed), this is the CNC's DC1/DC3
          (XON/XOFF) handshake — not just "bytes reached the converter". <strong>Zero</strong> pause/resume events can
          mean the CNC never needed to pause, <em>or</em> the converter is doing its own XON/XOFF and swallowing the
          DC1/DC3 bytes — if a machine is set for flow control but never shows a pause, check the converter's own
          flow-control setting is transparent/None. For a <strong className="text-primary">receive</strong>, a{" "}
          <strong>RECEIVE REJECTED</strong> row means the bytes were corrupt (usually a baud/parity/data-bits mismatch
          between the converter and the control). A clean program that arrives <em>without a full %…% frame</em> is
          accepted and saved with the frame repaired — it shows as a warning row, so check the program is complete
          before running it. A <strong>Remote request</strong> row is the operator asking the Hub for a program from the
          machine itself (trigger program, default O6666). The log is the Hub's last ~2000 events, in memory.
        </p>
      </details>
      <Status state={{ data: state.data && rows, error: state.error }} empty={remoteOnly ? "No remote requests in the Hub's log yet." : "No flow events yet. Run a download or drip-feed against a serial machine — send progress and any XOFF/XON pauses appear here as they happen."} />
      {rows.length > 0 && (
        <>
          <p className="text-xs text-muted">{rows.length} event(s)</p>
          <ul className="divide-y divide-edge md:hidden">
            {rows.map((e, i) => {
              const l = label(e);
              return (
                <li key={`${e.ts_ms}-${i}`} className="space-y-0.5 py-2 text-sm">
                  <p className="text-xs text-muted">
                    <span className="font-mono">{fmtTime(e.ts_ms)}</span> · {nameOf(e.machine_id)}
                  </p>
                  <p className={`break-words font-mono text-xs ${kindClass(e.event)}`}>
                    {l.remote ? `Remote request: ${l.text}` : l.text}
                  </p>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border border-edge md:block">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-field">
                <tr className="border-b border-edge text-left text-muted">
                  <th className="w-20 px-3 py-1.5 font-medium">Time</th>
                  <th className="w-32 px-3 py-1.5 font-medium">Machine</th>
                  <th className="px-3 py-1.5 font-medium">Event</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e, i) => {
                  const l = label(e);
                  return (
                    <tr key={`${e.ts_ms}-${i}`} className="border-b border-edge">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">{fmtTime(e.ts_ms)}</td>
                      <td className="px-3 py-1.5 font-mono text-muted">{nameOf(e.machine_id)}</td>
                      <td className={`px-3 py-1.5 font-mono ${kindClass(e.event)}`}>
                        {l.remote ? `Remote request: ${l.text}` : l.text}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ─── FTP log ─────────────────────────────────────────────────────────────────

function FtpView({ state }: { state: Live<FtpLogEntry> }) {
  const rows = [...(state.data ?? [])].sort((a, b) => b.ts_ms - a.ts_ms);
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">
        The Hub PC hosts the FTP server; each CNC control connects as a client and fetches (RETR) or returns (STOR)
        programs from its own library folder — logins, transfers, bind errors, server start and stop. The Hub's last
        ~500 events, in memory. Set the server up on the Hub tab.
      </p>
      <Status state={{ data: state.data && rows, error: state.error }} empty="No FTP events yet. Enable the server, then point a control at it — logins, RETR/STOR and errors appear here as they happen." />
      {rows.length > 0 && (
        <>
          <p className="text-xs text-muted">{rows.length} event(s)</p>
          <ul className="divide-y divide-edge md:hidden">
            {rows.map((e, i) => (
              <li key={`${e.ts_ms}-${i}`} className="space-y-0.5 py-2 text-sm">
                <p className="text-xs text-muted">
                  <span className="font-mono">{fmtTime(e.ts_ms)}</span> ·{" "}
                  <span className={`font-mono ${levelClass(e.level)}`}>{e.level}</span>
                  {e.user ? ` · ${e.user}` : ""}
                </p>
                <p className="break-words font-mono text-xs text-primary">{e.message}</p>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border border-edge md:block">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-field">
                <tr className="border-b border-edge text-left text-muted">
                  <th className="w-20 px-3 py-1.5 font-medium">Time</th>
                  <th className="w-16 px-3 py-1.5 font-medium">Kind</th>
                  <th className="w-32 px-3 py-1.5 font-medium">User</th>
                  <th className="px-3 py-1.5 font-medium">Event</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e, i) => (
                  <tr key={`${e.ts_ms}-${i}`} className="border-b border-edge">
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">{fmtTime(e.ts_ms)}</td>
                    <td className={`px-3 py-1.5 font-mono ${levelClass(e.level)}`}>{e.level}</td>
                    <td className="px-3 py-1.5 font-mono text-muted">{e.user ?? "—"}</td>
                    <td className="px-3 py-1.5 font-mono text-primary">{e.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
