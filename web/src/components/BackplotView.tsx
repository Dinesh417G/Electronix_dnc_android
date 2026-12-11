// Backplot: where a program sends the tool, drawn from the server's reading of
// it (crates/ex-gcode). Step through it move by move with the line that makes
// each move — this is the "check it in a simulation" before approval (plan §8
// rule 3). Lathe: Z across, X as a radius up, centre line dashed. Mill: X/Y from
// above.
//
// The drawing shows only what is certain; anything the server could not follow
// (macros, subprograms, threading cycles…) is in the warnings, each with a line
// to jump to.

import { PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { Backplot, DecimalMode, MachineKind, PlotMove, getBackplot } from "../lib/api";
import { secondaryButton, smallField } from "../ui";

export interface Stock {
  /** Bar diameter, mm. */
  diameter: number;
  /** Length of finished part from the face toward the chuck, mm. */
  length: number;
  /** Material in front of Z0 to be faced off, mm. */
  face: number;
}

const COLOR = {
  rapid: "var(--warn)",
  feed: "#2563eb",
  cycle: "#8b5cf6",
  hole: "#2563eb",
};

const splitLines = (t: string) => {
  const lines = t.split(/\r\n|\r|\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
};

function pathFor(moves: PlotMove[], kind: PlotMove["kind"]): string {
  let d = "";
  for (const m of moves) {
    if (m.kind !== kind || m.points.length < 2) continue;
    d += `M${m.points[0][0]} ${-m.points[0][1]}`;
    for (let i = 1; i < m.points.length; i++) d += `L${m.points[i][0]} ${-m.points[i][1]}`;
  }
  return d;
}

export default function BackplotView({
  program,
  stock,
  machine: initialMachine,
}: {
  program: string;
  /** Lathe bar to draw behind the path, when known. */
  stock?: Stock | null;
  /** Start with this machine instead of letting the server guess. */
  machine?: MachineKind;
}) {
  const [machine, setMachine] = useState<MachineKind | null>(initialMachine ?? null);
  const [decimal, setDecimal] = useState<DecimalMode>("fanuc");
  const [plot, setPlot] = useState<Backplot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<{ cx: number; cy: number; zoom: number } | null>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const lines = useMemo(() => splitLines(program), [program]);

  useEffect(() => {
    let live = true;
    setError(null);
    getBackplot(program, machine, decimal)
      .then((p) => {
        if (!live) return;
        setPlot(p);
        setStep(p.moves.length);
        setView(null);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [program, machine, decimal]);

  // Play: one move every 60 ms, a few per tick on long programs.
  useEffect(() => {
    if (!playing || !plot) return;
    const per = Math.max(1, Math.round(plot.moves.length / 400));
    const t = setInterval(() => {
      setStep((s) => {
        const next = Math.min(plot.moves.length, s + per);
        if (next === plot.moves.length) setPlaying(false);
        return next;
      });
    }, 60);
    return () => clearInterval(t);
  }, [playing, plot]);

  const shown = useMemo(() => (plot ? plot.moves.slice(0, step) : []), [plot, step]);
  const paths = useMemo(
    () => ({
      rapid: pathFor(shown, "rapid"),
      feed: pathFor(shown, "feed"),
      cycle: pathFor(shown, "cycle"),
    }),
    [shown],
  );

  // The frame: the path's bounds, the bar when known, and the lathe centre line.
  const frame = useMemo(() => {
    if (!plot) return null;
    let [[x0, y0], [x1, y1]] = plot.bounds ?? [
      [-10, -10],
      [10, 10],
    ];
    if (plot.machine === "lathe") {
      y0 = Math.min(y0, 0);
      if (stock) {
        x0 = Math.min(x0, -stock.length);
        x1 = Math.max(x1, stock.face);
        y1 = Math.max(y1, stock.diameter / 2);
      }
    }
    const w = Math.max(x1 - x0, 1);
    const h = Math.max(y1 - y0, 1);
    const pad = Math.max(w, h) * 0.08;
    // SVG y grows downward; the plot's vertical axis is flipped.
    return { x: x0 - pad, y: -y1 - pad, w: w + 2 * pad, h: h + 2 * pad };
  }, [plot, stock]);

  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (!plot || !frame) return <p className="text-sm text-muted">Drawing…</p>;

  const v = view ?? { cx: frame.x + frame.w / 2, cy: frame.y + frame.h / 2, zoom: 1 };
  const vw = frame.w / v.zoom;
  const vh = frame.h / v.zoom;
  const viewBox = `${v.cx - vw / 2} ${v.cy - vh / 2} ${vw} ${vh}`;
  const current = step > 0 ? plot.moves[step - 1] : null;
  const tip = current ? current.points[current.points.length - 1] : null;
  const marker = Math.max(vw, vh) * 0.012;
  const lathe = plot.machine === "lathe";
  const fmt = (n: number) => n.toFixed(plot.units === "inch" ? 4 : 3);

  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, cx: v.cx, cy: v.cy };
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    const box = svgRef.current?.getBoundingClientRect();
    if (!d || !box) return;
    const scale = Math.max(vw / box.width, vh / box.height);
    setView({ ...v, cx: d.cx - (e.clientX - d.x) * scale, cy: d.cy - (e.clientY - d.y) * scale });
  };
  const zoomBy = (f: number) => setView({ ...v, zoom: Math.min(200, Math.max(0.5, v.zoom * f)) });

  const jumpToLine = (line: number) => {
    const i = plot.moves.findIndex((m) => m.line >= line);
    setPlaying(false);
    setStep(i < 0 ? plot.moves.length : i + 1);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 text-sm">
        <select
          aria-label="Machine"
          value={machine ?? ""}
          onChange={(e) => setMachine((e.target.value || null) as MachineKind | null)}
          className={`${smallField} w-auto`}
        >
          <option value="">Machine: guess ({plot.machine})</option>
          <option value="lathe">Lathe (Z across, X up)</option>
          <option value="mill">Mill (X/Y from above)</option>
        </select>
        <select
          aria-label="Numbers without a decimal point"
          value={decimal}
          onChange={(e) => setDecimal(e.target.value as DecimalMode)}
          className={`${smallField} w-auto`}
        >
          <option value="fanuc">X50 = 0.050 mm (standard Fanuc)</option>
          <option value="calculator">X50 = 50 mm (calculator-type input)</option>
        </select>
      </div>

      <div className="relative overflow-hidden rounded-lg border border-edge bg-field">
        <svg
          ref={svgRef}
          viewBox={viewBox}
          className="block h-[22rem] w-full touch-none select-none sm:h-[28rem]"
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          role="img"
          aria-label={`Backplot, ${plot.moves.length} moves`}
        >
          {lathe && stock && (
            <rect
              x={-stock.length}
              y={-stock.diameter / 2}
              width={stock.length + stock.face}
              height={stock.diameter / 2}
              fill="var(--text-muted)"
              fillOpacity={0.12}
              stroke="var(--text-muted)"
              strokeOpacity={0.5}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {lathe && (
            <line
              x1={frame.x - frame.w}
              x2={frame.x + 2 * frame.w}
              y1={0}
              y2={0}
              stroke="var(--text-muted)"
              strokeDasharray="12 4 2 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path d={paths.cycle} fill="none" stroke={COLOR.cycle} strokeWidth={1.5} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          <path d={paths.rapid} fill="none" stroke={COLOR.rapid} strokeWidth={1.2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
          <path d={paths.feed} fill="none" stroke={COLOR.feed} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
          {shown
            .filter((m) => m.kind === "hole")
            .map((m, i) => (
              <circle key={i} cx={m.points[0][0]} cy={-m.points[0][1]} r={marker} fill="none" stroke={COLOR.hole} vectorEffect="non-scaling-stroke" />
            ))}
          {tip && <circle cx={tip[0]} cy={-tip[1]} r={marker} fill="var(--danger)" />}
        </svg>
        <div className="absolute right-2 top-2 flex flex-col gap-1">
          <button type="button" className={`${secondaryButton} px-2 py-1`} onClick={() => zoomBy(1.5)} aria-label="Zoom in">
            +
          </button>
          <button type="button" className={`${secondaryButton} px-2 py-1`} onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out">
            −
          </button>
          <button type="button" className={`${secondaryButton} px-2 py-1 text-xs`} onClick={() => setView(null)}>
            Fit
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span>
          <span style={{ color: COLOR.feed }}>━</span> cutting
        </span>
        <span>
          <span style={{ color: COLOR.rapid }}>╍</span> rapid
        </span>
        {plot.moves.some((m) => m.kind === "cycle") && (
          <span>
            <span style={{ color: COLOR.cycle }}>┈</span> roughing cycle shape
          </span>
        )}
        {lathe && stock && <span>grey: bar</span>}
        <span>● tool</span>
      </div>

      {plot.moves.length > 0 ? (
        <div className="space-y-2">
          <input
            type="range"
            min={0}
            max={plot.moves.length}
            value={step}
            onChange={(e) => {
              setPlaying(false);
              setStep(Number(e.target.value));
            }}
            className="w-full"
            aria-label="Step through the program"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={secondaryButton} onClick={() => { setPlaying(false); setStep(0); }} aria-label="To the start">
              ⏮
            </button>
            <button type="button" className={secondaryButton} onClick={() => { setPlaying(false); setStep((s) => Math.max(0, s - 1)); }} aria-label="One move back">
              ◀
            </button>
            <button
              type="button"
              className={secondaryButton}
              onClick={() => {
                if (step >= plot.moves.length) setStep(0);
                setPlaying((p) => !p);
              }}
            >
              {playing ? "Pause" : "Play"}
            </button>
            <button type="button" className={secondaryButton} onClick={() => { setPlaying(false); setStep((s) => Math.min(plot.moves.length, s + 1)); }} aria-label="One move forward">
              ▶
            </button>
            <button type="button" className={secondaryButton} onClick={() => { setPlaying(false); setStep(plot.moves.length); }} aria-label="To the end">
              ⏭
            </button>
            <span className="text-xs text-muted">
              move {step} of {plot.moves.length}
            </span>
          </div>
          {current && (
            <p className="rounded-lg bg-field px-3 py-2 font-mono text-xs">
              <span className="text-muted">line {current.line}:</span> {lines[current.line - 1] ?? ""}
              {current.tool !== null && <span className="text-muted"> · T{String(current.tool).padStart(4, "0")}</span>}
              {tip && (
                <span className="text-muted">
                  {" "}
                  · {lathe ? `Z${fmt(tip[0])} X${fmt(tip[1] * 2)}` : `X${fmt(tip[0])} Y${fmt(tip[1])}`}
                </span>
              )}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-warn">Nothing could be drawn from this program — see the notes below.</p>
      )}

      <p className="text-xs text-muted">
        Cutting {fmt(plot.feed_length)} {plot.units} · rapid {fmt(plot.rapid_length)} {plot.units}
        {plot.bounds &&
          (lathe
            ? ` · Z ${fmt(plot.bounds[0][0])} to ${fmt(plot.bounds[1][0])}, largest Ø ${fmt(plot.bounds[1][1] * 2)}`
            : ` · X ${fmt(plot.bounds[0][0])} to ${fmt(plot.bounds[1][0])}, Y ${fmt(plot.bounds[0][1])} to ${fmt(plot.bounds[1][1])}`)}
      </p>

      {plot.warnings.length > 0 && (
        <div className="rounded-lg border border-warn p-3">
          <p className="mb-1 text-sm font-semibold text-warn">Check these</p>
          <ul className="space-y-1 text-sm">
            {plot.warnings.map((w, i) => (
              <li key={i}>
                {w.line > 0 ? (
                  <button type="button" className="mr-1 font-mono text-xs underline" onClick={() => jumpToLine(w.line)}>
                    line {w.line}
                  </button>
                ) : null}
                {w.text}
              </li>
            ))}
            {plot.more_warnings > 0 && <li className="text-muted">…and {plot.more_warnings} more</li>}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted">
        A backplot shows the programmed path. It does not know your tool lengths, offsets, chuck or tailstock — prove the
        program out on the machine in single block with the overrides low.
      </p>
    </div>
  );
}
