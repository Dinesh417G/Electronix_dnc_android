// A line diff of two programs, ported from the desktop's DiffViewer.tsx (Compare
// page): side by side, line numbers, same lines plain, changed lines tinted. On a
// phone it stacks into one column (A's line, then B's) instead.
//
// One deliberate difference from the desktop. DiffViewer compares line N with line
// N ("positional"): one line inserted near the top marks every line below it as
// changed, which is useless for a program edit. This matches lines properly
// (Myers' O(ND) difference, the same family as the server's revision compare), so
// an inserted line is one inserted line. The positional comparison stays as the
// fallback: when two programs differ in more than MAX_EDITS places the exact match
// is skipped (time and memory grow with the number of differences) and the page
// says so, then compares line N with line N exactly like the desktop.
//
// Options (the desktop has none; these are what a programmer comparing a
// re-post or a renumbered program needs): ignore spaces, ignore case, ignore
// N-numbers (a renumbered program), and show only the changes with 3 lines of
// context. Long programs: the diff runs after the page has painted, and rows are
// drawn 500 at a time, so a 2 MB program does not freeze the page.

import { useEffect, useMemo, useState } from "react";
import { secondaryButton } from "../ui";

/** More differences than this → fall back to the desktop's line-N-with-line-N. */
const MAX_EDITS = 2000;
/** Lines of unchanged context kept around a change in "only changes" view. */
const CONTEXT = 3;
const PAGE = 500;

type Op = "=" | "-" | "+";

interface Row {
  kind: "same" | "changed" | "removed" | "added";
  /** 1-based line numbers; null where that side has no line. */
  na: number | null;
  nb: number | null;
  ta: string | null;
  tb: string | null;
}

interface Options {
  ignoreSpace: boolean;
  ignoreCase: boolean;
  ignoreN: boolean;
}

interface Result {
  rows: Row[];
  changed: number;
  onlyA: number;
  onlyB: number;
  /** false = the positional fallback was used. */
  exact: boolean;
  linesA: number;
  linesB: number;
  eolA: string;
  eolB: string;
}

export function splitLines(text: string): string[] {
  if (text === "") return [];
  const l = text.split(/\r\n|\r|\n/);
  if (l.length > 1 && l[l.length - 1] === "") l.pop();
  return l;
}

const eolOf = (t: string) => (t.includes("\r\n") ? "CRLF" : t.includes("\n") ? "LF" : t.includes("\r") ? "CR" : "none");

/** Myers' shortest edit script. null = more than `maxD` edits. */
function myers(a: number[], b: number[], maxD: number): Op[] | null {
  const n = a.length;
  const m = b.length;
  if (n === 0) return Array<Op>(m).fill("+");
  if (m === 0) return Array<Op>(n).fill("-");
  const cap = Math.min(n + m, maxD);
  const off = cap + 2;
  const v = new Int32Array(2 * cap + 5);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= cap && found < 0; d++) {
    // v as it was before this round, for the diagonals the backtrack will read.
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;

  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d--) {
    const snap = trace[d];
    const get = (k: number) => snap[k + d + 1];
    const k = x - y;
    const pk = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1;
    const px = get(pk);
    const py = px - pk;
    while (x > px && y > py) {
      ops.push("=");
      x--;
      y--;
    }
    if (d > 0) ops.push(x === px ? "+" : "-");
    x = px;
    y = py;
  }
  return ops.reverse();
}

