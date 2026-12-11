// The virtual machine check of one revision (docs/SIMULATION.md): run it, show what
// LinuxCNC found, and tell the page whether it passed — a generated revision is
// approved only after a passing check (plan §8 rule 3, strict since 2026-11-20).
import { useEffect, useState } from "react";
import {
  ApiError,
  getSimulation,
  listMachineProfiles,
  MachineProfile,
  PROFILES_CHANGED,
  simulateRevision,
  Simulation,
} from "../lib/api";
import { secondaryButton, smallField } from "../ui";
import MachinePathView from "./MachinePathView";

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function duration(s: number): string {
  const m = Math.floor(s / 60);
  const rest = Math.round(s - m * 60);
  return m > 0 ? `${m} min ${rest} s` : `${rest} s`;
}

export default function VirtualMachineCheck({
  shopId,
  programId,
  rev,
  generated,
  onResult,
}: {
  shopId: number;
  programId: number;
  rev: number;
  /** A generated revision: approval waits for a pass. */
  generated: boolean;
  onResult: (sim: Simulation | null) => void;
}) {
  const [sim, setSim] = useState<Simulation | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  /** The shop's lathes; empty = checks run on the typical lathe. */
  const [profiles, setProfiles] = useState<MachineProfile[]>([]);
  /** The machine chosen here; undefined = the shop's default. */
  const [profileId, setProfileId] = useState<number | undefined>(undefined);
  /** Bumped when a machine is added, changed or removed elsewhere in the app. */
  const [machinesVersion, setMachinesVersion] = useState(0);

  useEffect(() => {
    const changed = () => setMachinesVersion((v) => v + 1);
    window.addEventListener(PROFILES_CHANGED, changed);
    return () => window.removeEventListener(PROFILES_CHANGED, changed);
  }, []);

  useEffect(() => {
    let live = true;
    listMachineProfiles(shopId)
      .then((d) => {
        if (!live) return;
        setProfiles(d.profiles);
        // The chosen machine was removed: back to the shop's default.
        setProfileId((id) => (id != null && !d.profiles.some((p) => p.id === id) ? undefined : id));
      })
      .catch(() => live && setProfiles([]));
    return () => {
      live = false;
    };
  }, [shopId, machinesVersion]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setSim(null);
    setWatching(false);
    getSimulation(shopId, programId, rev, profileId)
      .then((s) => {
        if (!live) return;
        setSim(s);
        onResult(s);
      })
      .catch((e) => {
        if (!live) return;
        // 404 = never checked: not an error worth showing.
        if (!(e instanceof ApiError && e.status === 404)) setError(message(e));
        onResult(null);
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // onResult is the page's setter; re-running for it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId, programId, rev, profileId, machinesVersion]);

  const check = async () => {
    setRunning(true);
    setError(null);
    try {
      const s = await simulateRevision(shopId, programId, rev, profileId);
      setSim(s);
      onResult(s);
    } catch (e) {
      setError(message(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-edge p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">Virtual machine check (LinuxCNC)</span>
        {sim && (
          <span className={sim.passed ? "font-semibold text-accent-dim" : "font-semibold text-danger"}>
            {sim.passed ? "Passed" : "Problems found"}
          </span>
        )}
      </div>

      {profiles.length > 0 ? (
        <label className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Machine</span>
          <select
            aria-label="Machine to check on"
            className={smallField}
            style={{ width: "auto" }}
            value={profileId ?? profiles.find((p) => p.is_default)?.id ?? profiles[0].id}
            onChange={(e) => setProfileId(Number(e.target.value))}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.is_default ? " (default)" : ""}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="text-xs text-muted">
          Checked on a typical lathe. Add the shop's own lathes on the Machines page to check against them.
        </p>
      )}

      {loading && <p className="text-muted">Looking for an earlier check…</p>}

      {!loading && !sim && (
        <div className="space-y-2">
          <p className="text-muted">
            {generated
              ? "Not checked yet. A generated program is approved only after this check passes."
              : "Not checked yet. Optional for an uploaded program."}
          </p>
          <button type="button" className={secondaryButton} disabled={running} onClick={() => void check()}>
            {running ? "Checking on the virtual machine…" : "Check on the virtual machine"}
          </button>
        </div>
      )}

      {sim && (
        <div className="space-y-2">
          {sim.passed && sim.cycle_time_s != null && (
            <p>
              Cycle time on the virtual machine: about <b>{duration(sim.cycle_time_s)}</b>.
            </p>
          )}
          {sim.problems.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-danger">
              {sim.problems.map((p, i) => (
                <li key={i}>
                  {p.line != null && <b>Line {p.line}: </b>}
                  {p.text}
                </li>
              ))}
            </ul>
          )}
          {sim.warnings.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-warn">
              {sim.warnings.map((w, i) => (
                <li key={i}>
                  {w.line > 0 && <b>Line {w.line}: </b>}
                  {w.text}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted">
            {sim.machine} · {sim.sim_version} · checked {new Date(sim.checked_at).toLocaleString()}
          </p>
          {sim.path.length > 0 && (
            <button type="button" className={secondaryButton} onClick={() => setWatching((w) => !w)}>
              {watching ? "Hide the virtual machine" : "Watch it on the virtual machine"}
            </button>
          )}
          {watching && <MachinePathView sim={sim} />}
        </div>
      )}

      {error && <p className="text-danger">{error}</p>}

      <p className="text-xs text-muted">
        LinuxCNC is not a Fanuc. A pass means LinuxCNC reads the program without an error, no move enters the
        finished part or leaves the machine's travel, and our drawing matches its path. It does not prove your
        control accepts the program or that the roughing is cut the same way — prove it out in single block with
        feed override low.
      </p>
    </div>
  );
}
