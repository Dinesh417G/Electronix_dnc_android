// LinuxCNC's own path for a checked revision (docs/SIMULATION.md), played back at the
// virtual machine's pace from the stored timeline. Unlike the backplot it draws every
// roughing pass — LinuxCNC's G71, which is close to a Fanuc's but not identical (an
// extra first pass at the start diameter, one finishing allowance). Same drawing
// convention as BackplotView: Z across, X as a radius up (SVG y = -X).
import { PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { Simulation, SimMove } from "../lib/api";
import { secondaryButton, smallField } from "../ui";

type P = [number, number];

interface Seg {
  m: SimMove;
  from: P;
  /** Polyline from `from` to `m.end` (arcs sampled every 5°). */
  pts: P[];
  arc: { c: P; rad: number; a0: number; sweep: number } | null;
  t0: number;
  t1: number;
}

const TAU = Math.PI * 2;
/** Above this many moves only the marker is animated; the path is drawn once. */
const ANIMATE_PATH_UP_TO = 5000;
const COLOR = { rapid: "var(--warn)", cut: "#2563eb", done: "#1d4ed8", hit: "var(--danger)" };

/** Same geometry as ex-sim's `check::arc`: angle in the (Z, X) plane, rotation > 0 increases it. */
function arcOf(from: P, m: SimMove): Seg["arc"] {
  if (m.kind !== "arc" || !m.centre || m.rotation === 0) return null;
  const c = m.centre;
  const rad = Math.hypot(from[0] - c[0], from[1] - c[1]);
  const a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
  const a1 = Math.atan2(m.end[1] - c[1], m.end[0] - c[0]);
  let sweep = a1 - a0;
  const turns = Math.max(0, Math.abs(m.rotation) - 1);
  if (m.rotation > 0) {
    while (sweep <= 0) sweep += TAU;
    sweep += TAU * turns;
  } else {
    while (sweep >= 0) sweep -= TAU;
    sweep -= TAU * turns;
  }
  return { c, rad, a0, sweep };
}

function segments(sim: Simulation): Seg[] {
  let from: P = sim.start;
  return sim.path.map((m) => {
    const arc = arcOf(from, m);
    let pts: P[] = [from, m.end];
    if (arc) {
      const n = Math.max(4, Math.ceil(Math.abs(arc.sweep) / (TAU / 72)));
      pts = Array.from({ length: n + 1 }, (_, i) => {
        const a = arc.a0 + (arc.sweep * i) / n;
        return [arc.c[0] + arc.rad * Math.cos(a), arc.c[1] + arc.rad * Math.sin(a)] as P;
      });
    }
    const seg: Seg = { m, from, pts, arc, t0: m.start_s, t1: m.start_s + m.duration_s };
    from = m.end;
    return seg;
  });
}

function pointAt(s: Seg, f: number): P {
  if (s.arc) {
    const a = s.arc.a0 + s.arc.sweep * f;
    return [s.arc.c[0] + s.arc.rad * Math.cos(a), s.arc.c[1] + s.arc.rad * Math.sin(a)];
  }
  return [s.from[0] + (s.m.end[0] - s.from[0]) * f, s.from[1] + (s.m.end[1] - s.from[1]) * f];
}

const d = (pts: P[]) => pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${-p[1]}`).join("");

function clock(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s - m * 60)).padStart(2, "0")}`;
}

