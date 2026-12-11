// The PC library folders on the shop's Hub, machine by machine — the desktop
// app's Library page, in the browser. Each machine on the Hub has its own library
// folder on the Hub PC: an FTP control fetches from it, remote request resolves
// from it, and Send takes a program out of it. The owner asked (2026-11-23) for the
// app to show those folders exactly as the desktop does, next to the cloud library.
//
// Everything goes through the Hub (hubApi.ts → ex-api hub_call). Paths are
// relative to the machine's library folder, "/"-separated, "" = the folder itself.
// The Hub refuses what is not safe (a folder that holds its own files, "..", device
// names), so this screen does not try to; it only keeps what the Hub cannot know:
// files over 2 MiB and non-text files are refused BEFORE an upload, and nothing is
// overwritten or deleted without an in-page question.
//
// One component, three purposes:
//   manage  the Library page: browse, view, send, download; programmers and the
//           owner also upload, make folders, rename, delete;
//   file    tap a file to choose it (Compare, Send a program on a machine);
//   folder  walk to a folder and choose it ("Copy to a PC folder").
//
// The Library page (manage) shows the machine's folders as a tree beside the list
// (PcFolderTree, two panes from 1024 px); the opened program is shown under the list so
// the tree stays on screen. On a phone, or in a picker, the tree is a disclosure above
// the list. Rows look like the desktop's table: icon, NC badge, size, modified, and a
// "N files, M folders" footer.
//
// Owners and programmers can also change what is there (2026-11-23, as the desktop
// Library does): edit a program in place (Edit, Save, Save as, with a "changed on the Hub
// PC since you opened it" check before Save), start a new file, tick files and Copy / Cut /
// Paste them — across folders, machines and FTP logins, the clipboard living here above the
// folder view — and rename a folder. A copy is a read plus a write through the Hub, one
// file at a time, so a file over 2 MiB is refused (it cannot be read through the app).
// Changes that would be lost (edited text, a switch of file, folder, machine or login)
// are asked about in the page first; nothing uses window.confirm.
//
// No polling: the Library tab stays mounted behind the others, so this loads when
// it is opened or the person presses Refresh.
//
// Since 2026-11-24 the Library page itself uses FolderView through LibraryExplorer (one tree
// for the cloud library and every machine's folder, its folder tree drawn in the explorer's
// tree through `treeTarget`); this component with its Hub / Machine / Folder selects is what
// the pickers use (Compare, Send a program, Copy to a PC folder). The clipboard also carries
// cloud programs (CloudClip): pasted into a PC folder, only a released revision is written.

import { ChangeEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ApiError,
  Hub,
  Machine,
  Program,
  Role,
  addRevision,
  createProgram,
  getProgram,
  getRevision,
  listHubs,
  listMachines,
  listPrograms,
} from "../lib/api";
import {
  HUB_MACHINES_CHANGED,
  HubMachineInfo,
  LibraryEntry,
  LibraryFile,
  deleteLibraryEntry,
  listHubMachines,
  makeLibraryFolder,
  readLibraryFile,
  renameLibraryEntry,
  sendPcFile,
  writeLibraryFile,
} from "../lib/hubApi";
import { field, label, secondaryButton } from "../ui";
import PcFolderTree, { FileIcon, FolderIcon, chainOf, parentOf, useListingCache } from "./PcFolderTree";

/** The Hub's own cap on one library file (contract-hub-call.md §2). */
export const MAX_PC_BYTES = 2 * 1024 * 1024;

const TOUCH = "min-h-[44px] mouse:min-h-8";
/** The list as a table from 1024 px (the manage layout): name, size, modified, action. */
const COLUMNS = "lg:grid lg:grid-cols-[minmax(0,1fr)_5.5rem_10.5rem_3.5rem] lg:items-center lg:gap-3";
const btn = `${secondaryButton} ${TOUCH}`;
const dangerBtn = `${TOUCH} rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 mouse:py-1`;
const okBtn = `${TOUCH} rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-dim disabled:opacity-50 mouse:py-1`;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What a tapped file or chosen folder is, as the callers get it. */
export interface PcPick {
  hubId: number;
  /** The machine's id in the HUB's registry (what the library calls take). */
  machineId: number;
  machineName: string;
  /** The folder browsed on the Hub PC: the machine's library folder, or an FTP login's home folder. */
  root: string;
  /** Which of the machine's folders `root` is: an FTP login's slot (1..3), null = the library folder.
   *  Every library call on this pick must pass it on (hubApi.ts `LibrarySlot`). */
  slot: number | null;
  /** "Host 2: op2" when the machine has more than one folder to choose from, else undefined. */
  folder?: string;
  /** Relative to root, "/"-separated; "" = root. */
  path: string;
  /** The file's name; for a folder, its last segment ("" for the root). */
  name: string;
}

/** One folder a machine can be browsed in: an FTP login's home, or the library folder. */
export interface FolderRoot {
  /** The FTP login slot (1..3); null = the machine's library folder. */
  slot: number | null;
  label: string;
  path: string;
}

/**
 * The folders to choose from, as the desktop Library lists them (LibraryPanel.tsx `roots`):
 * an FTP machine has one per login ("Host N: user", its home folder, or the library folder
 * when blank), then "Library (default)"; folders with the same path (trailing slashes and
 * case ignored) are listed once, the first name wins. Any other machine has just its library.
 */
export function foldersOf(machine: HubMachineInfo): FolderRoot[] {
  const out: FolderRoot[] = [];
  const seen = new Set<string>();
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  const add = (path: string | null | undefined, slot: number | null, label: string) => {
    const p = path?.trim();
    if (!p || seen.has(norm(p))) return;
    seen.add(norm(p));
    out.push({ slot, label, path: p });
  };
  const library = machine.library_path?.trim() ?? "";
  if (machine.transport === "ftp" && machine.ftp_accounts.length > 0) {
    for (const a of machine.ftp_accounts) {
      const home = a.home_path?.trim() || library;
      // A login whose folder IS the library folder asks for no slot: the same folder, and an
      // older Hub (one that ignores slots) can still show it.
      add(home, library && norm(home) === norm(library) ? null : a.slot, `Host ${a.slot}: ${a.username}`);
    }
    add(machine.library_path, null, "Library (default)");
  } else {
    add(machine.library_path, null, "Library");
  }
  return out;
}

export const joinRel = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

const sepOf = (root: string) => (root.includes("\\") ? "\\" : "/");

/** The folder as it is on the Hub PC, e.g. D:\Programs\HAAS-1\Job7. */
export function hubDisplayPath(root: string, rel: string): string {
  const base = root.replace(/[\\/]+$/, "");
  const sep = sepOf(root);
  return rel ? `${base}${sep}${rel.split("/").join(sep)}` : base;
}

/** The library folder's own name (the last part of its path), e.g. "vlathe-serial". */
export function rootNameOf(root: string, fallback: string): string {
  return root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || fallback;
}

/** Extensions the desktop Library marks "NC" (desktop/src-tauri/src/files.rs NC_EXTS). */
const NC_EXTS = ["nc", "min", "tap", "cnc", "eia", "nci", "prg", "pgm", "dnc", "txt"];
export const isNcName = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot >= 0 && NC_EXTS.includes(name.slice(dot + 1).toLowerCase());
};

export function sizeText(n: number): string {
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
}

/** Text areas hand back LF whatever the file used: remember its own line ending to put it back. */
const eolOf = (t: string) => (t.includes("\r\n") ? "\r\n" : t.includes("\n") ? "\n" : t.includes("\r") ? "\r" : "\n");
const toLf = (t: string) => t.replace(/\r\n|\r/g, "\n");
const byteLen = (t: string) => new TextEncoder().encode(t).length;
const lastSeg = (p: string) => p.split("/").pop() ?? p;
const sameSlot = (a: number | null | undefined, b: number | null | undefined) => (a ?? null) === (b ?? null);

/** "O1001.NC" -> "O1001 (copy).NC", then "O1001 (copy 2).NC" … */
export function copyName(name: string, n: number): string {
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  return `${base} (${n <= 1 ? "copy" : `copy ${n}`})${ext}`;
}

export const modifiedText = (ms: number) =>
  ms ? new Date(ms).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

/** A file from this device as UTF-8 text, or an Error the person can read. The Hub
 *  takes UTF-8 text only (a program, not a drawing or a zip). */
