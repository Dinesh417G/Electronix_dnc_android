// Compare two programs — the desktop's Compare page, in the app. Two sides, A and
// B. Each side is one of:
//   - a program in the cloud library (any revision),
//   - a file in a machine's PC library folder on the Hub,
//   - a file from this device, or text pasted in.
// The diff is CompareDiff (side by side on a wide screen, stacked on a phone).
//
// Nothing here changes anything: it only reads. Which sources are offered follows
// the shop's library setting (Library page): cloud only, PC folders only, or both;
// a file from this device or pasted text is always there.

import { useEffect, useId, useState } from "react";
import {
  Program,
  ProgramDetail,
  Role,
  getProgram,
  getRevision,
  listPrograms,
} from "../lib/api";
import { LibraryMode, getShopSettings, readLibraryFile } from "../lib/hubApi";
import { card, field, label, primaryButton, secondaryButton } from "../ui";
import CompareDiff from "../components/CompareDiff";
import PcFolderBrowser, { PcPick } from "../components/PcFolderBrowser";
import { LIBRARY_MODE_CHANGED } from "./LibraryPage";
import { readProgramFile } from "../lib/programFiles";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const btn = `${secondaryButton} min-h-[44px] mouse:min-h-8`;

interface Loaded {
  label: string;
  text: string;
}

type Source = "cloud" | "pc" | "device";

export default function ComparePage({ shopId, role }: { shopId: number; role: Role }) {
  const [mode, setMode] = useState<LibraryMode>("both");
  const [a, setA] = useState<Loaded | null>(null);
  const [b, setB] = useState<Loaded | null>(null);

  useEffect(() => {
    let live = true;
    getShopSettings(shopId)
      .then((s) => live && setMode(s.library_mode))
      .catch(() => {
        /* an older server: offer every source */
      });
    return () => {
      live = false;
    };
  }, [shopId]);

  // This page stays mounted behind the other tabs, so the owner changing the setting on
  // the Library page has to reach it here.
  useEffect(() => {
    const on = (e: Event) => setMode((e as CustomEvent<LibraryMode>).detail);
    window.addEventListener(LIBRARY_MODE_CHANGED, on);
    return () => window.removeEventListener(LIBRARY_MODE_CHANGED, on);
  }, []);

  // A new shop is a new set of programs.
  useEffect(() => {
    setA(null);
    setB(null);
  }, [shopId]);

  return (
    <div className="space-y-4">
      <section className={card}>
        <h2 className="mb-1 text-lg font-semibold">Compare programs</h2>
        <p className="text-sm text-muted">
          Pick a program for A and one for B — from the cloud library, a machine's PC folder, this device, or pasted text —
          and see what differs.
        </p>
        {(a || b) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {a && b && (
              <button
                type="button"
                className={btn}
                onClick={() => {
                  setA(b);
                  setB(a);
                }}
              >
                Swap A and B
              </button>
            )}
            <button
              type="button"
              className={btn}
              onClick={() => {
                setA(null);
                setB(null);
              }}
            >
              Start again
            </button>
          </div>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <Side name="A" shopId={shopId} role={role} mode={mode} value={a} onChange={setA} />
        <Side name="B" shopId={shopId} role={role} mode={mode} value={b} onChange={setB} />
      </div>

      {a && b && (
        <section className={card}>
          <h3 className="mb-3 font-semibold">What differs</h3>
          <CompareDiff a={a.text} b={b.text} labelA={a.label} labelB={b.label} />
        </section>
      )}
    </div>
  );
}

function Side({
  name,
  shopId,
  role,
  mode,
  value,
  onChange,
}: {
  name: "A" | "B";
  shopId: number;
  role: Role;
  mode: LibraryMode;
  value: Loaded | null;
  onChange: (v: Loaded | null) => void;
}) {
  const sources: { id: Source; text: string }[] = [
    ...(mode !== "pc" ? [{ id: "cloud" as const, text: "Cloud library" }] : []),
    ...(mode !== "cloud" ? [{ id: "pc" as const, text: "PC folder" }] : []),
    { id: "device", text: "This device or paste" },
  ];
  const [source, setSource] = useState<Source>(sources[0].id);
  // The setting arrives after the first paint; keep the choice on a source that is offered.
  const effective = sources.some((s) => s.id === source) ? source : sources[0].id;

  if (value) {
    const lines = value.text === "" ? 0 : value.text.split(/\r\n|\r|\n/).length;
    return (
      <section className={card}>
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Program {name}</p>
        <p className="break-all font-mono text-sm font-semibold">{value.label}</p>
        <p className="text-xs text-muted">{lines} lines</p>
        <button type="button" className={`${btn} mt-3`} onClick={() => onChange(null)}>
          Choose another for {name}
        </button>
      </section>
    );
  }

  return (
    <section className={`${card} space-y-3`}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted">Program {name}</p>
      <div role="tablist" aria-label={`Where program ${name} comes from`} className="flex flex-wrap gap-2">
        {sources.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={effective === s.id}
            onClick={() => setSource(s.id)}
            className={`min-h-[44px] mouse:min-h-8 rounded-lg border px-3 py-2 text-sm font-medium ${
              effective === s.id ? "border-accent bg-accent text-white" : "border-edge bg-card hover:border-accent"
            }`}
          >
            {s.text}
          </button>
        ))}
      </div>

      {effective === "cloud" && <CloudPick shopId={shopId} onLoaded={onChange} />}
      {effective === "pc" && <PcPickSide shopId={shopId} role={role} onLoaded={onChange} />}
      {effective === "device" && <DevicePick onLoaded={onChange} />}
    </section>
  );
}