/** First segment whose end is after `t` (binary search; segments are in time order). */
function segmentAt(segs: Seg[], t: number): number {
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].t1 < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export default function MachinePathView({ sim }: { sim: Simulation }) {
  const segs = useMemo(() => segments(sim), [sim]);
  const total = segs.length ? segs[segs.length - 1].t1 : 0;
  const [t, setT] = useState(total);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(5);
  const [fitAll, setFitAll] = useState(false);
  const [view, setView] = useState<{ cx: number; cy: number; zoom: number } | null>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => setT(total), [total]);

  // Real time × speed, one frame at a time.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * speed;
      last = now;
      setT((cur) => {
        const next = Math.min(total, cur + dt);
        if (next >= total) setPlaying(false);
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, total]);

  // Where the tool cuts — not the long rapids to the reference point — unless asked.
  const frame = useMemo(() => {
    const pts = segs.filter((s) => fitAll || s.m.kind !== "rapid").flatMap((s) => s.pts);
    const all = pts.length ? pts : segs.flatMap((s) => s.pts);
    if (!all.length) return { x: -10, y: -10, w: 20, h: 20 };
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [z, r] of all) {
      x0 = Math.min(x0, z);
      x1 = Math.max(x1, z);
      y0 = Math.min(y0, r);
      y1 = Math.max(y1, r);
    }
    y0 = Math.min(y0, 0);
    const w = Math.max(x1 - x0, 1);
    const h = Math.max(y1 - y0, 1);
    const pad = Math.max(w, h) * 0.08;
    return { x: x0 - pad, y: -y1 - pad, w: w + 2 * pad, h: h + 2 * pad };
  }, [segs, fitAll]);

  const idx = segs.length ? segmentAt(segs, t) : -1;
  const animatePath = segs.length <= ANIMATE_PATH_UP_TO;
  const done = useMemo(() => {
    if (!animatePath || idx < 0) return { rapid: "", cut: "" };
    let rapid = "";
    let cut = "";
    for (let i = 0; i < idx; i++) {
      const s = segs[i];
      if (s.m.kind === "rapid") rapid += d(s.pts);
      else cut += d(s.pts);
    }
    return { rapid, cut };
  }, [segs, idx, animatePath]);
  const full = useMemo(
    () => ({
      rapid: segs.filter((s) => s.m.kind === "rapid").map((s) => d(s.pts)).join(""),
      cut: segs.filter((s) => s.m.kind !== "rapid").map((s) => d(s.pts)).join(""),
    }),
    [segs],
  );

  const cur = idx >= 0 ? segs[idx] : null;
  const f = cur ? (cur.t1 > cur.t0 ? Math.min(1, Math.max(0, (t - cur.t0) / (cur.t1 - cur.t0))) : 1) : 0;
  const tip = cur ? pointAt(cur, f) : null;
  const partial = cur && animatePath && f > 0 ? d([...cur.pts.filter((_, i, a) => i / (a.length - 1) <= f), tip!]) : "";

  const hits: P[] = [
    ...(sim.evaluation?.inside_part?.first ?? []),
    ...(sim.evaluation?.past_part_end?.first ?? []),
  ].map((h) => [h.z, h.x_dia / 2]);

  const v = view ?? { cx: frame.x + frame.w / 2, cy: frame.y + frame.h / 2, zoom: 1 };
  const vw = frame.w / v.zoom;
  const vh = frame.h / v.zoom;
  const marker = Math.max(vw, vh) * 0.012;
  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, cx: v.cx, cy: v.cy };
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const dr = drag.current;
    const box = svgRef.current?.getBoundingClientRect();
    if (!dr || !box) return;
    const scale = Math.max(vw / box.width, vh / box.height);
    setView({ ...v, cx: dr.cx - (e.clientX - dr.x) * scale, cy: dr.cy - (e.clientY - dr.y) * scale });
  };
  const zoomBy = (k: number) => setView({ ...v, zoom: Math.min(200, Math.max(0.5, v.zoom * k)) });

  if (!segs.length) return <p className="text-sm text-muted">LinuxCNC made no moves.</p>;

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-lg border border-edge bg-card">
        <svg
          ref={svgRef}
          viewBox={`${v.cx - vw / 2} ${v.cy - vh / 2} ${vw} ${vh}`}
          className="block h-[20rem] w-full touch-none select-none sm:h-[26rem]"
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          role="img"
          aria-label={`LinuxCNC's path, ${segs.length} moves`}
        >
          <line
            x1={frame.x - frame.w}
            x2={frame.x + 2 * frame.w}
            y1={0}
            y2={0}
            stroke="var(--text-muted)"
            strokeDasharray="12 4 2 4"
            vectorEffect="non-scaling-stroke"
          />
          <path d={full.rapid} fill="none" stroke={COLOR.rapid} strokeOpacity={0.35} strokeWidth={1} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
          <path d={full.cut} fill="none" stroke={COLOR.cut} strokeOpacity={animatePath ? 0.25 : 1} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
          {animatePath && (
            <>
              <path d={done.rapid} fill="none" stroke={COLOR.rapid} strokeWidth={1.2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
              <path d={done.cut} fill="none" stroke={COLOR.done} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
              {partial && (
                <path
                  d={partial}
                  fill="none"
                  stroke={cur?.m.kind === "rapid" ? COLOR.rapid : COLOR.done}
                  strokeWidth={1.8}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </>
          )}
          {hits.map(([z, r], i) => (
            <circle key={i} cx={z} cy={-r} r={marker * 0.8} fill={COLOR.hit} />
          ))}
          {tip && <circle cx={tip[0]} cy={-tip[1]} r={marker} fill="var(--danger)" stroke="white" strokeWidth={0.5} vectorEffect="non-scaling-stroke" />}
        </svg>
        <div className="absolute right-2 top-2 flex flex-col gap-1">
          <button type="button" className={`${secondaryButton} px-2 py-1`} onClick={() => zoomBy(1.5)} aria-label="Zoom in">
            +
          </button>
          <button type="button" className={`${secondaryButton} px-2 py-1`} onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out">
            −
          </button>
          <button
            type="button"
            className={`${secondaryButton} px-2 py-1 text-xs`}
            onClick={() => {
              setView(null);
              setFitAll((a) => !a);
            }}
          >
            {fitAll ? "Fit cuts" : "Fit all"}
          </button>
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={total}
        step={0.05}
        value={t}
        onChange={(e) => {
          setPlaying(false);
          setT(Number(e.target.value));
        }}
        className="w-full"
        aria-label="Time on the virtual machine"
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button
          type="button"
          className={secondaryButton}
          onClick={() => {
            if (t >= total) setT(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <select
          aria-label="Playback speed"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
          className={smallField}
          style={{ width: "auto" }}
        >
          {[1, 5, 20, 100].map((s) => (
            <option key={s} value={s}>
              {s}× speed
            </option>
          ))}
        </select>
        <span className="font-mono text-xs text-muted">
          {clock(t)} / {clock(total)}
          {cur && ` · T${String(cur.m.tool).padStart(2, "0")} · ${cur.m.kind === "rapid" ? "rapid" : "cutting"}`}
          {tip && ` · Z${tip[0].toFixed(3)} X${(tip[1] * 2).toFixed(3)}`}
        </span>
      </div>
      <p className="text-xs text-muted">
        <span style={{ color: COLOR.done }}>━</span> cutting · <span style={{ color: COLOR.rapid }}>╍</span> rapid ·{" "}
        <span style={{ color: COLOR.hit }}>●</span> where a check failed · LinuxCNC's own path, roughing passes included
        — its G71 is close to a Fanuc's, not identical.
        {sim.path_truncated && " Long program: only the first 50 000 moves are drawn."}
      </p>
    </div>
  );
}
