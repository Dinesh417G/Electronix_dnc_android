// Drawing → lathe program (WEB-PLAN.md §6.6).
//
//   1. Upload a drawing (PDF or image). The AI (Groq, server-side) reads it into
//      numbers: part name, material, the outside profile, features, tolerances.
//   2. A PERSON checks and edits every number. Nothing is generated until they tick
//      "I have checked every value against the drawing".
//   3. crates/ex-cam — ordinary tested code, not the AI — writes the Fanuc program.
//
// The AI never writes G-code. The program is a draft to prove out on the machine.
// "Save to library" stores it as a *generated* draft revision: approving it needs
// a simulation check (plan §8 rule 3, enforced by the server).

import { ChangeEvent, FormEvent, useEffect, useState } from "react";
import { ApiError, Role, Saved, addRevision, createProgram } from "../lib/api";
import { loadPublicConfig } from "../lib/auth";
import { drawingToImage } from "../lib/image";
import {
  ControlFamily,
  DrawingReading,
  ProfilePoint,
  QuotePrefill,
  TurningJob,
  TurningProgram,
  generateTurning,
  readDrawing,
} from "../lib/tools";
import { card, label, num, primaryButton, secondaryButton, smallField } from "../ui";
import BackplotView from "../components/BackplotView";
import { findByName } from "../lib/programFiles";

interface Row {
  x: string;
  z: string;
}

/** Starting cutting values for steel; the screen says to set them for the job. */
const CUTTING_START = {
  programNumber: "1001",
  control: "fanuc0i_two_block" as ControlFamily,
  roughTool: "T0101",
  finishTool: "T0303",
  depthOfCut: "1.5",
  retract: "0.5",
  allowX: "0.4",
  allowZ: "0.1",
  roughFeed: "0.25",
  finishFeed: "0.1",
  roughCss: "180",
  finishCss: "220",
  maxRpm: "2000",
  machineMaxRpm: "",
  machineZTravel: "",
  machineMaxDia: "",
};

/** Feature kinds this version of the generator does not cut. */
const NOT_CUT = new Set(["thread", "groove", "hole", "knurl", "radius", "other"]);

type SaveState =
  | { state: "idle" }
  | { state: "busy" }
  | { state: "saved"; programId: number; name: string; rev: number }
  | { state: "error"; error: string };

