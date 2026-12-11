// "Find machines" — the desktop app's network scan, run from the app. The SCAN
// runs on the Hub PC (so it sees the shop network, not this phone's): it looks
// for serial converters and Ethernet Fanuc controls, and each one found can be
// added as a machine in a click. The person still names it.
//
// Same promise as the desktop: each probe opens a connection and closes it at
// once, nothing is ever sent, and machines already added are not touched. It can
// take a while (up to about 2 minutes on a big network), so the elapsed time is
// shown while the Hub works.
//
// Started, then checked (2026-12-11): the server answers the start at once with a
// scan id, and this dialog asks where the scan is every 2 seconds until it is done
// or failed, the dialog closes, or it is clearly overdue. No request waits for the
// Hub, so a proxy that cuts long requests (Cloudflare: 100 s) cannot lose the answer.

import { useEffect, useRef, useState } from "react";
import { ApiError } from "../lib/api";
import { getNetworkScan, startNetworkScan, type FoundDevice, type NetworkScan } from "../lib/hubApi";
import { card, field, label, primaryButton, secondaryButton } from "../ui";
import type { MachinePrefill } from "./HubMachineForm";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** How often the dialog asks where the scan is. */
const POLL_MS = 2000;
/** Past the Hub's limit, how long to keep asking before saying it is overdue. */
const OVERDUE_GRACE_MS = 30_000;
const OVERDUE =
  "The search did not finish in time and the server stopped reporting on it. Check the Hub PC is on, then search again.";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const KIND_WORDS: Record<FoundDevice["kind"], string> = {
  serial_converter: "Serial converter",
  fanuc_control: "Ethernet Fanuc",
  converter_by_mac: "Converter (port unknown)",
  open_port: "Open port",
};

/** What a found device becomes in the add form. No name: the person names it. */
function prefillFor(d: FoundDevice, thisPc: string[]): MachinePrefill {
  if (d.kind === "fanuc_control") {
    const host = thisPc.length > 0 ? thisPc.join(" or ") : "the Hub PC's address";
    return {
      transport: "ftp",
      notes: `Ethernet Fanuc at ${d.ip}. On the control, set the FTP host to ${host}, port 21.`,
    };
  }
  return {
    transport: "serial",
    converter_ip: d.ip,
    // A converter recognised by its MAC alone: start from the bench converters' port;
    // its settings page (http://<ip>/) shows the real one.
    tcp_port: d.port ?? 4196,
    notes: d.port === null ? `Found by its MAC (${d.mac}); check the port on http://${d.ip}/` : null,
  };
}

