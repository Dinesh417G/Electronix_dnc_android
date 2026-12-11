// Program library (WEB-PLAN.md §6.1): every upload is a new revision that never
// changes; a revision is Draft until a programmer approves it; one approved
// revision per program is Released — the only one a machine may be sent (plan §8).
// Releasing an older approved revision is the rollback.
//
// Where a shop keeps its programs is the owner's choice (2026-11-23), shown at the
// top: the cloud library (revisions and releases), the machines' PC folders on the
// Hub (what the desktop app's Library page shows), or both. Below it is ONE explorer
// (LibraryExplorer, 2026-11-24): a tree of every place the choice offers — the cloud
// library and each machine's folder — and the open place's table beside it.

import { useEffect, useId, useState } from "react";
import { Role } from "../lib/api";
import { LibraryMode, getShopSettings, saveShopSettings } from "../lib/hubApi";
import LibraryExplorer from "../components/LibraryExplorer";

// Other screens import these from here.
export { findByName, readProgramFile } from "../lib/programFiles";

/** Fired on `window` when the owner changes where the shop keeps programs; detail = the new mode. */
export const LIBRARY_MODE_CHANGED = "electronix:library-mode-changed";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function LibraryPage({
  shopId,
  role,
  open,
  active = true,
}: {
  shopId: number;
  role: Role;
  /** Open this program (set when another screen saved into the library). */
  open: { id: number; nonce: number } | null;
  /** The Library tab is the one on screen (it stays mounted behind the others). */
  active?: boolean;
}) {
  /** Where the shop keeps programs; null until the server has answered. */
  const [mode, setMode] = useState<LibraryMode | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);
  const [modeBusy, setModeBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setMode(null);
    setModeError(null);
    getShopSettings(shopId)
      .then((s) => live && setMode(s.library_mode))
      .catch((e) => {
        // An older server has no setting: the cloud library is what always worked.
        if (!live) return;
        setMode("cloud");
        setModeError(`The library setting could not be read (${message(e)}) — showing the cloud library.`);
      });
    return () => {
      live = false;
    };
  }, [shopId]);

  const choose = async (m: LibraryMode) => {
    setModeBusy(true);
    setModeError(null);
    try {
      const s = await saveShopSettings(shopId, { library_mode: m });
      setMode(s.library_mode);
      // Compare stays mounted behind the other tabs and read the setting once: tell it.
      window.dispatchEvent(new CustomEvent<LibraryMode>(LIBRARY_MODE_CHANGED, { detail: s.library_mode }));
    } catch (e) {
      setModeError(message(e));
    } finally {
      setModeBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <LibraryModeCard mode={mode} owner={role === "owner"} busy={modeBusy} error={modeError} onChoose={(m) => void choose(m)} />
      {mode === null ? (
        <p className="text-muted">Loading…</p>
      ) : (
        <LibraryExplorer key={shopId} shopId={shopId} role={role} mode={mode} open={open} active={active} />
      )}
    </div>
  );
}

const MODES: { id: LibraryMode; name: string; text: string }[] = [
  {
    id: "cloud",
    name: "Cloud library",
    text: "Programs live in the cloud library, with revisions, approval and release. The machines' PC folders are not shown here.",
  },
  {
    id: "pc",
    name: "PC folders on the Hub",
    text: "Programs live in each machine's folder on the Hub PC, as in the desktop app. FTP machines fetch from there and remote request resolves from there.",
  },
  {
    id: "both",
    name: "Both",
    text: "The cloud library for revisions and release, and the machines' PC folders. A program can be copied from one to the other.",
  },
];

/**
 * Where the shop keeps its programs. The owner changes it; everyone else reads it.
 * One line by default ("Programs are kept in: Both · Change") — a setting chosen once
 * must not push the folders halfway down a phone screen every time (owner, 2026-11-23);
 * "Change" opens the three choices.
 */
function LibraryModeCard({
  mode,
  owner,
  busy,
  error,
  onChoose,
}: {
  mode: LibraryMode | null;
  owner: boolean;
  busy: boolean;
  error: string | null;
  onChoose: (m: LibraryMode) => void;
}) {
  const current = MODES.find((m) => m.id === mode);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <section className="rounded-xl border border-edge bg-card px-4 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <h2 className="font-medium text-muted">Programs are kept in:</h2>
        <span className="font-semibold">{mode === null ? "…" : current?.name}</span>
        {owner && mode !== null && (
          <button
            type="button"
            className="min-h-[44px] mouse:min-h-8 px-2 font-medium text-accent-dim underline"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Done" : "Change"}
          </button>
        )}
        {!owner && mode !== null && <span className="text-muted">· only the owner can change this</span>}
      </div>
      {owner && mode !== null && open && (
        <div id={panelId} className="pb-2 pt-1">
          <div role="group" aria-label="Where programs are kept" className="grid gap-2 sm:grid-cols-3 xl:max-w-3xl">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={busy}
                aria-pressed={mode === m.id}
                onClick={() => mode !== m.id && onChoose(m.id)}
                className={`min-h-[44px] rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 mouse:min-h-8 mouse:rounded-md mouse:py-1 ${
                  mode === m.id ? "border-accent bg-accent text-white" : "border-edge bg-card hover:border-accent"
                }`}
              >
                {m.name}
              </button>
            ))}
          </div>
          <p className="mt-2 text-sm text-muted">{current?.text}</p>
        </div>
      )}
      {error && <p className="pb-2 text-sm text-danger">{error}</p>}
    </section>
  );
}
