// Setup sheet for one program (WEB-PLAN.md §6.1): what the operator needs at the
// machine. Read on a phone, printed on A4, edited by programmers and the owner.
//
// A new sheet starts from the program itself — its tools (with their comments)
// and work offsets — and every time the sheet is opened the server compares its
// tool list with the program's released revision and names any tool missing on
// either side (crates/ex-api/src/setup.rs).

import { FormEvent, useEffect, useState } from "react";
import { SetupSheet, SheetView, ToolRow, getSetupSheet, saveSetupSheet } from "../lib/api";
import { field, label, primaryButton, secondaryButton, smallField } from "../ui";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (unix: number) =>
  new Date(unix * 1000).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

const EMPTY_TOOL: ToolRow = { code: "", description: "", insert: "", notes: "" };

/** A blank sheet seeded from what the program says. */
function fromProgram(view: SheetView): SetupSheet {
  return {
    machine: "",
    material: "",
    stock: "",
    workholding: "",
    work_offset: view.facts.work_offsets.join(", "),
    zero_point: "",
    tools: view.facts.tools.map((t) => ({ ...EMPTY_TOOL, code: t.code, description: t.comment ?? "" })),
    notes: "",
    inspection: "",
    cycle_time_min: null,
  };
}

export default function SetupSheetPanel({
  shopId,
  programId,
  title,
  version,
  onClose,
}: {
  shopId: number;
  programId: number;
  /** "O0032.NC · FLANGE" */
  title: string;
  /** Changes whenever the program gets a revision or a new release: the tool
   *  check must be redone then, or the sheet would vouch for a stale program. */
  version: string;
  onClose: () => void;
}) {
  const [view, setView] = useState<SheetView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<SetupSheet | null>(null);

  useEffect(() => {
    let live = true;
    getSetupSheet(shopId, programId)
      .then((v) => live && setView(v))
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [shopId, programId, version]);

  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (!view) return <p className="text-sm text-muted">Loading the setup sheet…</p>;

  if (editing) {
    return (
      <SheetForm
        view={view}
        initial={editing}
        onCancel={() => setEditing(null)}
        onSave={async (sheet) => {
          const v = await saveSetupSheet(shopId, programId, sheet, view.facts_rev);
          setView(v);
          setEditing(null);
        }}
      />
    );
  }

  const stored = view.stored;
  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap gap-2">
        {stored && (
          <button type="button" className={secondaryButton} onClick={() => window.print()}>
            Print
          </button>
        )}
        {view.can_edit && (
          <button
            type="button"
            className={stored ? secondaryButton : `${primaryButton} w-auto`}
            onClick={() => setEditing(stored ? structuredClone(stored.sheet) : fromProgram(view))}
          >
            {stored ? "Edit" : "Write the setup sheet"}
          </button>
        )}
        <button type="button" className={secondaryButton} onClick={onClose}>
          Close
        </button>
      </div>

      {!stored && (
        <p className="text-sm text-muted">
          No setup sheet yet.{" "}
          {view.can_edit
            ? `It will start from the ${view.facts.tools.length} tool${view.facts.tools.length === 1 ? "" : "s"} revision ${view.facts_rev} calls.`
            : "Ask a programmer or the owner to write one."}
        </p>
      )}

      {stored && <Check view={view} />}

      {stored && (
        <article className="print-area space-y-4 rounded-lg border border-edge bg-card p-4 text-sm">
          <header className="border-b border-edge pb-2">
            <h3 className="text-lg font-semibold">Setup sheet — {title}</h3>
            <p className="text-xs text-muted">
              Written for revision {stored.for_rev} · updated {when(stored.updated_at)}
              {stored.updated_by ? ` by ${stored.updated_by}` : ""}
            </p>
          </header>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            <Item k="Machine" v={stored.sheet.machine} />
            <Item k="Material" v={stored.sheet.material} />
            <Item k="Stock" v={stored.sheet.stock} />
            <Item k="Work offset" v={stored.sheet.work_offset} />
            <Item k="Zero point" v={stored.sheet.zero_point} />
            <Item k="Cycle time" v={stored.sheet.cycle_time_min ? `${stored.sheet.cycle_time_min} min` : ""} />
          </dl>
          <Block k="Workholding" v={stored.sheet.workholding} />
          <div>
            <p className={label}>Tools</p>
            {stored.sheet.tools.length === 0 ? (
              <p className="text-muted">—</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-edge text-xs uppercase text-muted">
                      <th className="py-1 pr-3">Tool</th>
                      <th className="py-1 pr-3">What</th>
                      <th className="py-1 pr-3">Insert / holder</th>
                      <th className="py-1">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stored.sheet.tools.map((t, i) => (
                      <tr key={i} className="border-b border-edge align-top">
                        <td className="py-1 pr-3 font-mono font-semibold">{t.code}</td>
                        <td className="py-1 pr-3">{t.description}</td>
                        <td className="py-1 pr-3">{t.insert}</td>
                        <td className="py-1">{t.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <Block k="Notes" v={stored.sheet.notes} />
          <Block k="First-off inspection" v={stored.sheet.inspection} />
          <p className="text-xs text-muted">
            Prove out new or changed programs in single block with the overrides low.
          </p>
        </article>
      )}
    </div>
  );
}

/** Sheet vs program: what is missing on either side. */
function Check({ view }: { view: SheetView }) {
  const c = view.check;
  const stored = view.stored;
  if (!c || !stored) return null;
  const older = stored.for_rev !== view.facts_rev;
  const ok = c.missing_from_sheet.length === 0 && c.not_in_program.length === 0;
  if (ok && !older) return null;
  return (
    <div className={`rounded-lg border p-3 text-sm ${ok ? "border-edge" : "border-danger"}`} role="status">
      {older && (
        <p>
          This sheet was written for revision {stored.for_rev}; the program{" "}
          {view.facts_rev > stored.for_rev ? "now goes to the machine as" : "is checked against"} revision{" "}
          {view.facts_rev}.
        </p>
      )}
      {c.missing_from_sheet.length > 0 && (
        <p className="font-medium text-danger">
          The program calls {c.missing_from_sheet.join(", ")} — not on this sheet.
        </p>
      )}
      {c.not_in_program.length > 0 && (
        <p className="font-medium text-danger">
          {c.not_in_program.join(", ")} {c.not_in_program.length === 1 ? "is" : "are"} on this sheet but the program never
          calls {c.not_in_program.length === 1 ? "it" : "them"}.
        </p>
      )}
      {ok && <p className="text-muted">The tools still match.</p>}
    </div>
  );
}

function Item({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className={label}>{k}</dt>
      <dd>{v || <span className="text-muted">—</span>}</dd>
    </div>
  );
}

function Block({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <p className={label}>{k}</p>
      <p className="whitespace-pre-line">{v || <span className="text-muted">—</span>}</p>
    </div>
  );
}

function SheetForm({
  view,
  initial,
  onSave,
  onCancel,
}: {
  view: SheetView;
  initial: SetupSheet;
  onSave: (s: SetupSheet) => Promise<void>;
  onCancel: () => void;
}) {
  const [s, setS] = useState<SetupSheet>(initial);
  const [cycle, setCycle] = useState(initial.cycle_time_min ? String(initial.cycle_time_min) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (k: keyof SetupSheet) => (e: { target: { value: string } }) => setS({ ...s, [k]: e.target.value });
  const setTool = (i: number, k: keyof ToolRow, v: string) =>
    setS({ ...s, tools: s.tools.map((t, j) => (j === i ? { ...t, [k]: v } : t)) });
  const missing = view.facts.tools.filter((t) => !s.tools.some((r) => r.code.trim().toUpperCase() === t.code));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = cycle.trim() === "" ? null : Number(cycle.replace(",", "."));
    if (c !== null && !(c > 0)) {
      setError("cycle time must be a number of minutes, more than 0");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...s, cycle_time_min: c });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const text = (k: keyof SetupSheet, name: string, placeholder: string) => (
    <div>
      <label className={label} htmlFor={`sheet-${k}`}>
        {name}
      </label>
      <input id={`sheet-${k}`} value={s[k] as string} onChange={set(k)} placeholder={placeholder} className={field} />
    </div>
  );
  const area = (k: keyof SetupSheet, name: string, placeholder: string) => (
    <div>
      <label className={label} htmlFor={`sheet-${k}`}>
        {name}
      </label>
      <textarea id={`sheet-${k}`} rows={3} value={s[k] as string} onChange={set(k)} placeholder={placeholder} className={field} />
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-xs text-muted">
        Checked against revision {view.facts_rev}. Tools and work offsets were filled in from the program; check them.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {text("machine", "Machine", "e.g. LATHE-2")}
        {text("material", "Material", "e.g. EN8")}
        {text("stock", "Stock", "e.g. Ø50 bar, 60 long")}
        {text("work_offset", "Work offset", "e.g. G54")}
        {text("zero_point", "Zero point", "e.g. Z0 finished front face")}
        <div>
          <label className={label} htmlFor="sheet-cycle">
            Cycle time (min)
          </label>
          <input id="sheet-cycle" inputMode="decimal" value={cycle} onChange={(e) => setCycle(e.target.value)} className={field} />
        </div>
      </div>
      {area("workholding", "Workholding", "Chuck, jaws, fixture, stick-out")}

      <div className="space-y-2">
        <p className={label}>Tools</p>
        {s.tools.map((t, i) => (
          <div key={i} className="grid grid-cols-[5rem_1fr_auto] gap-2 rounded-lg border border-edge p-2">
            <input aria-label={`Tool ${i + 1} number`} value={t.code} onChange={(e) => setTool(i, "code", e.target.value)} placeholder="T0101" className={`${smallField} font-mono`} />
            <input aria-label={`Tool ${i + 1} description`} value={t.description} onChange={(e) => setTool(i, "description", e.target.value)} placeholder="What it does" className={smallField} />
            <button
              type="button"
              aria-label={`Remove tool ${i + 1}`}
              className="px-2 text-danger"
              onClick={() => setS({ ...s, tools: s.tools.filter((_, j) => j !== i) })}
            >
              ✕
            </button>
            <input aria-label={`Tool ${i + 1} insert and holder`} value={t.insert} onChange={(e) => setTool(i, "insert", e.target.value)} placeholder="Insert / holder" className={`${smallField} col-span-2`} />
            <span />
            <input aria-label={`Tool ${i + 1} notes`} value={t.notes} onChange={(e) => setTool(i, "notes", e.target.value)} placeholder="Offset, nose radius, stick-out…" className={`${smallField} col-span-2`} />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryButton} onClick={() => setS({ ...s, tools: [...s.tools, { ...EMPTY_TOOL }] })}>
            + Add tool
          </button>
          {missing.length > 0 && (
            <button
              type="button"
              className={secondaryButton}
              onClick={() =>
                setS({
                  ...s,
                  tools: [...s.tools, ...missing.map((t) => ({ ...EMPTY_TOOL, code: t.code, description: t.comment ?? "" }))],
                })
              }
            >
              Add {missing.map((t) => t.code).join(", ")} from the program
            </button>
          )}
        </div>
      </div>

      {area("notes", "Notes for the operator", "Deburr, coolant, special care…")}
      {area("inspection", "First-off inspection", "What to measure, with what")}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={`${primaryButton} w-auto`}>
          {busy ? "Saving…" : "Save setup sheet"}
        </button>
        <button type="button" className={secondaryButton} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