/** "192.168.1.20, 192.168.1.0/24" → ["192.168.1.20", "192.168.1.0/24"]. */
function splitList(text: string): string[] {
  return text
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

export default function HubScanDialog({
  shopId,
  hubId,
  onAdd,
  onClose,
}: {
  shopId: number;
  hubId: number;
  onAdd: (prefill: MachinePrefill) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [limitSecs, setLimitSecs] = useState<number | null>(null);
  const [result, setResult] = useState<NetworkScan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [extraPorts, setExtraPorts] = useState("");
  const [range, setRange] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Count the seconds while the Hub scans.
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsed(0);
    const t = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(t);
  }, [busy]);

  const run = async () => {
    setError(null);
    const ports = splitList(extraPorts).map(Number);
    if (ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) {
      setError("Ports must be whole numbers from 1 to 65535.");
      return;
    }
    setBusy(true);
    setLimitSecs(null);
    try {
      // Extra ports are tried on top of the usual ones, not instead of them.
      const withDefaults = ports.length > 0 ? [4196, 4001, 8899, 10001, 2101, 8193, ...ports] : [];
      const started = await startNetworkScan(shopId, hubId, withDefaults, splitList(range));
      if (!mounted.current) return;
      setLimitSecs(started.limit_secs);
      const giveUpAt = Date.now() + started.limit_secs * 1000 + OVERDUE_GRACE_MS;
      // Ask every 2 s until the scan ends, the dialog closes, or it is overdue.
      for (;;) {
        await sleep(POLL_MS);
        if (!mounted.current) return;
        let s;
        try {
          s = await getNetworkScan(shopId, hubId, started.id);
        } catch (e) {
          // A phone losing signal for a moment is not the end of the search: keep
          // asking until it is overdue. Any answer from the server is final.
          if (e instanceof ApiError && e.status === 0 && Date.now() <= giveUpAt) continue;
          throw e;
        }
        if (!mounted.current) return;
        if (s.state === "done" && s.result) {
          setResult(s.result);
          return;
        }
        if (s.state === "failed" || s.state === "done") {
          setError(s.error ?? "The Hub could not finish the search. Search again.");
          return;
        }
        if (Date.now() > giveUpAt) {
          setError(OVERDUE);
          return;
        }
      }
    } catch (e) {
      if (mounted.current) setError(message(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <section className={`${card} space-y-4`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Find machines on the Hub's network</h2>
          <p className="mt-1 text-sm text-muted">
            The Hub PC looks for serial converters and Ethernet Fanuc controls on its own network, so nobody has to type
            an address.
          </p>
        </div>
        <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8 shrink-0`} onClick={onClose}>
          Close
        </button>
      </div>

      <div className="rounded-lg border border-edge bg-field p-3 text-sm text-muted">
        Each device gets a connection that is closed at once — <b className="text-primary">nothing is ever sent</b>, so
        no machine receives a byte. Machines already added are not touched. Avoid searching while another PC is
        drip-feeding through a converter: some converters drop their connection for a moment when anyone else connects.
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`${primaryButton} min-h-[44px] mouse:min-h-8 w-auto`} disabled={busy} onClick={() => void run()}>
          {busy ? "Searching…" : result ? "Search again" : "Search the network"}
        </button>
        <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={() => setShowMore((v) => !v)}>
          {showMore ? "Hide options" : "More options"}
        </button>
      </div>
      <p className="text-xs text-muted">The search can take up to 2 minutes.</p>

      {busy && (
        <p role="status" className="text-sm">
          The Hub is searching… <span className="font-mono">{elapsed} s</span> so far
          {limitSecs !== null && <> (at most {Math.ceil(limitSecs / 60)} min)</>}. Keep this page open.
        </p>
      )}

      {showMore && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="scan-ports">
              Also try these ports
            </label>
            <input
              id="scan-ports"
              className={`${field} font-mono`}
              value={extraPorts}
              placeholder="e.g. 20108, 23"
              onChange={(e) => setExtraPorts(e.target.value)}
            />
          </div>
          <div>
            <label className={label} htmlFor="scan-range">
              Search this range instead
            </label>
            <input
              id="scan-range"
              className={`${field} font-mono`}
              value={range}
              autoCapitalize="none"
              placeholder="e.g. 192.168.1.0/24"
              onChange={(e) => setRange(e.target.value)}
            />
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      {result && (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Searched {result.scanned.join(", ") || "the Hub's network"} — {result.hosts_probed} addresses in{" "}
            {(result.took_ms / 1000).toFixed(1)} s.
          </p>

          {result.this_pc.length > 0 && (
            <p className="rounded-lg border border-edge bg-field p-3 text-sm">
              The Hub PC's address on this network:{" "}
              <span className="font-mono font-semibold">{result.this_pc.join(", ")}</span>
              <span className="mt-1 block text-muted">
                Set this as the FTP host on an Ethernet Fanuc (port 21 unless you changed it).
              </span>
            </p>
          )}

          {result.found.length === 0 ? (
            <p className="text-sm">
              Nothing found. Check the converter has power and a network cable, then search again. A new converter still
              on its factory address may be on another network — set it up with its own tool first.
            </p>
          ) : (
            <ul className="divide-y divide-edge">
              {result.found.map((d) => (
                <li key={`${d.ip}:${d.port ?? "mac"}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <p className="font-mono text-sm font-semibold">
                      {d.ip}
                      {d.port !== null && <span className="font-normal text-muted">:{d.port}</span>}
                    </p>
                    <p className="text-sm">{KIND_WORDS[d.kind]}</p>
                    <p className="text-xs text-muted">{d.label}</p>
                    {(d.mac || d.hint) && (
                      <p className="text-xs text-muted">
                        {d.mac && <span className="font-mono">{d.mac}</span>}
                        {d.mac && d.hint && " · "}
                        {d.hint}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`${primaryButton} min-h-[44px] mouse:min-h-8 w-auto`}
                    onClick={() => onAdd(prefillFor(d, result.this_pc))}
                  >
                    Add as machine
                  </button>
                </li>
              ))}
            </ul>
          )}

          {result.not_probed.length > 0 && (
            <p className="text-sm text-muted">
              Already added, deliberately not touched:{" "}
              {result.not_probed.map((n) => `${n.machine} (${n.ip}:${n.port})`).join(", ")}
            </p>
          )}

          {result.notes.length > 0 && (
            <div className="text-sm">
              <button
                type="button"
                className="min-h-[44px] mouse:min-h-8 text-muted underline"
                aria-expanded={showNotes}
                onClick={() => setShowNotes((v) => !v)}
              >
                {showNotes ? "Hide details" : `Details (${result.notes.length})`}
              </button>
              {showNotes && (
                <ul className="list-disc space-y-1 pl-5 text-muted">
                  {result.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
