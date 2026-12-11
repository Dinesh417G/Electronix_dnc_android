// The shop's lathes for the virtual machine check (docs/SIMULATION.md): travel,
// reference point, rapids, top speed, turret. A generated program is approved only
// after it passes the check on one of these as they are now — so changing a machine
// means checking its programs again. A shop with none is checked on a typical lathe.
import { useEffect, useState } from "react";
import {
  deleteMachineProfile,
  LatheMachine,
  listMachineProfiles,
  MachineProfile,
  MachineProfiles as Profiles,
  PROFILES_CHANGED,
  saveMachineProfile,
} from "../lib/api";
import { field, label, primaryButton, secondaryButton, smallField } from "../ui";

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

interface Editing {
  id: number | null;
  name: string;
  isDefault: boolean;
  machine: LatheMachine;
}

/** A number box that lets a half-typed value ("-", "1.") stand until it is a number. */
function Num({
  value,
  onChange,
  step = "any",
  ariaLabel,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: string;
  ariaLabel: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // Only follow outside changes; typing is handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="number"
      inputMode="decimal"
      step={step}
      aria-label={ariaLabel}
      className={smallField}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(v);
      }}
    />
  );
}

function summary(m: LatheMachine): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  return `Ø${r(m.travel_x_dia[1])} max · Z ${r(m.travel_z[0])} to ${r(m.travel_z[1])} · ${r(
    m.max_rpm,
  )} rpm · ${m.tools.length} tools`;
}