export function diffLines(textA: string, textB: string, o: Options): Result {
  const A = splitLines(textA);
  const B = splitLines(textB);
  const norm = (l: string) => {
    let s = l;
    if (o.ignoreN) s = s.replace(/^\s*N\d+\s*/i, "");
    if (o.ignoreSpace) s = s.replace(/\s+/g, "");
    if (o.ignoreCase) s = s.toLowerCase();
    return s;
  };
  const ids = new Map<string, number>();
  const idOf = (l: string) => {
    const s = norm(l);
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    return id;
  };
  const ka = A.map(idOf);
  const kb = B.map(idOf);

  // Lines both programs start and end with need no searching.
  let pre = 0;
  while (pre < ka.length && pre < kb.length && ka[pre] === kb[pre]) pre++;
  let suf = 0;
  while (suf < ka.length - pre && suf < kb.length - pre && ka[ka.length - 1 - suf] === kb[kb.length - 1 - suf]) suf++;
  const mid = myers(ka.slice(pre, ka.length - suf), kb.slice(pre, kb.length - suf), MAX_EDITS);

  const rows: Row[] = [];
  const same = (i: number, j: number) => rows.push({ kind: "same", na: i + 1, nb: j + 1, ta: A[i], tb: B[j] });

  if (mid) {
    const ops: Op[] = [...Array<Op>(pre).fill("="), ...mid, ...Array<Op>(suf).fill("=")];
    let i = 0;
    let j = 0;
    let rem: number[] = [];
    let add: number[] = [];
    const flush = () => {
      const p = Math.min(rem.length, add.length);
      for (let t = 0; t < p; t++)
        rows.push({ kind: "changed", na: rem[t] + 1, nb: add[t] + 1, ta: A[rem[t]], tb: B[add[t]] });
      for (let t = p; t < rem.length; t++)
        rows.push({ kind: "removed", na: rem[t] + 1, nb: null, ta: A[rem[t]], tb: null });
      for (let t = p; t < add.length; t++)
        rows.push({ kind: "added", na: null, nb: add[t] + 1, ta: null, tb: B[add[t]] });
      rem = [];
      add = [];
    };
    for (const op of ops) {
      if (op === "=") {
        flush();
        same(i++, j++);
      } else if (op === "-") rem.push(i++);
      else add.push(j++);
    }
    flush();
  } else {
    // The desktop's algorithm: line N against line N.
    const max = Math.max(A.length, B.length);
    for (let i = 0; i < max; i++) {
      if (i < A.length && i < B.length) {
        if (ka[i] === kb[i]) same(i, i);
        else rows.push({ kind: "changed", na: i + 1, nb: i + 1, ta: A[i], tb: B[i] });
      } else if (i < A.length) rows.push({ kind: "removed", na: i + 1, nb: null, ta: A[i], tb: null });
      else rows.push({ kind: "added", na: null, nb: i + 1, ta: null, tb: B[i] });
    }
  }

  let changed = 0;
  let onlyA = 0;
  let onlyB = 0;
  for (const r of rows) {
    if (r.kind === "changed") changed++;
    else if (r.kind === "removed") onlyA++;
    else if (r.kind === "added") onlyB++;
  }
  return {
    rows,
    changed,
    onlyA,
    onlyB,
    exact: mid !== null,
    linesA: A.length,
    linesB: B.length,
    eolA: eolOf(textA),
    eolB: eolOf(textB),
  };
}

type Item = { row: Row } | { gap: number };

/** Keep changed rows and CONTEXT rows around each; fold the rest into gaps. */
function withContext(rows: Row[]): Item[] {
  const keep = new Uint8Array(rows.length);
  rows.forEach((r, i) => {
    if (r.kind === "same") return;
    for (let k = Math.max(0, i - CONTEXT); k <= Math.min(rows.length - 1, i + CONTEXT); k++) keep[k] = 1;
  });
  const out: Item[] = [];
  let gap = 0;
  rows.forEach((r, i) => {
    if (keep[i]) {
      if (gap) out.push({ gap });
      gap = 0;
      out.push({ row: r });
    } else gap++;
  });
  if (gap) out.push({ gap });
  return out;
}

function useWide() {
  const q = "(min-width: 768px)";
  const [wide, setWide] = useState(() => (typeof window !== "undefined" ? (window.matchMedia?.(q).matches ?? false) : false));
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}

// The same tints the cloud's revision compare uses (DiffView.tsx): removed red, added green.
const RED = "bg-[rgba(239,68,68,0.15)]";
const GREEN = "bg-[rgba(34,197,94,0.18)]";