export default function DrawingPage({
  shopId,
  role,
  onUseInQuote,
  onOpenInLibrary,
}: {
  shopId: number;
  role: Role;
  onUseInQuote: (p: QuotePrefill) => void;
  onOpenInLibrary: (programId: number) => void;
}) {
  const [aiReady, setAiReady] = useState<boolean | null>(null);
  const [aiProvider, setAiProvider] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState<DrawingReading | null>(null);
  const [readBusy, setReadBusy] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);

  const [partName, setPartName] = useState("");
  const [material, setMaterial] = useState("");
  const [barDia, setBarDia] = useState("");
  const [faceStock, setFaceStock] = useState("1");
  const [rows, setRows] = useState<Row[]>([
    { x: "", z: "0" },
    { x: "", z: "" },
  ]);
  const [notCut, setNotCut] = useState("");
  const [cut, setCut] = useState(CUTTING_START);
  const [checked, setChecked] = useState(false);
  const [program, setProgram] = useState<TurningProgram | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ state: "idle" });

  useEffect(() => {
    loadPublicConfig()
      .then((c) => {
        setAiReady(c.ai_drawing_reading);
        setAiProvider(c.ai_drawing_provider ?? null);
      })
      .catch(() => setAiReady(false));
  }, []);

  // A new program has not been saved yet.
  useEffect(() => setSave({ state: "idle" }), [program, shopId]);

  // Any change to the numbers means they must be checked again.
  useEffect(() => {
    setChecked(false);
    setProgram(null);
  }, [rows, barDia, faceStock]);

  const pickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setFileError(null);
    setReading(null);
    setReadError(null);
    try {
      setImage(await drawingToImage(file));
    } catch (err) {
      setImage(null);
      setFileError(err instanceof Error ? err.message : String(err));
    }
  };

  const readWithAi = async () => {
    if (!image) return;
    setReadBusy(true);
    setReadError(null);
    try {
      const r = await readDrawing(image);
      setReading(r);
      if (r.part_name) setPartName(r.part_name);
      if (r.material) setMaterial(r.material);
      if (r.profile.length > 0) {
        setRows(r.profile.map((p) => ({ x: String(p.diameter_mm), z: String(p.z_mm) })));
        const widest = Math.max(...r.profile.map((p) => p.diameter_mm));
        // A bar a little over the widest diameter is a starting guess to check.
        if (!barDia) setBarDia(String(Math.ceil(widest + 3)));
      }
      setNotCut(
        r.features
          .filter((f) => NOT_CUT.has(f.kind))
          .map((f) => f.description)
          .join("\n"),
      );
    } catch (err) {
      setReadError(err instanceof Error ? err.message : String(err));
    } finally {
      setReadBusy(false);
    }
  };

  const setRow = (i: number, key: keyof Row, value: string) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [key]: value } : r)));

  const setC = (key: keyof typeof CUTTING_START) => (e: { target: { value: string } }) =>
    setCut((c) => ({ ...c, [key]: e.target.value }));

  const buildJob = (): TurningJob => {
    const need = (v: string, name: string) => {
      const n = num(v);
      if (!Number.isFinite(n)) throw new Error(`enter the ${name}`);
      return n;
    };
    const optional = (v: string) => (v.trim() ? num(v) : null);
    const profile: ProfilePoint[] = rows
      .filter((r) => r.x.trim() || r.z.trim())
      .map((r, i) => ({ x: need(r.x, `diameter in row ${i + 1}`), z: need(r.z, `Z in row ${i + 1}`) }));
    return {
      program_number: Math.round(need(cut.programNumber, "program number")),
      part_name: partName,
      material,
      control: cut.control,
      stock_diameter: need(barDia, "bar diameter"),
      face_stock: need(faceStock, "facing stock"),
      profile,
      rough_tool: cut.roughTool.trim().toUpperCase(),
      finish_tool: cut.finishTool.trim().toUpperCase(),
      depth_of_cut: need(cut.depthOfCut, "depth of cut"),
      retract: need(cut.retract, "retract"),
      finish_allowance_x: need(cut.allowX, "finish allowance X"),
      finish_allowance_z: need(cut.allowZ, "finish allowance Z"),
      rough_feed: need(cut.roughFeed, "roughing feed"),
      finish_feed: need(cut.finishFeed, "finishing feed"),
      rough_css: need(cut.roughCss, "roughing speed"),
      finish_css: need(cut.finishCss, "finishing speed"),
      max_rpm: need(cut.maxRpm, "spindle clamp"),
      nose_radius_comp: true,
      coolant: true,
      machine_max_rpm: optional(cut.machineMaxRpm),
      machine_max_z_travel: optional(cut.machineZTravel),
      machine_max_diameter: optional(cut.machineMaxDia),
      not_generated: notCut
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    };
  };

  const generate = async (e: FormEvent) => {
    e.preventDefault();
    setGenBusy(true);
    setGenError(null);
    try {
      setProgram(await generateTurning(buildJob()));
    } catch (err) {
      setProgram(null);
      setGenError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenBusy(false);
    }
  };

  const download = () => {
    if (!program) return;
    const name = `O${cut.programNumber.padStart(4, "0")}.nc`;
    const url = URL.createObjectURL(new Blob([program.program.replace(/\n/g, "\r\n")], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Store the program as a generated draft: a new program named after its
   *  O-number, or the next revision if that name is already in the library. */
  const saveToLibrary = async () => {
    if (!program) return;
    const number = program.program.match(/^O(\d+)/m)?.[1] ?? cut.programNumber.padStart(4, "0");
    const name = `O${number}.nc`;
    // One line, ≤ 500 characters (the server's rule for notes).
    const note = `generated from drawing${partName.trim() ? `: ${partName.trim()}` : ""}`
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .slice(0, 500);
    setSave({ state: "busy" });
    try {
      let saved: Saved;
      try {
        saved = await createProgram(shopId, name, program.program, note, "generated");
      } catch (err) {
        const existing = err instanceof ApiError && err.status === 409 ? await findByName(shopId, name) : undefined;
        if (!existing) throw err;
        saved = await addRevision(shopId, existing.id, program.program, note, "generated");
      }
      setSave({ state: "saved", programId: saved.program.id, name: saved.program.name, rev: saved.rev });
    } catch (err) {
      setSave({ state: "error", error: err instanceof Error ? err.message : String(err) });
    }
  };

  const c = (key: keyof typeof CUTTING_START, text: string, unit?: string) => (
    <div>
      <label className={label}>
        {text}
        {unit && <span className="normal-case"> ({unit})</span>}
      </label>
      <input value={cut[key]} onChange={setC(key)} className={smallField} />
    </div>
  );

  return (
    <div className="space-y-4">
      {/* 1. Drawing ----------------------------------------------------------------- */}
      <section className={card}>
        <h2 className="mb-1 text-lg font-semibold">1. Drawing</h2>
        <p className="mb-3 text-sm text-muted">
          PDF or photo of a 2D drawing. Lathe (turned) parts for now — milling and 3D models come later.
        </p>
        <input type="file" accept="image/*,.pdf,application/pdf" onChange={(e) => void pickFile(e)} className="text-sm" />
        {fileError && <p className="mt-2 text-sm text-danger">{fileError}</p>}
        {image && (
          <>
            <img src={image} alt="Uploaded drawing" className="mt-3 max-h-96 w-full rounded-lg border border-edge object-contain" />
            <p className="mt-2 text-xs text-muted">
              Reading with AI sends this image to {aiProvider ?? "an outside AI service"}. Numbers it reads must be checked below.
            </p>
            <button
              type="button"
              onClick={() => void readWithAi()}
              disabled={readBusy || aiReady === false}
              className={`${primaryButton} mt-2`}
            >
              {readBusy ? "Reading the drawing…" : "Read with AI"}
            </button>
            {aiReady === false && (
              <p className="mt-2 text-sm text-warn">
                AI reading is not set up on this server yet. Enter the profile by hand below.
              </p>
            )}
          </>
        )}
        {readError && <p className="mt-2 text-sm text-danger">{readError}</p>}
        {reading && <ReadingSummary reading={reading} />}
      </section>

      {/* 2. Profile ------------------------------------------------------------------ */}
      <form onSubmit={generate} className="space-y-4">
        <section className={card}>
          <h2 className="mb-1 text-lg font-semibold">2. Check the part</h2>
          <p className="mb-3 text-sm text-muted">
            Outside profile from the front face (Z 0) toward the chuck (Z negative), as diameters. Diameters may
            only grow toward the chuck in this version.
          </p>
          <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="col-span-2">
              <label className={label}>Part name</label>
              <input value={partName} onChange={(e) => setPartName(e.target.value)} className={smallField} />
            </div>
            <div className="col-span-2">
              <label className={label}>Material</label>
              <input value={material} onChange={(e) => setMaterial(e.target.value)} className={smallField} />
            </div>
            <div>
              <label className={label}>Bar Ø (mm)</label>
              <input inputMode="decimal" value={barDia} onChange={(e) => setBarDia(e.target.value)} className={smallField} />
            </div>
            <div>
              <label className={label}>Facing stock (mm)</label>
              <input inputMode="decimal" value={faceStock} onChange={(e) => setFaceStock(e.target.value)} className={smallField} />
            </div>
          </div>

          <div className="grid grid-cols-[2rem_1fr_1fr_2rem] gap-2 text-xs font-medium uppercase text-muted">
            <span>#</span>
            <span>Diameter (mm)</span>
            <span>Z (mm)</span>
            <span />
          </div>
          {rows.map((r, i) => (
            <div key={i} className="mt-1 grid grid-cols-[2rem_1fr_1fr_2rem] items-center gap-2">
              <span className="text-sm text-muted">{i + 1}</span>
              <input inputMode="decimal" value={r.x} onChange={(e) => setRow(i, "x", e.target.value)} className={smallField} />
              <input inputMode="decimal" value={r.z} onChange={(e) => setRow(i, "z", e.target.value)} className={smallField} />
              <button
                type="button"
                aria-label={`Remove row ${i + 1}`}
                className="text-danger"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            className={`${secondaryButton} mt-2`}
            onClick={() => setRows((rs) => [...rs, { x: "", z: "" }])}
          >
            + Add point
          </button>

          <div className="mt-4">
            <label className={label}>Not generated — add by hand (one per line)</label>
            <textarea
              rows={3}
              value={notCut}
              onChange={(e) => setNotCut(e.target.value)}
              className={smallField}
              placeholder="e.g. Thread M20x1.5, 18 long"
            />
          </div>

          <ProfilePreview rows={rows} barDia={num(barDia)} faceStock={num(faceStock)} />
        </section>

        {/* 3. Machine and cutting ------------------------------------------------------ */}
        <section className={card}>
          <h2 className="mb-1 text-lg font-semibold">3. Machine and cutting</h2>
          <p className="mb-3 text-sm text-muted">Starting values for steel — set them for your material, tools and machine.</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {c("programNumber", "Program O-number")}
            <div>
              <label className={label}>Control</label>
              <select value={cut.control} onChange={setC("control")} className={smallField}>
                <option value="fanuc0i_two_block">Fanuc 0i / 16 / 18 / 21</option>
                <option value="fanuc_single_block">Fanuc 0-T (older)</option>
              </select>
            </div>
            {c("roughTool", "Rough tool")}
            {c("finishTool", "Finish tool")}
            {c("depthOfCut", "Depth of cut", "mm")}
            {c("retract", "Retract", "mm")}
            {c("allowX", "Finish allowance Ø", "mm")}
            {c("allowZ", "Finish allowance Z", "mm")}
            {c("roughFeed", "Rough feed", "mm/rev")}
            {c("finishFeed", "Finish feed", "mm/rev")}
            {c("roughCss", "Rough speed", "m/min")}
            {c("finishCss", "Finish speed", "m/min")}
            {c("maxRpm", "Spindle clamp G50", "rpm")}
            {c("machineMaxRpm", "Machine max", "rpm")}
            {c("machineZTravel", "Machine Z travel", "mm")}
            {c("machineMaxDia", "Machine max bar Ø", "mm")}
          </div>
        </section>

        <label className="flex items-start gap-3 rounded-xl border border-edge bg-card p-4 text-sm">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-1 h-5 w-5 mouse:h-4 mouse:w-4" />
          <span>I have checked every number above against the drawing.</span>
        </label>
        {genError && <p className="rounded-lg border border-danger bg-card px-4 py-3 text-danger">{genError}</p>}
        <button type="submit" disabled={!checked || genBusy} className={primaryButton}>
          {genBusy ? "Generating…" : "Generate Fanuc program"}
        </button>
      </form>

      {/* 4. Program ---------------------------------------------------------------------- */}
      {program && (
        <section className={card}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">4. Program (draft)</h2>
            <span className="text-sm text-muted">Estimated cycle time ~{program.cycle_time_min} min (±30 %)</span>
          </div>
          <ul className="mb-3 space-y-1 text-sm text-warn">
            {program.warnings.map((w) => (
              <li key={w}>⚠ {w}</li>
            ))}
          </ul>
          <pre className="max-h-96 overflow-auto rounded-lg border border-edge bg-field p-3 font-mono text-xs leading-5">
            {program.program}
          </pre>
          <div className="mt-3 flex flex-wrap gap-2">
            {(role === "owner" || role === "programmer") && (
              <button
                type="button"
                className={secondaryButton}
                disabled={save.state === "busy" || save.state === "saved"}
                onClick={() => void saveToLibrary()}
              >
                {save.state === "busy" ? "Saving…" : save.state === "saved" ? "Saved ✓" : "Save to library (draft)"}
              </button>
            )}
            <button type="button" className={secondaryButton} onClick={download}>
              Download .nc
            </button>
            <button type="button" className={secondaryButton} onClick={() => void navigator.clipboard?.writeText(program.program)}>
              Copy
            </button>
            <button
              type="button"
              className={secondaryButton}
              onClick={() =>
                onUseInQuote({
                  partName,
                  cycleTimeMin: program.cycle_time_min,
                  barDiameter: program.stock_diameter,
                  partLength: program.part_length,
                  faceStock: num(faceStock) || 0,
                })
              }
            >
              Use in quote →
            </button>
          </div>
          {save.state === "saved" && (
            <p className="mt-3 text-sm">
              Saved as <span className="font-mono">{save.name}</span> revision {save.rev}, a draft. Check it in a simulation,
              then approve and release it in the library.{" "}
              <button type="button" className="underline" onClick={() => onOpenInLibrary(save.programId)}>
                Open in library
              </button>
            </p>
          )}
          {save.state === "error" && <p className="mt-3 text-sm text-danger">{save.error}</p>}
        </section>
      )}

      {/* 5. Backplot --------------------------------------------------------------------- */}
      {program && (
        <section className={`${card} no-print`}>
          <h2 className="mb-1 text-lg font-semibold">5. Backplot</h2>
          <p className="mb-3 text-sm text-muted">
            The path this program makes, over the bar. Step through it before approving it.
          </p>
          <BackplotView
            program={program.program}
            machine="lathe"
            stock={{ diameter: program.stock_diameter, length: program.part_length, face: num(faceStock) || 0 }}
          />
        </section>
      )}
    </div>
  );
}

function ReadingSummary({ reading }: { reading: DrawingReading }) {
  const tone = reading.confidence === "high" ? "text-accent-dim" : reading.confidence === "medium" ? "text-warn" : "text-danger";
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-edge bg-field p-3 text-sm">
      <p>
        AI read it as a <b>{reading.part_type}</b> part —{" "}
        <span className={tone}>confidence {reading.confidence}</span>. {reading.profile.length} profile point(s) copied
        below: <b>check each one.</b>
      </p>
      {reading.part_type === "milled" && (
        <p className="text-warn">Milled parts are not generated yet; the costing screen still works for them.</p>
      )}
      {reading.tolerances.length > 0 && (
        <p>
          <span className="text-muted">Tolerances: </span>
          {reading.tolerances.map((t) => `${t.dimension} ${t.tolerance}`).join(" · ")}
        </p>
      )}
      {reading.notes.length > 0 && (
        <p>
          <span className="text-muted">Notes: </span>
          {reading.notes.join(" · ")}
        </p>
      )}
      {reading.warnings.map((w) => (
        <p key={w} className="text-warn">
          ⚠ {w}
        </p>
      ))}
    </div>
  );
}

/** Side view of bar and profile (both halves), to catch a mistyped number by eye.
 *  A shape preview, not a toolpath simulation. */
function ProfilePreview({ rows, barDia, faceStock }: { rows: Row[]; barDia: number; faceStock: number }) {
  const pts = rows
    .map((r) => ({ x: num(r.x), z: num(r.z) }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.z));
  if (pts.length < 2 || !Number.isFinite(barDia) || barDia <= 0) return null;
  const face = Number.isFinite(faceStock) ? faceStock : 0;
  const length = Math.max(...pts.map((p) => -p.z), 1);
  const zMin = -length - 5;
  const zMax = face + 5;
  const rMax = Math.max(barDia, ...pts.map((p) => p.x)) / 2 + 3;
  const W = 600;
  const H = Math.max(120, Math.min(360, (W * (2 * rMax)) / (zMax - zMin)));
  const sx = (z: number) => ((z - zMin) / (zMax - zMin)) * W;
  const sy = (r: number) => H / 2 - (r / rMax) * (H / 2 - 4);
  const upper = pts.map((p) => `${sx(p.z)},${sy(p.x / 2)}`).join(" ");
  const lower = pts.map((p) => `${sx(p.z)},${sy(-p.x / 2)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <div className="mt-4 overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[20rem] rounded-lg border border-edge bg-field">
        <rect
          x={sx(last.z)}
          y={sy(barDia / 2)}
          width={sx(face) - sx(last.z)}
          height={sy(-barDia / 2) - sy(barDia / 2)}
          fill="var(--diff-change)"
          stroke="var(--border)"
        />
        <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="var(--text-muted)" strokeDasharray="6 4" strokeWidth={0.8} />
        <polyline points={upper} fill="none" stroke="var(--accent-dim)" strokeWidth={2} />
        <polyline points={lower} fill="none" stroke="var(--accent-dim)" strokeWidth={2} />
        <line x1={sx(0)} y1={4} x2={sx(0)} y2={H - 4} stroke="var(--danger)" strokeWidth={0.8} />
        <text x={sx(0) + 4} y={14} fontSize={11} fill="var(--danger)">
          Z0
        </text>
      </svg>
      <p className="mt-1 text-xs text-muted">Shape check only (blue = bar, green = part) — not a toolpath simulation.</p>
    </div>
  );
}
