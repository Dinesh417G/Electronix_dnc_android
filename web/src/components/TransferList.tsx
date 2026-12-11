// Transfers and their state, shared by the Machines tab, a program's "Send to
// machine" and the Logs tab. It reloads at once when anything on this page changes
// the shop's transfers (a send or a cancel fires TRANSFERS_CHANGED), every 3 s
// while a transfer is still on its way (so "waiting for READ" turns into "done"
// without touching the phone) and every `idleMs` (15 s) otherwise, so a send made
// from another phone or the Hub shows up too. Nothing polls while the page is hidden.

import { useCallback, useEffect, useRef, useState } from "react";
import { TRANSFERS_CHANGED, Transfer, TransferState, cancelTransfer, listTransfers } from "../lib/api";
import { secondaryButton } from "../ui";

export const STATE_TEXT: Record<TransferState, string> = {
  queued: "Waiting for the Hub",
  delivered: "At the Hub",
  armed: "Waiting for READ at the machine",
  sending: "Sending",
  done: "Loaded",
  failed: "Failed",
  cancelled: "Cancelled",
};

const TONE: Record<TransferState, string> = {
  queued: "border-edge text-muted",
  delivered: "border-edge text-primary",
  armed: "border-warn text-warn",
  sending: "border-accent text-accent-dim",
  done: "border-accent bg-accent text-white",
  failed: "border-danger bg-danger text-white",
  cancelled: "border-edge text-muted",
};

const FINAL: TransferState[] = ["done", "failed", "cancelled"];
const CANCELLABLE: TransferState[] = ["queued", "delivered", "armed"];

export function StateBadge({ state }: { state: TransferState }) {
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-semibold ${TONE[state]}`}>
      {STATE_TEXT[state]}
    </span>
  );
}

export default function TransferList({
  shopId,
  programId,
  machineId,
  limit = 20,
  idleMs = 15000,
  paused = false,
  onUpdated,
  refreshKey,
}: {
  shopId: number;
  /** Only this program's transfers. */
  programId?: number;
  /** Only this (cloud) machine's transfers. */
  machineId?: number;
  /** How many rows to show, newest first. */
  limit?: number;
  /** Poll interval while nothing is in flight (it is 3 s while something is). */
  idleMs?: number;
  /** Stop the timer (a send, a cancel or the page coming back into view still reloads). */
  paused?: boolean;
  /** Called after every successful load. */
  onUpdated?: (at: Date) => void;
  /** Bump to reload now (after a send). */
  refreshKey?: number;
}) {
  const [transfers, setTransfers] = useState<Transfer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const mounted = useRef(true);
  const onUpdatedRef = useRef(onUpdated);
  onUpdatedRef.current = onUpdated;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The newest request wins; an older answer arriving late is dropped.
  const load = useCallback(() => {
    const mine = ++seq.current;
    listTransfers(shopId)
      .then((t) => {
        if (!mounted.current || mine !== seq.current) return;
        setTransfers(t);
        setError(null);
        onUpdatedRef.current?.(new Date());
      })
      .catch((e) => {
        if (mounted.current && mine === seq.current) setError(e instanceof Error ? e.message : String(e));
      });
  }, [shopId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  // A send or cancel anywhere on the page, and the page coming back into view.
  useEffect(() => {
    const changed = () => load();
    const visible = () => {
      if (document.visibilityState === "visible") {
        load();
        setTick((n) => n + 1);
      }
    };
    window.addEventListener(TRANSFERS_CHANGED, changed);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener(TRANSFERS_CHANGED, changed);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [load]);

  const shown = (transfers ?? []).filter(
    (t) =>
      (programId === undefined || t.program_id === programId) &&
      (machineId === undefined || t.machine_id === machineId),
  );
  const active = (transfers ?? []).some((t) => !FINAL.includes(t.state));

  // One timer at a time, none while hidden or paused. Every tick re-arms it.
  useEffect(() => {
    if (paused || document.visibilityState !== "visible") return;
    const timer = setTimeout(
      () => {
        load();
        setTick((n) => n + 1);
      },
      active ? 3000 : idleMs,
    );
    return () => clearTimeout(timer);
  }, [active, tick, paused, idleMs, load]);

  if (error && transfers === null) return <p className="text-sm text-danger">{error}</p>;
  if (transfers === null) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <>
      {error && <p className="mb-2 text-sm text-danger">{error}</p>}
      {shown.length === 0 ? (
        <p className="text-sm text-muted">Nothing sent yet.</p>
      ) : (
        <ul className="divide-y divide-edge">
          {shown.slice(0, limit).map((t) => (
            <li key={t.id} className="space-y-1 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words">
                  <span className="font-mono font-medium">{t.program_name}</span>{" "}
                  <span className="text-muted">
                    {t.source === "pc_folder" ? `PC folder: ${t.local_path ?? t.program_name}` : `r${t.rev}`}
                    {t.mode === "drip_feed" ? " · drip-feed" : ""} →{" "}
                    {t.machine_name}
                  </span>
                </span>
                <StateBadge state={t.state} />
              </div>
              <p className="text-xs text-muted">
                {new Date(t.created_at * 1000).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                {t.requested_by ? ` · ${t.requested_by}` : ""}
                {t.detail ? ` · ${t.detail}` : ""}
              </p>
              {CANCELLABLE.includes(t.state) && (
                <button
                  type="button"
                  className={secondaryButton}
                  onClick={() =>
                    void cancelTransfer(shopId, t.id)
                      .then(setTransfers)
                      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
                  }
                >
                  Cancel
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