export default function CompareDiff({
  a,
  b,
  labelA,
  labelB,
}: {
  a: string;
  b: string;
  labelA: string;
  labelB: string;
}) {
  const [ignoreSpace, setIgnoreSpace] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [ignoreN, setIgnoreN] = useState(false);
  const [onlyChanges, setOnlyChanges] = useState(true);
  const [limit, setLimit] = useState(PAGE);
  const [result, setResult] = useState<Result | null>(null);
  const wide = useWide();

  // After the page has painted, so "Comparing…" shows and a big program cannot freeze the tap.
  useEffect(() => {
    setResult(null);
    setLimit(PAGE);
    const t = setTimeout(() => setResult(diffLines(a, b, { ignoreSpace, ignoreCase, ignoreN })), 0);
    return () => clearTimeout(t);
  }, [a, b, ignoreSpace, ignoreCase, ignoreN]);

  const items = useMemo<Item[]>(
    () => (result ? (onlyChanges ? withContext(result.rows) : result.rows.map((row) => ({ row }))) : []),
    [result, onlyChanges],
  );
  useEffect(() => setLimit(PAGE), [onlyChanges]);

  const check = "flex min-h-[44px] mouse:min-h-8 items-center gap-2 text-sm";
  const box = "h-5 w-5 accent-[var(--accent)] mouse:h-4 mouse:w-4";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-x-5">
        <label className={check}>
          <input type="checkbox" className={box} checked={ignoreSpace} onChange={(e) => setIgnoreSpace(e.target.checked)} />
          Ignore spaces
        </label>
        <label className={check}>
          <input type="checkbox" className={box} checked={ignoreCase} onChange={(e) => setIgnoreCase(e.target.checked)} />
          Ignore capital letters
        </label>
        <label className={check}>
          <input type="checkbox" className={box} checked={ignoreN} onChange={(e) => setIgnoreN(e.target.checked)} />
          Ignore N-numbers
        </label>
        <label className={check}>
          <input type="checkbox" className={box} checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} />
          Show only the changes
        </label>
      </div>

      {!result && <p className="text-sm text-muted">Comparing…</p>}

      {result && (
        <>
          <p className="text-sm">
            {result.changed + result.onlyA + result.onlyB === 0 ? (
              <span className="font-semibold text-accent-dim">
                The two programs are the same{ignoreSpace || ignoreCase || ignoreN ? ", with the options above" : ""}.
              </span>
            ) : (
              <>
                <span className="font-semibold">{result.changed}</span> changed,{" "}
                <span className="font-semibold text-danger">{result.onlyA}</span> only in A,{" "}
                <span className="font-semibold text-accent-dim">{result.onlyB}</span> only in B
              </>
            )}{" "}
            <span className="text-muted">
              ({result.linesA} lines in A, {result.linesB} in B)
            </span>
          </p>
          {result.eolA !== result.eolB && result.eolA !== "none" && result.eolB !== "none" && (
            <p className="text-sm text-warn">
              Line endings differ (A is {result.eolA}, B is {result.eolB}). That alone is not counted as a change; the
              machine's own line ending is used when a program is sent.
            </p>
          )}
          {!result.exact && (
            <p className="text-sm text-warn">
              These programs differ in more than {MAX_EDITS} places, so lines are compared position by position (line 1
              with line 1, line 2 with line 2) like the desktop app. One inserted line near the top will mark everything
              below it as changed.
            </p>
          )}

          <div className="overflow-x-auto rounded-lg border border-edge bg-field">
            {wide ? <SideBySide items={items.slice(0, limit)} labelA={labelA} labelB={labelB} /> : <Unified items={items.slice(0, limit)} />}
          </div>
          {limit < items.length && (
            <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={() => setLimit((n) => n + PAGE)}>
              Show more ({limit} of {items.length} rows shown)
            </button>
          )}
          {!wide && (
            <p className="text-xs text-muted">
              Red lines are A ({labelA}), green lines are B ({labelB}). Turn the phone sideways or use a wider screen to see
              them side by side.
            </p>
          )}
        </>
      )}
    </div>
  );
}

const NUM = "select-none px-2 text-right align-top text-muted";
const GAP = "px-3 py-1 text-center text-xs text-muted";

function SideBySide({ items, labelA, labelB }: { items: Item[]; labelA: string; labelB: string }) {
  return (
    <table className="w-full border-collapse font-mono text-xs leading-5">
      <thead>
        <tr className="border-b border-edge text-muted">
          <th />
          <th className="px-2 py-1 text-left font-medium">A — {labelA}</th>
          <th />
          <th className="border-l border-edge px-2 py-1 text-left font-medium">B — {labelB}</th>
        </tr>
      </thead>
      <tbody>
        {items.map((it, i) =>
          "gap" in it ? (
            <tr key={i}>
              <td colSpan={4} className={GAP}>
                … {it.gap} unchanged line{it.gap === 1 ? "" : "s"} …
              </td>
            </tr>
          ) : (
            <tr key={i}>
              <td className={NUM}>{it.row.na ?? ""}</td>
              <td className={`whitespace-pre pr-3 align-top ${it.row.kind === "changed" || it.row.kind === "removed" ? RED : ""}`}>
                {it.row.ta ?? ""}
              </td>
              <td className={`${NUM} border-l border-edge`}>{it.row.nb ?? ""}</td>
              <td className={`whitespace-pre pr-3 align-top ${it.row.kind === "changed" || it.row.kind === "added" ? GREEN : ""}`}>
                {it.row.tb ?? ""}
              </td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}

function Unified({ items }: { items: Item[] }) {
  return (
    <table className="w-full border-collapse font-mono text-xs leading-5">
      <tbody>
        {items.flatMap((it, i) => {
          if ("gap" in it)
            return [
              <tr key={i}>
                <td colSpan={4} className={GAP}>
                  … {it.gap} unchanged line{it.gap === 1 ? "" : "s"} …
                </td>
              </tr>,
            ];
          const r = it.row;
          const line = (key: string, na: number | null, nb: number | null, mark: string, text: string | null, tint: string) => (
            <tr key={key} className={tint}>
              <td className={NUM}>{na ?? ""}</td>
              <td className={NUM}>{nb ?? ""}</td>
              <td className="select-none px-1 align-top text-muted">{mark}</td>
              <td className="whitespace-pre pr-3">{text}</td>
            </tr>
          );
          if (r.kind === "same") return [line(`${i}`, r.na, r.nb, " ", r.ta, "")];
          if (r.kind === "removed") return [line(`${i}`, r.na, null, "−", r.ta, RED)];
          if (r.kind === "added") return [line(`${i}`, null, r.nb, "+", r.tb, GREEN)];
          return [line(`${i}a`, r.na, null, "−", r.ta, RED), line(`${i}b`, null, r.nb, "+", r.tb, GREEN)];
        })}
      </tbody>
    </table>
  );
}