// ─── cloud library ───────────────────────────────────────────────────────────

function CloudPick({ shopId, onLoaded }: { shopId: number; onLoaded: (v: Loaded) => void }) {
  const [q, setQ] = useState("");
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [program, setProgram] = useState<ProgramDetail | null>(null);
  const [rev, setRev] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const t = setTimeout(
      () => {
        listPrograms(shopId, q)
          .then((p) => {
            if (!live) return;
            setPrograms(p);
            setError(null);
          })
          .catch((e) => live && setError(message(e)));
      },
      q ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [shopId, q]);

  const choose = async (p: Program) => {
    setBusy(true);
    setError(null);
    try {
      const d = await getProgram(shopId, p.id);
      setProgram(d);
      setRev(d.released_rev ?? d.latest_rev);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const use = async () => {
    if (!program || rev === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await getRevision(shopId, program.id, rev);
      onLoaded({ label: `${program.name} · revision ${rev}`, text: r.content });
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  if (program) {
    return (
      <div className="space-y-3">
        <p className="break-all font-mono text-sm font-semibold">{program.name}</p>
        <div>
          <label className={label} htmlFor={`rev-${program.id}`}>
            Revision
          </label>
          <select
            id={`rev-${program.id}`}
            className={field}
            value={rev ?? ""}
            onChange={(e) => setRev(Number(e.target.value))}
          >
            {program.revisions.map((r) => (
              <option key={r.rev} value={r.rev}>
                Revision {r.rev}
                {r.released ? " (released)" : r.state === "approved" ? " (approved)" : " (draft)"}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${primaryButton} min-h-[44px] mouse:min-h-8 w-auto`} disabled={busy} onClick={() => void use()}>
            {busy ? "Loading…" : `Use revision ${rev}`}
          </button>
          <button type="button" className={btn} onClick={() => setProgram(null)}>
            Back to the list
          </button>
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <input
        type="search"
        className={field}
        placeholder="Search: O32, file name or part name"
        aria-label="Search the cloud library"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {error && <p className="text-sm text-danger">{error}</p>}
      {!error && programs === null && <p className="text-sm text-muted">Loading…</p>}
      {programs?.length === 0 && <p className="text-sm text-muted">{q.trim() ? "No program matches that search." : "No programs yet."}</p>}
      {programs && programs.length > 0 && (
        <ul className="max-h-80 divide-y divide-edge overflow-y-auto rounded-lg border border-edge bg-card">
          {programs.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => void choose(p)}
                className="flex min-h-[44px] mouse:min-h-8 w-full items-start justify-between gap-3 px-3 py-2 text-left hover:text-accent mouse:py-1"
              >
                <span className="min-w-0">
                  <span className="block break-all font-mono text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {[p.o_number && `O${p.o_number}`, p.comment].filter(Boolean).join(" · ") || "—"}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted">r{p.latest_rev}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── a file in a machine's PC folder ─────────────────────────────────────────

function PcPickSide({ shopId, role, onLoaded }: { shopId: number; role: Role; onLoaded: (v: Loaded) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (p: PcPick) => {
    setBusy(true);
    setError(null);
    try {
      const f = await readLibraryFile(shopId, p.hubId, p.machineId, p.path, p.slot);
      onLoaded({ label: `${p.machineName}${p.folder ? ` · ${p.folder}` : ""}: ${f.path}`, text: f.content });
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <PcFolderBrowser shopId={shopId} role={role} purpose="file" onPickFile={(p) => void pick(p)} />
      {busy && <p className="text-sm text-muted">Reading the file from the Hub…</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

// ─── this device / pasted text ───────────────────────────────────────────────

function DevicePick({ onLoaded }: { onLoaded: (v: Loaded) => void }) {
  const uid = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const file = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      onLoaded({ label: f.name, text: await readProgramFile(f) });
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <label className={label} htmlFor={`${uid}-file`}>
          A program file from this device
        </label>
        <input id={`${uid}-file`} type="file" className="block w-full text-sm" onChange={(e) => void file(e.target.files?.[0])} />
      </div>
      <div>
        <label className={label} htmlFor={`${uid}-paste`}>
          Or paste the program here
        </label>
        <textarea
          id={`${uid}-paste`}
          className={`${field} h-40 font-mono`}
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="O0001 (PART)"
        />
        <button
          type="button"
          className={`${btn} mt-2`}
          disabled={text.trim() === ""}
          onClick={() => onLoaded({ label: "pasted text", text })}
        >
          Use this text
        </button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
