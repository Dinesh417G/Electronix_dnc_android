// "Send to machine" on a program: the Released revision only (plan §8 rule 1),
// to a machine on the shop's Hub. The Hub arms the machine and waits for the
// operator to press READ — the app cannot make a control load anything by
// itself — and the state comes back here.
//
// Before the send, the virtual machine check of that revision on that machine
// as it is now (send_check.rs). It warns and never blocks: the person sending
// decides, with the result in front of them.

import { useEffect, useState } from "react";
import { Machine, PROFILES_CHANGED, SendCheck, getSendCheck, listMachines, sendToMachine } from "../lib/api";
import { primaryButton, smallField } from "../ui";
import TransferList from "./TransferList";

export default function SendToMachine({
  shopId,
  programId,
  releasedRev,
  machineId: fixedMachine,
}: {
  shopId: number;
  programId: number;
  releasedRev: number | null;
  /** Send to this machine only (Machines → Send a program); no machine picker. */
  machineId?: number;
}) {
  const [machines, setMachines] = useState<Machine[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [machineId, setMachineId] = useState<number | null>(fixedMachine ?? null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(0);
  const [check, setCheck] = useState<SendCheck | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [profilesChanged, setProfilesChanged] = useState(0);

  useEffect(() => {
    let live = true;
    listMachines(shopId)
      .then((r) => {
        if (!live) return;
        setMachines(r.machines);
        setEnabled(r.remote_send_enabled);
        setMachineId((cur) => cur ?? r.machines[0]?.id ?? null);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [shopId, profilesChanged]);

  // A lathe edited or linked elsewhere changes what the check says; this panel
  // stays mounted behind its tab, so it listens rather than waits for a remount.
  useEffect(() => {
    const bump = () => setProfilesChanged((n) => n + 1);
    window.addEventListener(PROFILES_CHANGED, bump);
    return () => window.removeEventListener(PROFILES_CHANGED, bump);
  }, []);

  useEffect(() => {
    if (machineId === null || releasedRev === null) return;
    let live = true;
    setCheck(null);
    setCheckError(null);
    getSendCheck(shopId, machineId, programId)
      .then((c) => live && setCheck(c))
      .catch((e) => live && setCheckError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [shopId, machineId, programId, releasedRev, profilesChanged, sent]);

  if (releasedRev === null) {
    return <p className="text-sm text-muted">Release a revision to send it to a machine.</p>;
  }
  if (machines === null) return <p className="text-sm text-muted">Loading machines…</p>;
  if (machines.length === 0) {
    return <p className="text-sm text-muted">No machines yet — pair the shop's Hub in the Machines tab.</p>;
  }
  if (!enabled) {
    return <p className="text-sm text-warn">The owner has switched remote sending off for this shop.</p>;
  }

  const send = async () => {
    if (machineId === null) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await sendToMachine(shopId, machineId, programId);
      const ftp = machines.find((m) => m.id === machineId)?.kind === "ftp";
      setNote(
        !r.hub_online
          ? `The Hub is offline — revision ${r.transfer.rev} goes to ${r.transfer.machine_name} if it comes back within 15 minutes; otherwise nothing is sent and this says so.`
          : ftp
            ? `Sent to the Hub. At ${r.transfer.machine_name}, open the host's file list, go into CLOUD and read ${r.transfer.program_name}.`
            : `Sent to the Hub. At ${r.transfer.machine_name}, press READ when it says it is waiting.`,
      );
      setSent((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {fixedMachine === undefined && (
          <select
            aria-label="Machine"
            value={machineId ?? ""}
            onChange={(e) => setMachineId(Number(e.target.value))}
            className={`${smallField} w-auto`}
          >
            {machines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.hub_online ? "" : " (Hub offline)"}
              </option>
            ))}
          </select>
        )}
        <button type="button" disabled={busy} className={`${primaryButton} w-auto`} onClick={() => void send()}>
          {busy ? "Sending…" : check?.state === "failed" ? `Send revision ${releasedRev} anyway` : `Send revision ${releasedRev}`}
        </button>
      </div>
      <CheckNote check={check} error={checkError} />
      {note && <p className="text-sm">{note}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      <TransferList shopId={shopId} programId={programId} refreshKey={sent} />
    </div>
  );
}

const TONE: Record<SendCheck["state"], string> = {
  passed: "border-accent text-accent",
  failed: "border-danger text-danger",
  stale: "border-warn text-warn",
  not_checked: "border-warn text-warn",
  no_profile: "border-edge text-muted",
};

const TITLE: Record<SendCheck["state"], string> = {
  passed: "Virtual machine check: passed",
  failed: "Virtual machine check: FAILED",
  stale: "Virtual machine check: out of date",
  not_checked: "Virtual machine check: not run",
  no_profile: "Virtual machine check: no lathe linked",
};

function CheckNote({ check, error }: { check: SendCheck | null; error: string | null }) {
  if (error) return <p className="text-sm text-muted">The virtual machine check could not be read: {error}</p>;
  if (!check) return <p className="text-sm text-muted">Reading the virtual machine check…</p>;
  return (
    <div role="status" className={`rounded border-l-4 bg-field px-3 py-2 text-sm ${TONE[check.state]}`}>
      <p className="font-medium">{TITLE[check.state]}</p>
      <p className="text-primary">{check.message}.</p>
      {check.problems.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-primary">
          {check.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
