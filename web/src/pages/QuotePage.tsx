// Costing / quotation screen (WEB-PLAN.md §6.5). The maths lives in crates/ex-quote;
// this screen collects the shop's own numbers, shows the build-up per quantity,
// and shares the result on WhatsApp or as a printout.
//
// No prices are pre-filled: a price shipped in software ends up in somebody's real
// quotation. Physical densities are built in; ₹/kg and ₹/hour are the shop's.

import { FormEvent, useEffect, useState } from "react";
import { MATERIALS, MaterialCode, OutsideProcess, Quote, QuoteInput, QuotePrefill, estimateQuote } from "../lib/tools";
import { card, label, num, primaryButton, rupees, secondaryButton, smallField } from "../ui";

type Shape = "round" | "block";

interface ProcessRow {
  name: string;
  cost: string;
  days: string;
}

// Form state is text so a half-typed number never fights the cursor.
const START = {
  partName: "",
  material: "en8" as MaterialCode,
  density: "",
  pricePerKg: "",
  scrap: "5",
  shape: "round" as Shape,
  diameter: "",
  partLength: "",
  facing: "1",
  partOff: "3",
  grip: "0",
  blockL: "",
  blockW: "",
  blockT: "",
  hourRate: "",
  cycleMin: "",
  setupHours: "1",
  tooling: "0",
  inspection: "0",
  packing: "0",
  overhead: "15",
  rejection: "2",
  margin: "20",
  gst: "18",
  quantities: "1, 10, 100",
  materialDays: "2",
  dispatchDays: "1",
  hoursPerDay: "8",
};