export default function MachineProfiles({ shopId, canEdit }: { shopId: number; canEdit: boolean }) {
  const [data, setData] = useState<Profiles | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    listMachineProfiles(shopId)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [shopId]);

  const edit = (p: MachineProfile | null) => {
    setError(null);
    if (!data) return;
    setEditing(
      p
        ? { id: p.id, name: p.name, isDefault: p.is_default, machine: structuredClone(p.machine) }
        : { id: null, name: "", isDefault: data.profiles.length === 0, machine: structuredClone(data.typical) },
    );
  };

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      await saveMachineProfile(shopId, editing.id, editing.name, editing.machine, editing.isDefault);
      setData(await listMachineProfiles(shopId));
      setEditing(null);
      window.dispatchEvent(new Event(PROFILES_CHANGED));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (p: MachineProfile) => {
    setBusy(true);
    setError(null);
    try {
      setData(await deleteMachineProfile(shopId, p.id));
      if (editing?.id === p.id) setEditing(null);
      window.dispatchEvent(new Event(PROFILES_CHANGED));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const set = (change: (m: LatheMachine) => void) =>
    setEditing((e) => {
      if (!e) return e;
      const machine = structuredClone(e.machine);
      change(machine);
      return { ...e, machine };
    });

  if (!data) return <p className="text-sm text-muted">{error ?? "Loading the shop's lathes…"}</p>;
  const m = editing?.machine;

  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">
        The virtual machine check judges each program against one of these. A generated program is approved only
        after it passes on one of them as it is now — change a machine and its programs are checked again.
        {data.profiles.length === 0 && " None yet: programs are checked on a typical lathe, not yours."}
      </p>

      {data.profiles.length > 0 && (
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {data.profiles.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div>
                <span className="font-medium">{p.name}</span>
                {p.is_default && <span className="ml-2 text-xs font-semibold text-accent-dim">default</span>}
                <div className="text-xs text-muted">{summary(p.machine)}</div>
              </div>
              {canEdit && (
                <div className="flex gap-2">
                  <button type="button" className={secondaryButton} disabled={busy} onClick={() => edit(p)}>
                    Edit
                  </button>
                  <button type="button" className={secondaryButton} disabled={busy} onClick={() => void remove(p)}>
                    Remove
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && !editing && (
        <button type="button" className={secondaryButton} onClick={() => edit(null)}>
          Add a lathe
        </button>
      )}

      {editing && m && (
        <div className="space-y-3 rounded-lg border border-edge p-3">
          <div>
            <label className={label} htmlFor="machine-name">
              Name
            </label>
            <input
              id="machine-name"
              className={field}
              value={editing.name}
              placeholder="LMW Smarturn, bay 2"
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <span className={label}>Reference point X Ø</span>
              <Num ariaLabel="Reference point X diameter" value={m.reference_x_dia} onChange={(v) => set((x) => (x.reference_x_dia = v))} />
            </div>
            <div>
              <span className={label}>Reference point Z</span>
              <Num ariaLabel="Reference point Z" value={m.reference_z} onChange={(v) => set((x) => (x.reference_z = v))} />
            </div>
            <div>
              <span className={label}>X travel Ø from</span>
              <Num ariaLabel="X travel from" value={m.travel_x_dia[0]} onChange={(v) => set((x) => (x.travel_x_dia[0] = v))} />
            </div>
            <div>
              <span className={label}>X travel Ø to</span>
              <Num ariaLabel="X travel to" value={m.travel_x_dia[1]} onChange={(v) => set((x) => (x.travel_x_dia[1] = v))} />
            </div>
            <div>
              <span className={label}>Z travel from</span>
              <Num ariaLabel="Z travel from" value={m.travel_z[0]} onChange={(v) => set((x) => (x.travel_z[0] = v))} />
            </div>
            <div>
              <span className={label}>Z travel to</span>
              <Num ariaLabel="Z travel to" value={m.travel_z[1]} onChange={(v) => set((x) => (x.travel_z[1] = v))} />
            </div>
            <div>
              <span className={label}>Rapid X (m/min)</span>
              <Num ariaLabel="Rapid X" value={m.rapid_x_mm_min / 1000} onChange={(v) => set((x) => (x.rapid_x_mm_min = v * 1000))} />
            </div>
            <div>
              <span className={label}>Rapid Z (m/min)</span>
              <Num ariaLabel="Rapid Z" value={m.rapid_z_mm_min / 1000} onChange={(v) => set((x) => (x.rapid_z_mm_min = v * 1000))} />
            </div>
            <div>
              <span className={label}>Acceleration (m/s²)</span>
              <Num ariaLabel="Acceleration" value={m.accel_mm_s2 / 1000} onChange={(v) => set((x) => (x.accel_mm_s2 = v * 1000))} />
            </div>
            <div>
              <span className={label}>Top spindle speed (rpm)</span>
              <Num ariaLabel="Top spindle speed" step="1" value={m.max_rpm} onChange={(v) => set((x) => (x.max_rpm = v))} />
            </div>
            <div>
              <span className={label}>Tool change (s)</span>
              <Num ariaLabel="Tool change time" value={m.tool_change_s} onChange={(v) => set((x) => (x.tool_change_s = v))} />
            </div>
          </div>
          <p className="text-xs text-muted">
            Work coordinates, X as a diameter: X0 on the centre line, Z0 on the finished face. The reference point is
            where G28 goes.
          </p>

          <div>
            <span className={label}>Turret</span>
            <div className="space-y-1">
              {m.tools.map((t, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <span className="w-6 text-xs text-muted">T</span>
                  <div className="w-20">
                    <Num ariaLabel={`Station ${i + 1} number`} step="1" value={t.number} onChange={(v) => set((x) => (x.tools[i].number = v))} />
                  </div>
                  <span className="text-xs text-muted">nose R</span>
                  <div className="w-24">
                    <Num ariaLabel={`Station ${i + 1} nose radius`} value={t.nose_radius} onChange={(v) => set((x) => (x.tools[i].nose_radius = v))} />
                  </div>
                  <span className="text-xs text-muted">tip</span>
                  <select
                    aria-label={`Station ${i + 1} tip direction`}
                    className={smallField}
                    style={{ width: "auto" }}
                    value={t.tip}
                    onChange={(e) => set((x) => (x.tools[i].tip = Number(e.target.value)))}
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={`${secondaryButton} px-2 py-1 text-xs`}
                    onClick={() => set((x) => void x.tools.splice(i, 1))}
                    aria-label={`Remove station ${i + 1}`}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className={`${secondaryButton} mt-2 text-xs`}
              onClick={() =>
                set((x) =>
                  x.tools.push({ number: Math.max(0, ...x.tools.map((t) => t.number)) + 1, nose_radius: 0.4, tip: 3 }),
                )
              }
            >
              Add a station
            </button>
          </div>

          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={editing.isDefault}
              onChange={(e) => setEditing({ ...editing, isDefault: e.target.checked })}
            />
            Check programs on this machine unless another is chosen
          </label>

          <div className="flex gap-2">
            <button type="button" className={primaryButton} disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-danger">{error}</p>}
    </div>
  );
}