export async function readUtf8File(file: File): Promise<string> {
  if (file.size > MAX_PC_BYTES) {
    throw new Error(`${file.name} is ${sizeText(file.size)} — the limit is 2 MB. Keep larger files on the Hub PC itself.`);
  }
  const bytes = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${file.name} is not a text program (UTF-8 text only).`);
  }
  if (text.includes("\u0000")) throw new Error(`${file.name} is not a text program (UTF-8 text only).`);
  return text;
}

/** Save text exactly as it is (no line-ending change). */
export function downloadText(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A program with line numbers. Long files show in chunks so the page stays quick. */
export function NumberedText({ text, tall = false }: { text: string; tall?: boolean }) {
  const CHUNK = 2000;
  const [shown, setShown] = useState(CHUNK);
  const lines = useMemo(() => {
    const l = text.split(/\r\n|\r|\n/);
    if (l.length > 1 && l[l.length - 1] === "") l.pop();
    return l;
  }, [text]);
  useEffect(() => setShown(CHUNK), [text]);
  const width = String(lines.length).length;
  return (
    <div>
      <div
        className={`max-h-[32rem] overflow-auto rounded-lg border border-edge bg-field p-3 ${tall ? "2xl:max-h-[calc(100vh-16rem)]" : ""}`}
      >
        <pre className="font-mono text-xs leading-5">
          {lines.slice(0, shown).map((l, i) => (
            <div key={i}>
              <span className="select-none pr-3 text-muted">{String(i + 1).padStart(width, " ")}</span>
              {l}
            </div>
          ))}
        </pre>
      </div>
      {shown < lines.length && (
        <button type="button" className={`${btn} mt-2`} onClick={() => setShown((s) => s + CHUNK)}>
          Show more lines ({shown} of {lines.length} shown)
        </button>
      )}
    </div>
  );
}

/** Files ticked in one PC folder and waiting to be pasted — kept above the folder view so a change of folder, machine or login does not lose them. */
export interface PcClip {
  kind: "pc";
  mode: "copy" | "cut";
  hubId: number;
  machineId: number;
  slot: number | null;
  /** The folder they came from, relative to its root. */
  dir: string;
  /** "VLATHE-SERIAL" or "VLATHE-FTP · Host 2: op2". */
  head: string;
  /** The root folder's own name, shown when `dir` is "". */
  rootName: string;
  items: { name: string; path: string; size: number }[];
}

/**
 * Cloud-library programs ticked and waiting to be pasted (the Library explorer, 2026-11-24).
 * Pasted into a PC folder, a program's RELEASED revision is written there — only a released
 * revision may reach a machine, as "Copy to a PC folder" has always done; a cut copies too,
 * since a cloud program keeps its revision history and is never deleted by a paste.
 */
export interface CloudClip {
  kind: "cloud";
  mode: "copy" | "cut";
  /** The cloud folder they came from ("" = the top). */
  dir: string;
  items: { id: number; name: string; released_rev: number | null; latest_rev: number }[];
}

export type Clipboard = PcClip | CloudClip;

/** A cloud program pasted into a PC folder before any revision of it was released. */
class NotReleased extends Error {}

export const clipFrom = (c: Clipboard) =>
  c.kind === "pc" ? `${c.head} / ${c.dir || c.rootName}` : `Cloud library / ${c.dir || "top"}`;

// ─── the machine picker ──────────────────────────────────────────────────────

export default function PcFolderBrowser({
  shopId,
  role,
  purpose = "manage",
  lock,
  canAddToCloud = false,
  onPickFile,
  onPickFolder,
  onOpenInCloud,
}: {
  shopId: number;
  role: Role;
  purpose?: "manage" | "file" | "folder";
  /** Fixed to this machine (Machines → Send a program): no Hub or machine picker. */
  lock?: Machine;
  /** Offer "Add to the cloud library" on an opened file (the shop keeps both). */
  canAddToCloud?: boolean;
  onPickFile?: (p: PcPick) => void;
  onPickFolder?: (p: PcPick) => void;
  /** After "Add to the cloud library": open that program. */
  onOpenInCloud?: (programId: number) => void;
}) {
  // The parent may hand over a fresh `lock` object on every refresh of its machine list;
  // only these two values matter, so the effects below key on them.
  // Ids are per instance: Compare can show two pickers at once, with the Library's behind them.
  const uid = useId();
  const locked = lock !== undefined;
  const lockHub = lock?.hub_id ?? null;
  const lockName = lock?.name ?? null;
  const [hubs, setHubs] = useState<Hub[] | null>(null);
  const [hubId, setHubId] = useState<number | null>(lockHub);
  const [machines, setMachines] = useState<HubMachineInfo[] | null>(null);
  const [machineId, setMachineId] = useState<number | null>(null);
  const [cloudMachines, setCloudMachines] = useState<Machine[]>(lock ? [lock] : []);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Files copied or cut, kept across folders, machines and logins (cross-machine copy works).
  const [clip, setClip] = useState<Clipboard | null>(null);
  // The program being edited in the folder view with unsaved changes, and a change of Hub, machine or
  // Folder that waits for the person to say what happens to those changes.
  const [dirtyName, setDirtyName] = useState<string | null>(null);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const guarded = (apply: () => void) => {
    if (dirtyName) setLeave(() => apply);
    else apply();
  };
  useEffect(() => {
    if (!dirtyName) setLeave(null);
  }, [dirtyName]);
  useEffect(() => {
    if (!dirtyName) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyName]);

  // The shop's Hubs (unless fixed to a machine's own Hub).
  useEffect(() => {
    if (locked) return;
    let live = true;
    setHubs(null);
    setError(null);
    listHubs(shopId)
      .then((h) => {
        if (!live) return;
        setHubs(h);
        setHubId((cur) => (cur !== null && h.some((x) => x.id === cur) ? cur : (h.find((x) => x.online) ?? h[0])?.id ?? null));
      })
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [shopId, locked, attempt]);

  // The cloud's own machine ids, for Send (a send is made to the CLOUD machine).
  useEffect(() => {
    if (locked || purpose !== "manage") return;
    let live = true;
    listMachines(shopId)
      .then((r) => live && setCloudMachines(r.machines))
      .catch(() => live && setCloudMachines([]));
    return () => {
      live = false;
    };
  }, [shopId, locked, purpose, attempt]);

  // The machines on the chosen Hub.
  useEffect(() => {
    if (hubId === null) return;
    let live = true;
    setMachines(null);
    setError(null);
    listHubMachines(shopId, hubId)
      .then((r) => {
        if (!live) return;
        setMachines(r.machines);
        setMachineId((cur) => {
          if (lockName !== null) return r.machines.find((m) => m.name === lockName)?.id ?? null;
          if (cur !== null && r.machines.some((m) => m.id === cur)) return cur;
          return (r.machines.find((m) => m.library_path) ?? r.machines[0])?.id ?? null;
        });
      })
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [shopId, hubId, lockName, attempt]);

  // A machine added, changed or removed in Hub setup (this page stays mounted behind
  // its tab): re-read the lists IN PLACE — no reset to "loading", so an open folder
  // or file survives unless its own machine changed (FolderView's key below).
  useEffect(() => {
    if (hubId === null) return;
    let live = true;
    const changed = () => {
      listHubMachines(shopId, hubId)
        .then((r) => {
          if (!live) return;
          setMachines(r.machines);
          setMachineId((cur) => {
            if (lockName !== null) return r.machines.find((m) => m.name === lockName)?.id ?? null;
            if (cur !== null && r.machines.some((m) => m.id === cur)) return cur;
            return (r.machines.find((m) => m.library_path) ?? r.machines[0])?.id ?? null;
          });
        })
        .catch(() => {});
      if (!locked && purpose === "manage")
        listMachines(shopId)
          .then((r) => live && setCloudMachines(r.machines))
          .catch(() => {});
    };
    window.addEventListener(HUB_MACHINES_CHANGED, changed);
    return () => {
      live = false;
      window.removeEventListener(HUB_MACHINES_CHANGED, changed);
    };
  }, [shopId, hubId, lockName, locked, purpose]);

  const machine = machines?.find((m) => m.id === machineId) ?? null;

  // Which of the machine's folders to browse (an FTP machine: one per login). The choice is
  // kept with the Hub and machine it was made for, so another machine starts at its first.
  const folders = useMemo(() => (machine ? foldersOf(machine) : []), [machine]);
  const [chosen, setChosen] = useState<{ hubId: number | null; machineId: number | null; slot: number | null } | null>(null);
  const folder =
    (chosen && chosen.hubId === hubId && chosen.machineId === machineId
      ? folders.find((f) => f.slot === chosen.slot)
      : undefined) ?? folders[0];
  const several = folders.length > 1;
  const cloudMachine =
    cloudMachines.find((c) => c.hub_id === hubId && c.name === machine?.name) ?? null;

  const retry = (
    <button type="button" className={`${btn} mt-2`} onClick={() => setAttempt((n) => n + 1)}>
      Try again
    </button>
  );

  if (!lock && hubs !== null && hubs.length === 0) {
    return <p className="text-sm text-muted">No Hub is paired yet — pair the shop's Hub in the Machines tab.</p>;
  }

  return (
    <div className="space-y-3">
      {(!lock || (machine?.library_path && several)) && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {!lock && hubs && hubs.length > 1 && (
            <div>
              <label className={label} htmlFor={`${uid}-hub`}>
                Hub
              </label>
              <select
                id={`${uid}-hub`}
                className={field}
                value={hubId ?? ""}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  guarded(() => setHubId(v));
                }}
              >
                {hubs.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                    {h.online ? "" : " (offline)"}
                  </option>
                ))}
              </select>
            </div>
          )}
          {!lock && machines && machines.length > 0 && (
            <div>
              <label className={label} htmlFor={`${uid}-machine`}>
                Machine
              </label>
              <select
                id={`${uid}-machine`}
                className={field}
                value={machineId ?? ""}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  guarded(() => setMachineId(v));
                }}
              >
                {machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.library_path ? "" : " (no folder)"}
                  </option>
                ))}
              </select>
            </div>
          )}
          {machine?.library_path && several && folder && (
            <div>
              <label className={label} htmlFor={`${uid}-folder`}>
                Folder
              </label>
              <select
                id={`${uid}-folder`}
                className={field}
                value={folder.slot === null ? "lib" : String(folder.slot)}
                title={folder.path}
                onChange={(e) => {
                  const v = e.target.value === "lib" ? null : Number(e.target.value);
                  guarded(() => setChosen({ hubId, machineId, slot: v }));
                }}
              >
                {folders.map((f) => (
                  <option key={f.slot ?? "lib"} value={f.slot === null ? "lib" : String(f.slot)}>
                    {f.label} — {f.path}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {leave && dirtyName && (
        <div role="alert" className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
          <p>
            Discard your changes to <span className="font-mono font-medium">{dirtyName}</span>?
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={dangerBtn}
              onClick={() => {
                const run = leave;
                setLeave(null);
                run();
              }}
            >
              Discard
            </button>
            <button type="button" className={btn} onClick={() => setLeave(null)}>
              Keep editing
            </button>
          </div>
        </div>
      )}

      {error && (
        <div>
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
          {retry}
        </div>
      )}
      {!error && hubId !== null && machines === null && <p className="text-sm text-muted">Asking the Hub…</p>}
      {!error && hubs === null && !lock && <p className="text-sm text-muted">Loading…</p>}
      {!error && machines && machines.length === 0 && (
        <p className="text-sm text-muted">This Hub has no machines yet. Add them on the Hub setup tab.</p>
      )}
      {!error && lock && machines && !machine && (
        <p className="text-sm text-warn">The Hub has no machine called {lock.name}.</p>
      )}

      {machine && !machine.library_path && (
        <p className="text-sm text-warn">Set a PC library folder for {machine.name} on the Hub setup tab.</p>
      )}

      {machine && machine.library_path && hubId !== null && (
        <FolderView
          // A different folder (login) is a fresh tree: its own listings, open file and history.
          key={`${shopId}:${hubId}:${machine.id}:${machine.library_path ?? ""}:${several ? (folder?.slot ?? "lib") : "one"}:${folder?.path ?? ""}`}
          shopId={shopId}
          slot={several ? (folder?.slot ?? null) : null}
          folderLabel={several ? folder?.label : undefined}
          folderPath={folder?.path ?? machine.library_path}
          role={role}
          purpose={purpose}
          hubId={hubId}
          machine={machine}
          cloudMachine={cloudMachine}
          canAddToCloud={canAddToCloud}
          onPickFile={onPickFile}
          onPickFolder={onPickFolder}
          onOpenInCloud={onOpenInCloud}
          clip={clip}
          onClip={setClip}
          onDirty={setDirtyName}
        />
      )}
    </div>
  );
}

// ─── one machine's folder ────────────────────────────────────────────────────

type CloudState =
  | { kind: "added"; programId: number; rev: number; notices: string[] }
  | { kind: "exists"; existing: Program; error: string };

interface UploadLine {
  name: string;
  ok: boolean;
  text: string;
}

/** A program open in the editor. Text is kept with "
" line ends; `eol` is what the file used. */
interface EditState {
  /** The file's path when it is on the Hub PC; null for a new file nothing has been written for. */
  path: string | null;
  /** The folder it is saved into (relative), and its name. */
  dir: string;
  name: string;
  text: string;
  original: string;
  /** SHA-256 of the file as it was when it was read or last saved here; null for a new file. */
  sha: string | null;
  eol: string;
}

type ClashAnswer = "replace" | "skip" | "both";
interface PasteAsk {
  name: string;
  /** The same file in the same folder: replacing it with itself would be pointless. */
  self: boolean;
  more: number;
  answer: (a: ClashAnswer) => void;
}

export function FolderView({
  shopId,
  role,
  purpose,
  hubId,
  machine,
  slot,
  folderLabel,
  folderPath,
  cloudMachine,
  canAddToCloud,
  onPickFile,
  onPickFolder,
  onOpenInCloud,
  clip,
  onClip,
  onDirty,
  treeTarget,
}: {
  shopId: number;
  role: Role;
  purpose: "manage" | "file" | "folder";
  hubId: number;
  machine: HubMachineInfo;
  /** The FTP login whose folder this is (1..3); null = the machine's library folder. */
  slot: number | null;
  /** "Host 2: op2", when the machine offers more than one folder. */
  folderLabel?: string;
  /** The chosen folder's path as the machine's settings give it (until the Hub answers). */
  folderPath: string;
  cloudMachine: Machine | null;
  canAddToCloud: boolean;
  onPickFile?: (p: PcPick) => void;
  onPickFolder?: (p: PcPick) => void;
  onOpenInCloud?: (programId: number) => void;
  /** Files copied or cut (kept by the parent, across folders and machines). */
  clip: Clipboard | null;
  onClip: (c: Clipboard | null) => void;
  /** The name of the program with unsaved edits here, or null. */
  onDirty: (name: string | null) => void;
  /**
   * In the Library explorer the folder tree is drawn in the explorer's own tree, under this
   * machine's entry (a portal into this element; null until it is on the page). Absent =
   * this view draws its own tree column, as the pickers do.
   */
  treeTarget?: HTMLElement | null;
}) {
  const uid = useId();
  const mayByRole = role === "owner" || role === "programmer";
  const manage = purpose === "manage";

  const [path, setPath] = useState("");
  // Folders visited before this one (Back); reset with the machine, since this view is keyed on it.
  const [history, setHistory] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([""]));
  const [treeOpen, setTreeOpen] = useState(false);

  const [opened, setOpened] = useState<LibraryFile | null>(null);
  // A file over 2 MB: not opened (it cannot come through the app), but it can still be
  // sent or drip-fed — the Hub reads it from its own disk (2026-11-24).
  const [bigFile, setBigFile] = useState<{ name: string; path: string; size: number } | null>(null);
  const [openingName, setOpeningName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"delete" | "delete-folder" | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [cloud, setCloud] = useState<CloudState | null>(null);
  const [uploadLog, setUploadLog] = useState<UploadLine[]>([]);
  const [pending, setPending] = useState<{ name: string; content: string }[]>([]);
  const [copied, setCopied] = useState<"copied" | "selected" | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [edit, setEdit] = useState<EditState | null>(null);
  const [newFile, setNewFile] = useState<string | null>(null);
  const [saveAs, setSaveAs] = useState<string | null>(null);
  const [staleAsk, setStaleAsk] = useState<LibraryFile | null>(null);
  const [replaceAsk, setReplaceAsk] = useState<string | null>(null);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [pasteLog, setPasteLog] = useState<UploadLine[]>([]);
  const [pasteAsk, setPasteAsk] = useState<PasteAsk | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  /** Bring the opened program into sight — unless it is already beside the list (wide screen). */
  const showView = () => {
    if (manage && window.matchMedia?.("(min-width: 1536px)").matches) return;
    viewRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };
  const pathText = useRef<HTMLParagraphElement>(null);

  const mid = machine.id;

  // The folders on screen: the open one, and the tree's expanded ones whose parents are
  // expanded too. Each is listed once and kept (see useListingCache).
  const wanted = [path];
  for (const p of expanded) {
    if (p !== path && chainOf(p).slice(0, -1).every((a) => expanded.has(a))) wanted.push(p);
  }
  const { slots, invalidate } = useListingCache(shopId, hubId, mid, slot, wanted);
  const cur = slots[path];
  const listing = cur?.listing ?? null;
  const error = cur?.error ?? null;
  const loading = !cur || cur.loading;
  /** The Hub says the library folder is not on its PC yet (an older Hub says nothing: it errors). */
  const missing = listing?.exists === false;
  /** A login's folder was asked for and the Hub did not say which folder it listed: it ignored the slot. */
  const answered = listing ?? slots[""]?.listing ?? null;
  const olderHub = slot !== null && answered !== null && answered.slot === undefined;
  // What such a Hub listed is the LIBRARY folder under a "Host N" label, and it would also
  // write, delete and send there: so its listing, tree and every action are withheld.
  const may = mayByRole && !olderHub;
  // An older Hub's answer names the library folder, not this login's: show the login's own path.
  const root = (olderHub ? null : listing?.root ?? slots[""]?.listing?.root) ?? folderPath ?? machine.library_path ?? "";
  const rootName = rootNameOf(root, machine.name);

  const dirty = edit !== null && edit.text !== edit.original;
  // Tell the parent (it guards the Hub / machine / Folder selects) which program has unsaved edits.
  const dirtyName = dirty ? edit.name : null;
  useEffect(() => {
    onDirty(dirtyName);
    return () => onDirty(null);
  }, [dirtyName, onDirty]);
  /** Run `run` now, or after the person agrees to throw away the edited text. */
  const guard = (run: () => void) => {
    if (dirty) setLeave(() => run);
    else run();
  };
  const closeEditor = () => {
    setEdit(null);
    setSaveAs(null);
    setStaleAsk(null);
    setReplaceAsk(null);
    setLeave(null);
  };

  const goNow = (to: string, fromHistory = false) => {
    if (!fromHistory && to !== path) setHistory((h) => [...h.slice(-49), path]);
    setPath(to);
    // The tree follows: the folder and every folder above it open.
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const c of chainOf(to)) next.add(c);
      return next;
    });
    setOpened(null);
    setBigFile(null);
    setConfirm(null);
    setRenaming(null);
    setNewFolder(null);
    setNewFile(null);
    setRenamingFolder(null);
    setSelected(new Set());
    setPasteLog([]);
    closeEditor();
    setActionError(null);
    setNotice(null);
    setCloud(null);
  };
  const go = (to: string, fromHistory = false) => guard(() => goNow(to, fromHistory));

  const goBack = () => {
    const prev = history[history.length - 1];
    if (prev === undefined) return;
    guard(() => {
      setHistory((h) => h.slice(0, -1));
      goNow(prev, true);
    });
  };

  const toggleFolder = (p: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(p)) next.add(p);
      return next;
    });

  const chooseInTree = (p: string) => {
    if (p === path) {
      setExpanded((prev) => new Set(prev).add(p)); // already shown: keep an open file open
      return;
    }
    go(p);
  };

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(hubDisplayPath(root, path));
      setCopied("copied");
    } catch {
      // No clipboard (a plain http page, or it was refused): select the text instead.
      const el = pathText.current;
      const sel = window.getSelection();
      if (el && sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      setCopied("selected");
    }
    setTimeout(() => setCopied(null), 2500);
  };

  const pick = useCallback(
    (rel: string, name: string): PcPick => ({
      hubId,
      machineId: mid,
      machineName: machine.name,
      root,
      slot,
      folder: folderLabel,
      path: rel,
      name,
    }),
    [hubId, mid, machine.name, root, slot, folderLabel],
  );

  const openFile = (e: LibraryEntry) => {
    if (purpose === "file") {
      onPickFile?.(pick(joinRel(path, e.name), e.name));
      return;
    }
    guard(() => void openFileNow(e));
  };
  const openFileNow = async (e: LibraryEntry) => {
    const rel = joinRel(path, e.name);
    closeEditor();
    setBigFile(null);
    if (e.size > MAX_PC_BYTES) {
      setOpened(null);
      setActionError(null);
      setNotice(null);
      setCloud(null);
      setConfirm(null);
      setRenaming(null);
      setBigFile({ name: e.name, path: rel, size: e.size });
      setTimeout(showView, 0);
      return;
    }
    setOpeningName(e.name);
    setActionError(null);
    setNotice(null);
    setCloud(null);
    setConfirm(null);
    setRenaming(null);
    try {
      setOpened(await readLibraryFile(shopId, hubId, mid, rel, slot));
      setTimeout(showView, 0);
    } catch (err) {
      setActionError(message(err));
    } finally {
      setOpeningName(null);
    }
  };

  /** Run a change on the Hub, then ask again for the folders it touched (null = all of them). */
  const run = async (work: () => Promise<void>, touched: string[] | null = [path]) => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await work();
      invalidate(touched ?? undefined);
    } catch (err) {
      setActionError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const kindFtp = cloudMachine?.kind === "ftp" || machine.transport === "ftp";

  const send = async (mode: "bulk" | "drip_feed" = "bulk") => {
    const file = opened ?? bigFile;
    if (!file || !cloudMachine) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await sendPcFile(shopId, cloudMachine.id, file.path, slot, mode);
      setNotice(
        mode === "drip_feed"
          ? `Drip-feed sent to the Hub. Press READ at ${machine.name} when it says it is waiting; the program then streams as the control asks for it.`
          : kindFtp
            ? `Sent to the Hub. At ${machine.name}, open the host's file list, go into CLOUD and read ${file.name}.`
            : `Sent to the Hub. READ must be pressed at ${machine.name} when it says it is waiting.`,
      );
    } catch (err) {
      setActionError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const addToCloud = async () => {
    if (!opened) return;
    setBusy(true);
    setActionError(null);
    try {
      const saved = await createProgram(shopId, opened.name, opened.content, "copied from a PC folder");
      setCloud({ kind: "added", programId: saved.program.id, rev: saved.rev, notices: saved.notices });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        try {
          const hits = await listPrograms(shopId, opened.name);
          const existing = hits.find((p) => p.name.toLowerCase() === opened.name.toLowerCase());
          if (existing) {
            setCloud({ kind: "exists", existing, error: message(err) });
            return;
          }
        } catch {
          /* fall through to the plain error */
        }
      }
      setActionError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const addAsRevision = async () => {
    if (!opened || cloud?.kind !== "exists") return;
    setBusy(true);
    setActionError(null);
    try {
      const saved = await addRevision(shopId, cloud.existing.id, opened.content, "copied from a PC folder");
      setCloud({ kind: "added", programId: saved.program.id, rev: saved.rev, notices: saved.notices });
    } catch (err) {
      setActionError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const doRename = () => {
    if (!opened || renaming === null) return;
    const to = renaming.trim();
    if (!to || to === opened.name) {
      setRenaming(null);
      return;
    }
    void run(async () => {
      await renameLibraryEntry(shopId, hubId, mid, opened.path, to, slot);
      setOpened(null);
      setRenaming(null);
      setNotice(`Renamed ${opened.name} to ${to}.`);
    });
  };

  const doDelete = () => {
    if (!opened) return;
    void run(async () => {
      await deleteLibraryEntry(shopId, hubId, mid, opened.path, slot);
      setNotice(`Deleted ${opened.name}.`);
      setOpened(null);
      setConfirm(null);
    });
  };

  const doDeleteFolder = () =>
    void run(async () => {
      const gone = path.split("/").pop() ?? path;
      await deleteLibraryEntry(shopId, hubId, mid, path, slot);
      const gonePath = path;
      setHistory((h) => h.filter((x) => x !== gonePath && !x.startsWith(`${gonePath}/`)));
      setExpanded((prev) => new Set([...prev].filter((x) => x !== gonePath && !x.startsWith(`${gonePath}/`))));
      goNow(parentOf(gonePath), true);
      // After goNow(), which clears the notice of the folder it leaves.
      setNotice(`Deleted the empty folder ${gone}.`);
    }, [path, parentOf(path)]);

  /** The library folder is not on the Hub PC yet: make it (the Hub allows exactly this). */
  const createRoot = () =>
    void run(async () => {
      await makeLibraryFolder(shopId, hubId, mid, "", slot);
      setNotice("Created the folder.");
    }, null);

  const doNewFolder = () => {
    const name = (newFolder ?? "").trim();
    if (!name) {
      setNewFolder(null);
      return;
    }
    void run(async () => {
      await makeLibraryFolder(shopId, hubId, mid, joinRel(path, name), slot);
      setNewFolder(null);
      setNotice(`Created the folder ${name}.`);
    });
  };

  // ─── upload from this device ───
  const upload = async (ev: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(ev.target.files ?? []);
    ev.target.value = "";
    if (files.length === 0) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    const existing = new Map((listing?.entries ?? []).map((en) => [en.name.toLowerCase(), en]));
    const log: UploadLine[] = [];
    const ask: { name: string; content: string }[] = [];
    for (const f of files) {
      let content: string;
      try {
        content = await readUtf8File(f);
      } catch (err) {
        log.push({ name: f.name, ok: false, text: message(err) });
        continue;
      }
      const hit = existing.get(f.name.toLowerCase());
      if (hit?.is_dir) {
        log.push({ name: f.name, ok: false, text: "a folder with that name is already here" });
      } else if (hit) {
        ask.push({ name: hit.name, content });
      } else {
        try {
          await writeLibraryFile(shopId, hubId, mid, joinRel(path, f.name), content, false, slot);
          log.push({ name: f.name, ok: true, text: "saved" });
        } catch (err) {
          log.push({ name: f.name, ok: false, text: message(err) });
        }
      }
    }
    setUploadLog(log);
    setPending(ask);
    setBusy(false);
    invalidate([path]);
  };

  const answerOverwrite = async (yes: boolean) => {
    const [first, ...rest] = pending;
    if (!first) return;
    setPending(rest);
    if (!yes) {
      setUploadLog((l) => [...l, { name: first.name, ok: false, text: "left as it was" }]);
      return;
    }
    setBusy(true);
    try {
      await writeLibraryFile(shopId, hubId, mid, joinRel(path, first.name), first.content, true, slot);
      setUploadLog((l) => [...l, { name: first.name, ok: true, text: "replaced" }]);
    } catch (err) {
      setUploadLog((l) => [...l, { name: first.name, ok: false, text: message(err) }]);
    } finally {
      setBusy(false);
      invalidate([path]);
    }
  };

  // ─── edit in place, new file ───
  const startEdit = () => {
    if (!opened) return;
    const text = toLf(opened.content);
    setActionError(null);
    setNotice(null);
    setEdit({
      path: opened.path,
      dir: parentOf(opened.path),
      name: opened.name,
      text,
      original: text,
      sha: opened.sha256,
      eol: eolOf(opened.content),
    });
  };

  const startNewFile = () => {
    const name = (newFile ?? "").trim();
    if (!name) {
      setNewFile(null);
      return;
    }
    if (/[\\/]/.test(name)) {
      setActionError("A file name is one name, without folders.");
      return;
    }
    if (entries.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
      setActionError(`${name} is already in this folder. Open it from the list, or pick another name.`);
      return;
    }
    guard(() => {
      closeEditor();
      setOpened(null);
      setNewFile(null);
      setActionError(null);
      setNotice(null);
      setEdit({ path: null, dir: path, name, text: "", original: "", sha: null, eol: "\n" });
      setTimeout(showView, 0);
    });
  };

  const editContent = edit ? (edit.eol === "\n" ? edit.text : edit.text.replace(/\n/g, edit.eol)) : "";
  const editBytes = useMemo(() => byteLen(editContent), [editContent]);
  const tooBig = editBytes > MAX_PC_BYTES;

  /** Write the editor's text to `rel`. `stale` = first check that nobody changed the file on the Hub PC since it was read. */
  const doSave = async (rel: string, overwrite: boolean, stale: boolean) => {
    if (!edit) return;
    const e = edit;
    const content = e.eol === "\n" ? e.text : e.text.replace(/\n/g, e.eol);
    if (byteLen(content) > MAX_PC_BYTES) {
      setActionError(`${e.name} is ${sizeText(byteLen(content))} — the limit is 2 MB. Make it shorter before saving.`);
      return;
    }
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      if (stale && e.path !== null && e.sha !== null) {
        const fresh = await readLibraryFile(shopId, hubId, mid, e.path, slot);
        if (fresh.sha256 !== e.sha) {
          setStaleAsk(fresh);
          return;
        }
      }
      const r = await writeLibraryFile(shopId, hubId, mid, rel, content, overwrite, slot);
      const name = lastSeg(rel);
      setEdit({ path: rel, dir: parentOf(rel), name, text: e.text, original: e.text, sha: r.sha256, eol: e.eol });
      setOpened({ name, path: rel, size: r.size, sha256: r.sha256, content });
      setStaleAsk(null);
      setReplaceAsk(null);
      setSaveAs(null);
      setNotice(`Saved ${name}.`);
      invalidate([parentOf(rel)]);
    } catch (err) {
      const msg = message(err);
      if (!overwrite && /already in the library/.test(msg)) setReplaceAsk(rel);
      else setActionError(msg);
    } finally {
      setBusy(false);
    }
  };

  const saveNow = () => {
    if (!edit) return;
    void doSave(edit.path ?? joinRel(edit.dir, edit.name), edit.path !== null, edit.path !== null);
  };

  const doSaveAs = () => {
    if (!edit || saveAs === null) return;
    const name = saveAs.trim();
    if (!name) return;
    if (/[\\/]/.test(name)) {
      setActionError("A file name is one name, without folders.");
      return;
    }
    if (edit.path !== null && name.toLowerCase() === edit.name.toLowerCase()) {
      setSaveAs(null);
      saveNow();
      return;
    }
    // Already listed here: ask without sending a write the Hub would refuse.
    if (edit.dir === path && entries.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
      setReplaceAsk(joinRel(edit.dir, name));
      return;
    }
    void doSave(joinRel(edit.dir, name), false, false);
  };

  const reloadFromHub = () => {
    if (!edit || !staleAsk) return;
    const text = toLf(staleAsk.content);
    setEdit({ ...edit, text, original: text, sha: staleAsk.sha256, eol: eolOf(staleAsk.content) });
    setOpened(staleAsk);
    setStaleAsk(null);
    setNotice(`Reloaded ${staleAsk.name} from the Hub PC.`);
  };

  // ─── select, copy, cut, paste ───
  const toggleSelected = (name: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  const headOf = folderLabel ? `${machine.name} · ${folderLabel}` : machine.name;
  const takeSelection = (mode: "copy" | "cut") => {
    const items = (listing?.entries ?? [])
      .filter((x) => !x.is_dir && selected.has(x.name))
      .map((x) => ({ name: x.name, path: joinRel(path, x.name), size: x.size }));
    if (items.length === 0) return;
    onClip({ kind: "pc", mode, hubId, machineId: mid, slot, dir: path, head: headOf, rootName, items });
    setSelected(new Set());
    setPasteLog([]);
    setNotice(null);
    setActionError(null);
  };

  const paste = async () => {
    if (!clip || clip.items.length === 0) return;
    const c = clip;
    // Where it goes is fixed now: the person may walk to another folder while the last files are written.
    const destHub = hubId;
    const destMid = mid;
    const destSlot = slot;
    const destDir = path;
    const srcHere = c.kind === "pc" && c.hubId === destHub && c.machineId === destMid && sameSlot(c.slot, destSlot);
    const sameFolder = srcHere && c.dir.toLowerCase() === destDir.toLowerCase();
    setBusy(true);
    setActionError(null);
    setNotice(null);
    setPasteLog([]);
    const log: UploadLine[] = [];
    const push = (l: UploadLine) => {
      log.push(l);
      setPasteLog([...log]);
    };
    const done = new Set<string>();
    // Names already in the folder (as listed now, plus what this paste writes): a clash is found
    // here first, so the usual case asks without sending a write the Hub would refuse.
    const taken = new Set((destDir === path ? entries : []).map((x) => x.name.toLowerCase()));
    // One shape for both sources: a PC file is read through the Hub; a cloud program gives its
    // released revision (never a draft — this folder feeds a machine).
    const sources =
      c.kind === "pc"
        ? c.items.map((x) => ({
            name: x.name,
            path: x.path,
            size: x.size,
            refuse: null as string | null,
            read: async () => (await readLibraryFile(shopId, c.hubId, c.machineId, x.path, c.slot)).content,
          }))
        : c.items.map((x) => ({
            name: x.name,
            path: `cloud:${x.id}`,
            size: 0,
            refuse: null as string | null,
            // The release is looked up NOW, not when the program was copied: it may have been
            // released (or withdrawn) since.
            read: async () => {
              const now = await getProgram(shopId, x.id);
              if (now.released_rev === null) throw new NotReleased();
              return (await getRevision(shopId, x.id, now.released_rev)).content;
            },
          }));
    let left = sources.length;
    for (const it of sources) {
      left--;
      if (it.refuse) {
        push({ name: it.name, ok: false, text: it.refuse });
        continue;
      }
      if (it.size > MAX_PC_BYTES) {
        push({
          name: it.name,
          ok: false,
          text: `is ${sizeText(it.size)} — the limit is 2 MB. A file that large cannot be read through the app yet; copy it on the Hub PC itself.`,
        });
        continue;
      }
      if (c.mode === "cut" && sameFolder) {
        push({ name: it.name, ok: true, text: "is already in this folder — nothing to do" });
        done.add(it.path);
        continue;
      }
      let content: string;
      try {
        content = await it.read();
      } catch (err) {
        if (err instanceof NotReleased) {
          push({
            name: it.name,
            ok: false,
            text: "is not released — only a released revision goes into a machine's folder. Release it in the cloud library first.",
          });
          continue;
        }
        push({ name: it.name, ok: false, text: `could not be read: ${message(err)}` });
        continue;
      }
      let destName = it.name;
      let overwrite = false;
      let answer: ClashAnswer | null = null;
      let n = 0;
      let outcome: string | null = null;
      for (;;) {
        try {
          if (!overwrite && taken.has(destName.toLowerCase())) throw new Error(`${destName} is already in the library`);
          await writeLibraryFile(shopId, destHub, destMid, joinRel(destDir, destName), content, overwrite, destSlot);
          taken.add(destName.toLowerCase());
          outcome = overwrite
            ? "replaced"
            : destName !== it.name
              ? `kept both, saved as ${destName}`
              : c.mode === "cut" && c.kind === "pc"
                ? "moved"
                : c.kind === "cloud"
                  ? "copied (the program stays in the cloud library)"
                  : "copied";
          break;
        } catch (err) {
          const msg = message(err);
          if (!/already in the library/.test(msg)) {
            push({ name: it.name, ok: false, text: msg });
            break;
          }
          if (answer === null) {
            const clash = destName;
            answer = await new Promise<ClashAnswer>((resolve) =>
              setPasteAsk({
                name: clash,
                self: sameFolder,
                more: left,
                answer: (a) => {
                  setPasteAsk(null);
                  resolve(a);
                },
              }),
            );
          }
          if (answer === "skip") {
            push({ name: it.name, ok: false, text: "skipped — left as it was" });
            break;
          }
          if (answer === "replace") {
            overwrite = true;
            continue;
          }
          n++;
          if (n > 99) {
            push({ name: it.name, ok: false, text: "too many copies of this name already" });
            break;
          }
          destName = copyName(it.name, n);
        }
      }
      if (outcome === null) continue;
      // A cut removes the original only after its copy is safely written, and never the file it just wrote.
      const wrote = joinRel(destDir, destName).toLowerCase();
      const same = srcHere && it.path.toLowerCase() === wrote;
      if (c.kind === "pc" && c.mode === "cut" && !same) {
        try {
          await deleteLibraryEntry(shopId, c.hubId, c.machineId, it.path, c.slot);
        } catch (err) {
          push({ name: it.name, ok: false, text: `was copied, but the original could not be deleted: ${message(err)}` });
          continue;
        }
      }
      done.add(it.path);
      push({ name: it.name, ok: true, text: outcome });
    }
    // A cut that moved its files has nothing left to paste; a copy can be pasted again.
    if (c.kind === "pc" && c.mode === "cut") {
      const rest = c.items.filter((x) => !done.has(x.path));
      onClip(rest.length > 0 ? { ...c, items: rest } : null);
    } else if (c.kind === "cloud" && c.mode === "cut") {
      const rest = c.items.filter((x) => !done.has(`cloud:${x.id}`));
      onClip(rest.length > 0 ? { ...c, items: rest } : null);
    }
    // Both folders' listings: where the files went, and (when it is the same machine) where they left.
    invalidate(srcHere && c.kind === "pc" ? [destDir, c.dir] : [destDir]);
    setBusy(false);
  };

  // ─── rename the folder on screen ───
  const doRenameFolder = () => {
    const to = (renamingFolder ?? "").trim();
    const old = path;
    if (!to || to === lastSeg(old)) {
      setRenamingFolder(null);
      return;
    }
    if (/[\\/]/.test(to)) {
      setActionError("A folder name is one name, without folders.");
      return;
    }
    void run(async () => {
      await renameLibraryEntry(shopId, hubId, mid, old, to, slot);
      const np = joinRel(parentOf(old), to);
      const remap = (x: string) => (x === old ? np : x.startsWith(`${old}/`) ? np + x.slice(old.length) : x);
      setHistory((h) => h.map(remap));
      setExpanded((prev) => new Set([...prev].map(remap)));
      // Files waiting to be pasted from inside it are now at the new path.
      if (clip && clip.kind === "pc" && clip.hubId === hubId && clip.machineId === mid && sameSlot(clip.slot, slot)) {
        onClip({ ...clip, dir: remap(clip.dir), items: clip.items.map((x) => ({ ...x, path: remap(x.path) })) });
      }
      goNow(np, true);
      setNotice(`Renamed the folder ${lastSeg(old)} to ${to}.`);
    }, null);
  };

  // ─── render ───
  const crumbs = path ? path.split("/") : [];
  const entries = listing?.entries ?? [];
  const folderCount = entries.filter((e) => e.is_dir).length;
  const fileCount = entries.length - folderCount;
  const selectedFiles = entries.filter((e) => !e.is_dir && selected.has(e.name));
  const allSelected = fileCount > 0 && selectedFiles.length === fileCount;
  const ticks = manage && may;
  const here = hubDisplayPath(root, path);
  const sendLabel = `Send to ${machine.name}`;
  const openedPath = opened?.path ?? bigFile?.path ?? null;

  // From 1536 px the opened (or edited) program sits in a third column beside the
  // list, as in a desktop file explorer, instead of under it (owner, 2026-11-24, 27").
  const side = manage && (opened !== null || bigFile !== null || (may && edit !== null));
  const inExplorer = treeTarget !== undefined;
  const tree = (
    <PcFolderTree
      rootName={rootName}
      label={`${headOf} folders`}
      captioned={!inExplorer}
      slots={slots}
      expanded={expanded}
      selected={path}
      onToggle={toggleFolder}
      onSelect={chooseInTree}
    />
  );
  return (
    <div
      className={
        !manage
          ? "space-y-3"
          : inExplorer
            ? `space-y-3 ${side ? "2xl:grid 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] 2xl:gap-4 2xl:space-y-0" : ""}`
            : `space-y-3 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-4 lg:space-y-0 xl:grid-cols-[17rem_minmax(0,1fr)] ${
                side ? "2xl:grid-cols-[15rem_minmax(0,3fr)_minmax(0,2fr)]" : ""
              }`
      }
    >
      {inExplorer && treeTarget && !olderHub && createPortal(tree, treeTarget)}
      {!inExplorer && (
      <div className={`min-w-0 space-y-2 ${manage ? "lg:row-span-2" : ""}`}>
        <button
          type="button"
          className={`${btn} flex w-full items-center justify-between gap-2 text-left ${manage ? "lg:hidden" : ""}`}
          aria-expanded={treeOpen}
          aria-controls={`${uid}-tree`}
          onClick={() => setTreeOpen((o) => !o)}
        >
          <span>Folder tree</span>
          <span className="text-xs text-muted">{treeOpen ? "Hide" : "Show"}</span>
        </button>
        <div
          id={`${uid}-tree`}
          className={`${olderHub ? "hidden" : treeOpen ? "block" : manage ? "hidden lg:block" : "hidden"} max-h-[50vh] overflow-auto rounded-lg border border-edge bg-card p-2 ${
            manage ? "lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)]" : ""
          }`}
        >
          {tree}
        </div>
      </div>
      )}

      <div className="min-w-0 space-y-3">
        <div className="rounded-lg border border-edge bg-field p-3">
          <p className="text-xs uppercase tracking-wide text-muted">Folder on the Hub PC</p>
          <div className="flex items-center gap-2">
            <p ref={pathText} title={here} className="min-w-0 flex-1 truncate font-mono text-sm">
              {here}
            </p>
            <button type="button" className={`${btn} shrink-0`} onClick={() => void copyPath()}>
              {copied === "copied" ? "Copied" : copied === "selected" ? "Selected, press Ctrl+C" : "Copy path"}
            </button>
          </div>
          <nav aria-label="Folder path" className="mt-2 flex flex-wrap items-center gap-x-1 text-sm">
            <button type="button" className={`${TOUCH} break-all px-2 font-medium underline`} onClick={() => go("")}>
              {rootName}
            </button>
            {crumbs.map((c, i) => (
              <span key={i} className="flex items-center gap-1">
                <span className="text-muted">/</span>
                <button
                  type="button"
                  className={`${TOUCH} break-all px-1 underline`}
                  onClick={() => go(crumbs.slice(0, i + 1).join("/"))}
                >
                  {c}
                </button>
              </span>
            ))}
          </nav>
        </div>

        <div className="flex flex-wrap gap-2 mouse:gap-1.5">
          <button type="button" className={btn} disabled={history.length === 0} onClick={goBack}>
            Back
          </button>
          <button type="button" className={btn} disabled={path === ""} onClick={() => go(parentOf(path))}>
            Up
          </button>
          <button type="button" className={btn} disabled={loading} onClick={() => invalidate()}>
            Refresh
          </button>
          {may && purpose !== "file" && (
            <button type="button" className={btn} disabled={busy} onClick={() => setNewFolder("")}>
              New folder
            </button>
          )}
          {may && manage && (
            <>
              <button
                type="button"
                className={btn}
                disabled={busy}
                aria-label="Upload from this device"
                title="Upload files from this device into this folder"
                onClick={() => fileInput.current?.click()}
              >
                Upload
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                className="hidden"
                aria-label="Program files to put in this folder"
                onChange={(e) => void upload(e)}
              />
              <button type="button" className={btn} disabled={busy || missing} onClick={() => setNewFile("")}>
                New file
              </button>
              <button type="button" className={btn} disabled={busy || selectedFiles.length === 0} onClick={() => takeSelection("copy")}>
                Copy
              </button>
              <button type="button" className={btn} disabled={busy || selectedFiles.length === 0} onClick={() => takeSelection("cut")}>
                Cut
              </button>
              <button
                type="button"
                className={btn}
                disabled={busy || !clip || clip.items.length === 0 || missing || loading}
                onClick={() => void paste()}
              >
                Paste{clip && clip.items.length > 0 ? ` ${clip.items.length}` : ""}
              </button>
              {path !== "" && (
                <button type="button" className={btn} disabled={busy || edit !== null} onClick={() => setRenamingFolder(lastSeg(path))}>
                  Rename folder
                </button>
              )}
            </>
          )}
          {purpose === "folder" && !olderHub && (
            <button type="button" className={okBtn} onClick={() => onPickFolder?.(pick(path, crumbs[crumbs.length - 1] ?? ""))}>
              Use this folder
            </button>
          )}
        </div>

        {newFolder !== null && (
          <div className="space-y-2 rounded-lg border border-edge bg-field p-3">
            <label className={label} htmlFor={`${uid}-new-folder`}>
              New folder in {path || rootName}
            </label>
            <input
              id={`${uid}-new-folder`}
              className={field}
              value={newFolder}
              autoFocus
              maxLength={120}
              placeholder="Folder name"
              onChange={(e) => setNewFolder(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") doNewFolder();
              }}
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={okBtn} disabled={busy || !newFolder.trim()} onClick={doNewFolder}>
                Create folder
              </button>
              <button type="button" className={btn} onClick={() => setNewFolder(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {newFile !== null && (
          <div className="space-y-2 rounded-lg border border-edge bg-field p-3">
            <label className={label} htmlFor={`${uid}-new-file`}>
              New file in {path || rootName}
            </label>
            <input
              id={`${uid}-new-file`}
              className={field}
              value={newFile}
              autoFocus
              maxLength={120}
              placeholder="File name, e.g. O1234.NC"
              onChange={(e) => setNewFile(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") startNewFile();
              }}
            />
            <p className="text-xs text-muted">Nothing is written to the Hub PC until you press Save.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={okBtn} disabled={busy || !newFile.trim()} onClick={startNewFile}>
                Open the editor
              </button>
              <button type="button" className={btn} onClick={() => setNewFile(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {renamingFolder !== null && (
          <div className="space-y-2 rounded-lg border border-edge bg-field p-3">
            <label className={label} htmlFor={`${uid}-rename-folder`}>
              New name for the folder {lastSeg(path)}
            </label>
            <input
              id={`${uid}-rename-folder`}
              className={field}
              value={renamingFolder}
              autoFocus
              maxLength={120}
              onChange={(e) => setRenamingFolder(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") doRenameFolder();
              }}
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={okBtn} disabled={busy || !renamingFolder.trim()} onClick={doRenameFolder}>
                Rename the folder
              </button>
              <button type="button" className={btn} onClick={() => setRenamingFolder(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {leave && dirty && edit && (
          <div role="alert" className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
            <p>
              Discard your changes to <span className="font-mono font-medium">{edit.name}</span>?
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={dangerBtn}
                onClick={() => {
                  const run = leave;
                  closeEditor();
                  run();
                }}
              >
                Discard
              </button>
              <button type="button" className={btn} onClick={() => setLeave(null)}>
                Keep editing
              </button>
            </div>
          </div>
        )}

        {manage && may && clip && clip.items.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-edge bg-field px-3 py-1 text-sm">
            <p role="status">
              {clip.items.length} {clip.items.length === 1 ? "file" : "files"} ready to paste ({clip.mode === "cut" ? "cut" : "copied"} from{" "}
              <span className="font-mono">{clipFrom(clip)}</span>)
            </p>
            <button type="button" className={`${TOUCH} px-2 font-medium text-accent-dim underline`} disabled={busy} onClick={() => onClip(null)}>
              Clear
            </button>
          </div>
        )}

        {pasteAsk && (
          <div role="alert" className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
            <p>
              <span className="font-mono font-medium">{pasteAsk.name}</span> is already in this folder.
              {pasteAsk.self ? " This is the same file." : " What should happen to the one being pasted?"}
            </p>
            <div className="flex flex-wrap gap-2">
              {!pasteAsk.self && (
                <button type="button" className={dangerBtn} onClick={() => pasteAsk.answer("replace")}>
                  Replace
                </button>
              )}
              <button type="button" className={btn} onClick={() => pasteAsk.answer("skip")}>
                Skip
              </button>
              <button type="button" className={btn} onClick={() => pasteAsk.answer("both")}>
                Keep both
              </button>
            </div>
            {pasteAsk.more > 0 && <p className="text-xs text-muted">{pasteAsk.more} more to paste after this.</p>}
          </div>
        )}

        {pasteLog.length > 0 && (
          <ul aria-label="Paste result" className="space-y-1 text-sm">
            {pasteLog.map((u, i) => (
              <li key={`${u.name}-${i}`}>
                <span className="font-mono">{u.name}</span>{" "}
                <span className={u.ok ? "text-accent-dim" : "text-danger"}>— {u.text}</span>
              </li>
            ))}
          </ul>
        )}

        {pending.length > 0 && (
          <div role="alert" className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
            <p>
              <span className="font-mono font-medium">{pending[0].name}</span> is already in this folder. Replace it with the
              file from this device?
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={dangerBtn} disabled={busy} onClick={() => void answerOverwrite(true)}>
                Yes, replace {pending[0].name}
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => void answerOverwrite(false)}>
                No, keep the old one
              </button>
            </div>
            {pending.length > 1 && <p className="text-xs text-muted">{pending.length - 1} more to ask about after this.</p>}
          </div>
        )}

        {uploadLog.length > 0 && (
          <ul className="space-y-1 text-sm">
            {uploadLog.map((u, i) => (
              <li key={`${u.name}-${i}`}>
                <span className="font-mono">{u.name}</span>{" "}
                <span className={u.ok ? "text-accent-dim" : "text-danger"}>— {u.text}</span>
              </li>
            ))}
          </ul>
        )}

        {olderHub && (
          <p role="status" className="rounded-lg border border-warn bg-field p-3 text-sm">
            This Hub is older and cannot show this login's own folder — update the Hub to browse it here.
          </p>
        )}

        {notice && <p className="text-sm">{notice}</p>}
        {actionError && (
          <p role="alert" className="text-sm text-danger">
            {actionError}
          </p>
        )}

        {error && (
          <div>
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
            {path !== "" && (
              <button type="button" className={`${btn} mt-2`} onClick={() => go("")}>
                Back to the top folder
              </button>
            )}
          </div>
        )}

        {!error && missing && (
          <div className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
            <p>
              The folder <span className="break-all font-mono">{root}</span> is not on the Hub PC yet.
            </p>
            {may ? (
              <button type="button" className={okBtn} disabled={busy} onClick={createRoot}>
                Create the folder
              </button>
            ) : (
              <p className="text-muted">An owner or programmer can create it from Library.</p>
            )}
          </div>
        )}

        {!error && !missing && !olderHub && (
          <div className="rounded-lg border border-edge bg-card">
            {loading && !listing && <p className="p-3 text-sm text-muted">Loading…</p>}
            {ticks && fileCount > 0 && (
              <label className="flex min-h-[44px] mouse:min-h-8 cursor-pointer items-center gap-3 border-b border-edge px-3 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-accent mouse:h-4 mouse:w-4"
                  aria-label="Select all files"
                  checked={allSelected}
                  onChange={() => setSelected(allSelected ? new Set() : new Set(entries.filter((x) => !x.is_dir).map((x) => x.name)))}
                />
                <span>Select all files</span>
                {selectedFiles.length > 0 && <span className="text-muted">· {selectedFiles.length} selected</span>}
              </label>
            )}
            {manage && entries.length > 0 && (
              <div
                aria-hidden
                className={`hidden border-b border-edge px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted ${ticks ? "lg:pl-[3.5rem] mouse:lg:pl-12" : ""} ${COLUMNS}`}
              >
                <span>Name</span>
                <span className="text-right">Size</span>
                <span>Modified</span>
                <span />
              </div>
            )}
            {listing && entries.length === 0 && <p className="p-3 text-sm text-muted">This folder is empty.</p>}
            <ul>
              {entries.map((e) => {
                const isFileDisabled = purpose === "folder";
                const isOpen = !e.is_dir && openedPath === joinRel(path, e.name);
                return (
                  <li key={e.name} className="border-b border-edge last:border-b-0">
                    <div className="flex items-center">
                    {ticks &&
                      (e.is_dir ? (
                        <span className="w-11 shrink-0 mouse:w-9" aria-hidden />
                      ) : (
                        <label className="flex min-h-[44px] w-11 shrink-0 cursor-pointer items-center justify-center mouse:min-h-8 mouse:w-9">
                          <input
                            type="checkbox"
                            className="h-5 w-5 accent-accent mouse:h-4 mouse:w-4"
                            aria-label={`Select ${e.name}`}
                            checked={selected.has(e.name)}
                            onChange={() => toggleSelected(e.name)}
                          />
                        </label>
                      ))}
                    <button
                      type="button"
                      disabled={!e.is_dir && isFileDisabled}
                      aria-current={isOpen ? "true" : undefined}
                      className={`${TOUCH} flex min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2 text-left hover:text-accent mouse:py-1 disabled:text-muted disabled:hover:text-muted ${
                        manage ? COLUMNS : ""
                      } ${isOpen ? "bg-field" : ""}`}
                      onClick={() => (e.is_dir ? go(joinRel(path, e.name)) : void openFile(e))}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        {e.is_dir ? <FolderIcon className="text-accent" /> : <FileIcon className="text-muted" />}
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-x-2">
                            <span className="break-all font-mono text-sm font-medium">{e.name}</span>
                            {!e.is_dir && isNcName(e.name) && (
                              <span
                                title="NC program"
                                className="rounded border border-accent px-1 text-[10px] font-semibold leading-4 text-accent"
                              >
                                NC
                              </span>
                            )}
                          </span>
                          <span className={`block text-xs text-muted ${manage ? "lg:hidden" : ""}`}>
                            {e.is_dir ? "Folder" : sizeText(e.size)} · {modifiedText(e.modified_ms)}
                          </span>
                        </span>
                      </span>
                      {manage && (
                        <>
                          <span className="hidden text-right text-xs text-muted lg:block">{e.is_dir ? "—" : sizeText(e.size)}</span>
                          <span className="hidden text-xs text-muted lg:block">{modifiedText(e.modified_ms)}</span>
                        </>
                      )}
                      <span className="shrink-0 text-xs text-muted lg:text-right">
                        {e.is_dir ? "Open" : openingName === e.name ? "Opening…" : purpose === "file" ? "Choose" : "View"}
                      </span>
                    </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {listing && (
              <p className="border-t border-edge px-3 py-2 text-xs text-muted">
                {fileCount} {fileCount === 1 ? "file" : "files"}, {folderCount} {folderCount === 1 ? "folder" : "folders"}
              </p>
            )}
          </div>
        )}

        {manage && may && path !== "" && listing && entries.length === 0 && !error && !missing && (
          <div>
            {confirm === "delete-folder" ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={dangerBtn} disabled={busy} onClick={doDeleteFolder}>
                  Yes, delete {crumbs[crumbs.length - 1]}
                </button>
                <button type="button" className={btn} onClick={() => setConfirm(null)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className={btn} onClick={() => setConfirm("delete-folder")}>
                Delete this empty folder
              </button>
            )}
          </div>
        )}

      </div>

      <div
        ref={viewRef}
        className={`min-w-0 scroll-mt-4 space-y-3 ${
          !manage
            ? ""
            : inExplorer
              ? "2xl:sticky 2xl:top-4 2xl:col-start-2 2xl:row-start-1 2xl:self-start"
              : "lg:col-start-2 2xl:sticky 2xl:top-4 2xl:col-start-3 2xl:row-start-1 2xl:self-start"
        }`}
      >

        {manage && may && edit && (
          <section aria-label={`Editing ${edit.name}`} className="space-y-3 rounded-xl border border-edge bg-card p-4">
            <div>
              <h3 className="break-all font-mono text-base font-semibold">
                {edit.path === null ? "New file: " : "Editing "}
                {edit.name}
              </h3>
              <p className="break-all text-xs text-muted">
                in {hubDisplayPath(root, edit.dir)} · {edit.text === "" ? "empty" : `${edit.text.split("\n").length - (edit.text.endsWith("\n") ? 1 : 0)} lines`} · {sizeText(editBytes)}
                {dirty ? " · not saved yet" : ""}
              </p>
            </div>

            <textarea
              aria-label={`Program text of ${edit.name}`}
              className="block h-[60vh] min-h-[16rem] w-full resize-y whitespace-pre rounded-lg border border-edge bg-field p-3 font-mono text-base leading-6 outline-none focus:border-accent"
              wrap="off"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              value={edit.text}
              onChange={(ev) => {
                const text = ev.target.value;
                setEdit((cur) => (cur ? { ...cur, text } : cur));
                setNotice(null);
              }}
              onKeyDown={(ev) => {
                if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
                  ev.preventDefault();
                  if (!busy && !tooBig && (dirty || edit.path === null)) saveNow();
                }
              }}
            />
            {tooBig && (
              <p role="alert" className="text-sm text-danger">
                This program is {sizeText(editBytes)} — the limit is 2 MB. Make it shorter before saving.
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={okBtn}
                disabled={busy || tooBig || (edit.path === null ? edit.text === "" : !dirty)}
                onClick={saveNow}
              >
                {busy ? "Working…" : "Save"}
              </button>
              <button type="button" className={btn} disabled={busy || tooBig} onClick={() => setSaveAs(edit.name)}>
                Save as…
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => guard(closeEditor)}>
                {dirty ? "Cancel" : "Close"}
              </button>
            </div>

            {saveAs !== null && (
              <div className="space-y-2 rounded-lg border border-edge bg-field p-3">
                <label className={label} htmlFor={`${uid}-save-as`}>
                  Save as, in {edit.dir || rootName}
                </label>
                <input
                  id={`${uid}-save-as`}
                  className={field}
                  value={saveAs}
                  autoFocus
                  maxLength={120}
                  onChange={(ev) => setSaveAs(ev.target.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter") doSaveAs();
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={okBtn} disabled={busy || !saveAs.trim()} onClick={doSaveAs}>
                    Save under this name
                  </button>
                  <button type="button" className={btn} onClick={() => setSaveAs(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {replaceAsk !== null && (
              <div role="alert" className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
                <p>
                  <span className="font-mono font-medium">{lastSeg(replaceAsk)}</span> is already in the library. Replace it with this text?
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={dangerBtn} disabled={busy} onClick={() => void doSave(replaceAsk, true, false)}>
                    Replace
                  </button>
                  <button type="button" className={btn} onClick={() => setReplaceAsk(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {staleAsk && (
              <div role="alert" className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
                <p>
                  <span className="font-mono font-medium">{edit.name}</span> changed on the Hub PC since you opened it.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={dangerBtn}
                    disabled={busy}
                    onClick={() => edit.path !== null && void doSave(edit.path, true, false)}
                  >
                    Overwrite
                  </button>
                  <button type="button" className={btn} disabled={busy} onClick={reloadFromHub}>
                    Reload
                  </button>
                  <button type="button" className={btn} onClick={() => setStaleAsk(null)}>
                    Cancel
                  </button>
                </div>
                <p className="text-xs text-muted">Overwrite saves your text over theirs. Reload shows what is on the Hub PC now and drops your changes.</p>
              </div>
            )}
          </section>
        )}

        {manage && bigFile && !edit && (
          <section aria-label={`Large file ${bigFile.name}`} className="space-y-3 rounded-xl border border-edge bg-card p-4">
            <div>
              <h3 className="break-all font-mono text-base font-semibold">{bigFile.name}</h3>
              <p className="break-all text-xs text-muted">
                {sizeText(bigFile.size)} · in {hubDisplayPath(root, bigFile.path.includes("/") ? bigFile.path.slice(0, bigFile.path.lastIndexOf("/")) : "")}
              </p>
            </div>
            <p className="text-sm">
              Over 2 MB, so it is not shown or edited here — the Hub sends it from its own disk.
              {!kindFtp && " A program this size is usually drip-fed: streamed as the control asks for it."}
            </p>
            <div className="flex flex-wrap gap-2">
              {!kindFtp && (
                <button type="button" className={okBtn} disabled={busy || !cloudMachine} onClick={() => void send("drip_feed")}>
                  {busy ? "Working…" : `Drip-feed to ${machine.name}`}
                </button>
              )}
              <button type="button" className={kindFtp ? okBtn : btn} disabled={busy || !cloudMachine} onClick={() => void send()}>
                {sendLabel}
              </button>
              <button type="button" className={btn} onClick={() => setBigFile(null)}>
                Close
              </button>
            </div>
            {!cloudMachine && (
              <p className="text-xs text-warn">
                {machine.name} has not shown up in the cloud's machine list yet, so it cannot be sent to from here. Check the
                Hub is online, then press Refresh.
              </p>
            )}
            {notice && <p className="text-sm">{notice}</p>}
          </section>
        )}

        {manage && opened && !edit && (
          <section className="space-y-3 rounded-xl border border-edge bg-card p-4">
            <div>
              <h3 className="break-all font-mono text-base font-semibold">{opened.name}</h3>
              <p className="break-all text-xs text-muted">
                {sizeText(opened.size)} · in {hubDisplayPath(root, opened.path.includes("/") ? opened.path.slice(0, opened.path.lastIndexOf("/")) : "")}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="button" className={okBtn} disabled={busy || !cloudMachine} onClick={() => void send()}>
                {busy ? "Working…" : sendLabel}
              </button>
              {!kindFtp && (
                <button
                  type="button"
                  className={btn}
                  disabled={busy || !cloudMachine}
                  title="Stream it line by line as the control asks for it — for a program bigger than the control's memory"
                  onClick={() => void send("drip_feed")}
                >
                  Drip-feed to {machine.name}
                </button>
              )}
              <button type="button" className={btn} onClick={() => downloadText(opened.name, opened.content)}>
                Download to this device
              </button>
              {may && (
                <>
                  <button type="button" className={btn} disabled={busy} onClick={startEdit}>
                    Edit
                  </button>
                  <button type="button" className={btn} disabled={busy} onClick={() => setRenaming(opened.name)}>
                    Rename
                  </button>
                  <button type="button" className={btn} disabled={busy} onClick={() => setConfirm("delete")}>
                    Delete
                  </button>
                </>
              )}
              {canAddToCloud && may && (
                <button type="button" className={btn} disabled={busy} onClick={() => void addToCloud()}>
                  Add to the cloud library
                </button>
              )}
              <button type="button" className={btn} onClick={() => setOpened(null)}>
                Close
              </button>
            </div>

            {!cloudMachine && (
              <p className="text-xs text-warn">
                {machine.name} has not shown up in the cloud's machine list yet, so it cannot be sent to from here. Check the
                Hub is online, then press Refresh.
              </p>
            )}
            <p className="text-xs text-muted">
              {kindFtp
                ? "Ethernet (FTP): Send puts a copy in the CLOUD folder; read it at the control from the host's file list."
                : "Serial: READ must be pressed at the machine when the Hub says it is waiting."}
            </p>

            {renaming !== null && (
              <div className="space-y-2 rounded-lg border border-edge bg-field p-3">
                <label className={label} htmlFor={`${uid}-rename`}>
                  New name
                </label>
                <input
                  id={`${uid}-rename`}
                  className={field}
                  value={renaming}
                  autoFocus
                  maxLength={120}
                  onChange={(e) => setRenaming(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") doRename();
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={okBtn} disabled={busy || !renaming.trim()} onClick={doRename}>
                    Rename
                  </button>
                  <button type="button" className={btn} onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {confirm === "delete" && (
              <div role="alert" className="space-y-2 rounded-lg border border-danger bg-field p-3 text-sm">
                <p>Delete {opened.name} from the Hub PC? This cannot be undone.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={dangerBtn} disabled={busy} onClick={doDelete}>
                    Yes, delete {opened.name}
                  </button>
                  <button type="button" className={btn} onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {cloud?.kind === "added" && (
              <div className="rounded-lg border border-edge bg-field p-3 text-sm">
                <p className="text-accent-dim">
                  Added to the cloud library as revision {cloud.rev} (a draft; a programmer approves and releases it).
                </p>
                {cloud.notices.map((n) => (
                  <p key={n} className="text-warn">
                    {n}
                  </p>
                ))}
                {onOpenInCloud && (
                  <button type="button" className={`${btn} mt-2`} onClick={() => onOpenInCloud(cloud.programId)}>
                    Open it in the cloud library
                  </button>
                )}
              </div>
            )}
            {cloud?.kind === "exists" && (
              <div className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
                <p>{cloud.error}</p>
                <button type="button" className={btn} disabled={busy} onClick={() => void addAsRevision()}>
                  Add as revision {cloud.existing.latest_rev + 1} of {cloud.existing.name}
                </button>
              </div>
            )}

            <NumberedText text={opened.content} tall />
          </section>
        )}
      </div>
    </div>
  );
}