export default function QuotePage({ prefill }: { prefill: QuotePrefill | null }) {
  const [f, setF] = useState(START);
  const [processes, setProcesses] = useState<ProcessRow[]>([]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!prefill) return;
    setF((s) => ({
      ...s,
      partName: prefill.partName || s.partName,
      cycleMin: String(prefill.cycleTimeMin),
      shape: "round",
      diameter: String(prefill.barDiameter),
      partLength: String(prefill.partLength),
      facing: String(prefill.faceStock),
    }));
  }, [prefill]);

  const set = (key: keyof typeof START) => (e: { target: { value: string } }) =>
    setF((s) => ({ ...s, [key]: e.target.value }));

  const buildInput = (): QuoteInput => {
    const quantities = f.quantities
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((q) => Math.round(num(q)));
    if (quantities.length === 0 || quantities.some((q) => !Number.isFinite(q))) {
      throw new Error("enter the quantities as numbers, e.g. 1, 10, 100");
    }
    const required = (value: string, name: string) => {
      const n = num(value);
      if (!Number.isFinite(n)) throw new Error(`enter the ${name}`);
      return n;
    };
    const outside: OutsideProcess[] = processes
      .filter((p) => p.name.trim() || p.cost.trim())
      .map((p) => ({
        name: p.name.trim() || "Outside process",
        cost_per_part: required(p.cost || "0", `cost for ${p.name || "the outside process"}`),
        lead_days: required(p.days || "0", `days for ${p.name || "the outside process"}`),
      }));
    return {
      material: f.material,
      density_g_cm3: f.density.trim() ? required(f.density, "density") : null,
      material_price_per_kg: required(f.pricePerKg, "material price per kg"),
      scrap_percent: required(f.scrap, "scrap %"),
      stock:
        f.shape === "round"
          ? {
              shape: "round",
              diameter_mm: required(f.diameter, "bar diameter"),
              part_length_mm: required(f.partLength, "part length"),
              facing_allowance_mm: required(f.facing, "facing allowance"),
              part_off_width_mm: required(f.partOff, "part-off width"),
              grip_per_part_mm: required(f.grip, "grip per part"),
            }
          : {
              shape: "block",
              length_mm: required(f.blockL, "block length"),
              width_mm: required(f.blockW, "block width"),
              thickness_mm: required(f.blockT, "block thickness"),
            },
      machine_hour_rate: required(f.hourRate, "machine-hour rate"),
      cycle_time_min: required(f.cycleMin, "cycle time"),
      setup_hours: required(f.setupHours, "setup time"),
      tooling_per_part: required(f.tooling, "tooling cost"),
      outside_processes: outside,
      inspection_per_part: required(f.inspection, "inspection cost"),
      packing_freight_per_part: required(f.packing, "packing and freight"),
      overhead_percent: required(f.overhead, "overhead %"),
      rejection_percent: required(f.rejection, "rejection %"),
      margin_percent: required(f.margin, "margin %"),
      gst_percent: required(f.gst, "GST %"),
      quantities,
      material_lead_days: required(f.materialDays, "material lead days"),
      dispatch_days: required(f.dispatchDays, "dispatch days"),
      hours_per_day: required(f.hoursPerDay, "hours per day"),
    };
  };

  const calculate = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setQuote(await estimateQuote(buildInput()));
    } catch (err) {
      setQuote(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const materialLabel = MATERIALS.find((m) => m.code === f.material)?.label ?? f.material;
  const whatsappText = quote
    ? [
        `Quotation${f.partName ? ` – ${f.partName}` : ""} (${materialLabel})`,
        ...quote.lines.map(
          (l) =>
            `Qty ${l.quantity}: ${rupees(l.unit_price)}/pc + GST ${f.gst}% = ${rupees(l.unit_price_with_gst)}/pc, total ${rupees(l.total_with_gst)}, delivery about ${l.delivery_days} days`,
        ),
        "Prices in INR. Subject to drawing and material confirmation.",
      ].join("\n")
    : "";

  const n = (key: keyof typeof START, text: string, unit?: string) => (
    <div>
      <label className={label}>
        {text}
        {unit && <span className="normal-case"> ({unit})</span>}
      </label>
      <input inputMode="decimal" value={f[key]} onChange={set(key)} className={smallField} />
    </div>
  );

  return (
    <div className="space-y-4">
      <form onSubmit={calculate} className="space-y-4">
        <section className={card}>
          <h2 className="mb-3 text-lg font-semibold">Part and material</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-3">
              <label className={label}>Part name</label>
              <input value={f.partName} onChange={set("partName")} className={smallField} placeholder="e.g. Pump shaft" />
            </div>
            <div>
              <label className={label}>Material</label>
              <select value={f.material} onChange={set("material")} className={smallField}>
                {MATERIALS.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            {f.material === "other" && n("density", "Density", "g/cm³")}
            {n("pricePerKg", "Your price", "₹/kg")}
            {n("scrap", "Scrap", "%")}
            <div>
              <label className={label}>Stock</label>
              <select value={f.shape} onChange={set("shape")} className={smallField}>
                <option value="round">Round bar</option>
                <option value="block">Block / plate</option>
              </select>
            </div>
            {f.shape === "round" ? (
              <>
                {n("diameter", "Bar Ø", "mm")}
                {n("partLength", "Part length", "mm")}
                {n("facing", "Facing allowance", "mm")}
                {n("partOff", "Part-off width", "mm")}
                {n("grip", "Grip per part", "mm")}
              </>
            ) : (
              <>
                {n("blockL", "Length", "mm")}
                {n("blockW", "Width", "mm")}
                {n("blockT", "Thickness", "mm")}
              </>
            )}
          </div>
        </section>

        <section className={card}>
          <h2 className="mb-3 text-lg font-semibold">Machining</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {n("hourRate", "Machine-hour rate", "₹/h")}
            {n("cycleMin", "Cycle time", "min/part")}
            {n("setupHours", "Setup", "hours")}
            {n("tooling", "Tooling", "₹/part")}
            {n("inspection", "Inspection", "₹/part")}
            {n("packing", "Packing + freight", "₹/part")}
          </div>
        </section>

        <section className={card}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Outside processes</h2>
            <button
              type="button"
              className={secondaryButton}
              onClick={() => setProcesses((p) => [...p, { name: "", cost: "", days: "" }])}
            >
              + Add
            </button>
          </div>
          {processes.length === 0 && (
            <p className="text-sm text-muted">Heat treatment, plating, grinding… add each one with its cost and days.</p>
          )}
          {processes.map((p, i) => (
            <div key={i} className="mb-2 grid grid-cols-[1fr_6rem_5rem_2rem] items-end gap-2">
              <input
                placeholder="e.g. Hardening"
                value={p.name}
                onChange={(e) => setProcesses((rows) => rows.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))}
                className={smallField}
              />
              <input
                inputMode="decimal"
                placeholder="₹/part"
                value={p.cost}
                onChange={(e) => setProcesses((rows) => rows.map((r, j) => (j === i ? { ...r, cost: e.target.value } : r)))}
                className={smallField}
              />
              <input
                inputMode="decimal"
                placeholder="days"
                value={p.days}
                onChange={(e) => setProcesses((rows) => rows.map((r, j) => (j === i ? { ...r, days: e.target.value } : r)))}
                className={smallField}
              />
              <button
                type="button"
                aria-label="Remove"
                className="pb-2 text-danger"
                onClick={() => setProcesses((rows) => rows.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
        </section>

        <section className={card}>
          <h2 className="mb-3 text-lg font-semibold">Pricing and delivery</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {n("overhead", "Overhead", "%")}
            {n("rejection", "Rejection allowance", "%")}
            {n("margin", "Margin", "%")}
            {n("gst", "GST", "%")}
            <div className="col-span-2">
              <label className={label}>Quantities</label>
              <input value={f.quantities} onChange={set("quantities")} className={smallField} />
            </div>
            {n("materialDays", "Material arrives in", "days")}
            {n("dispatchDays", "Dispatch", "days")}
            {n("hoursPerDay", "Machine hours per day", "h")}
          </div>
        </section>

        {error && <p className="rounded-lg border border-danger bg-card px-4 py-3 text-danger">{error}</p>}
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Calculating…" : "Calculate price"}
        </button>
      </form>

      {quote && (
        <section className={`${card} print-area`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">
              Quotation{f.partName ? ` – ${f.partName}` : ""}
            </h2>
            <span className="text-sm text-muted">
              {materialLabel}, stock {quote.stock_weight_kg} kg/part
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-sm">
              <thead>
                <tr className="border-b border-edge text-left text-muted">
                  <th className="py-2 pr-3 font-medium">Per part</th>
                  {quote.lines.map((l) => (
                    <th key={l.quantity} className="py-2 pr-3 text-right font-medium">
                      Qty {l.quantity}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["Material", "material"],
                    ["Machining", "machining"],
                    ["Setup (shared)", "setup"],
                    ["Tooling", "tooling"],
                    ["Outside processes", "outside_processes"],
                    ["Inspection", "inspection"],
                    ["Packing + freight", "packing_freight"],
                    ["Overhead", "overhead"],
                    ["Rejection allowance", "rejection"],
                    ["Cost", "cost"],
                    ["Margin", "margin"],
                  ] as const
                ).map(([text, key]) => (
                  <tr key={key} className="border-b border-edge">
                    <td className="py-1.5 pr-3">{text}</td>
                    {quote.lines.map((l) => (
                      <td key={l.quantity} className="py-1.5 pr-3 text-right tabular-nums">
                        {rupees(l[key])}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="border-b border-edge font-semibold">
                  <td className="py-2 pr-3">Price / part</td>
                  {quote.lines.map((l) => (
                    <td key={l.quantity} className="py-2 pr-3 text-right tabular-nums">
                      {rupees(l.unit_price)}
                    </td>
                  ))}
                </tr>
                <tr className="border-b border-edge">
                  <td className="py-1.5 pr-3">With GST {f.gst}%</td>
                  {quote.lines.map((l) => (
                    <td key={l.quantity} className="py-1.5 pr-3 text-right tabular-nums">
                      {rupees(l.unit_price_with_gst)}
                    </td>
                  ))}
                </tr>
                <tr className="border-b border-edge font-semibold">
                  <td className="py-2 pr-3">Order total (incl. GST)</td>
                  {quote.lines.map((l) => (
                    <td key={l.quantity} className="py-2 pr-3 text-right tabular-nums">
                      {rupees(l.total_with_gst)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 pr-3">Delivery (estimate)</td>
                  {quote.lines.map((l) => (
                    <td key={l.quantity} className="py-1.5 pr-3 text-right">
                      ~{l.delivery_days} days
                      <div className="text-xs text-muted">{l.machine_hours} machine h</div>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="no-print mt-4 flex flex-wrap gap-2">
            <a
              className={secondaryButton}
              href={`https://wa.me/?text=${encodeURIComponent(whatsappText)}`}
              target="_blank"
              rel="noreferrer"
            >
              Share on WhatsApp
            </a>
            <button type="button" className={secondaryButton} onClick={() => window.print()}>
              Print / save PDF
            </button>
            <button
              type="button"
              className={secondaryButton}
              onClick={() => void navigator.clipboard?.writeText(whatsappText)}
            >
              Copy text
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
