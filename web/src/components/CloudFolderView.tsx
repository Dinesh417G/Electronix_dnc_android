// The cloud library as folders (owner's choice 2026-11-23: real cloud folders), shown in the
// Library explorer beside the machines' PC folders with the same tree, toolbar and table.
//
// Folders are the server's (ex-api library folders, migration 11): "/"-separated paths,
// "" = the top; names stay unique in the whole shop, folders or not; a folder is deleted
// only when empty. Programs keep their revisions, approval and release — opening one shows
// CloudProgramView (beside the list from 1536 px, in place of it below that).
//
// Copy / Cut / Paste (the explorer keeps one clipboard for every location):
//   cloud -> cloud  Cut moves the program to this folder; Copy makes a new program from the
//                   latest revision, named "X (copy).NC" (names are unique shop-wide);
//   PC    -> cloud  each file becomes a new program here (a draft, revision 1); a name that
//                   is taken asks: add as the next revision of that program, keep both, or
//                   skip. A cut deletes the PC file only after the cloud has it.
// Nothing uses window.confirm: every question is asked in the page.

import { ChangeEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ApiError,
  CloudFolderListing,
  Program,
  Role,
  addRevision,
  createProgram,
  deleteCloudFolder,
  getRevision,
  listCloudFolder,
  listPrograms,
  makeCloudFolder,
  moveProgram,
  renameCloudFolder,
} from "../lib/api";
import { LibraryMode, deleteLibraryEntry, readLibraryFile } from "../lib/hubApi";
import { MAX_PROGRAM_BYTES, findByName, readProgramFile } from "../lib/programFiles";
import { field, label, secondaryButton } from "../ui";
import CloudProgramView, { Badge } from "./CloudProgramView";
import { Clipboard, MAX_PC_BYTES, clipFrom, copyName, joinRel, sizeText } from "./PcFolderBrowser";
import PcFolderTree, { FileIcon, FolderIcon, Slot, chainOf, parentOf } from "./PcFolderTree";

const TOUCH = "min-h-[44px] mouse:min-h-8";
const btn = `${secondaryButton} ${TOUCH}`;
const okBtn = `${TOUCH} rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-dim disabled:opacity-50 mouse:py-1`;
const dangerBtn = `${TOUCH} rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 mouse:py-1`;
/** Name, O-no, part, latest revision, release, updated — a table from 1024 px. */
const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(0,1.3fr)_4.5rem_minmax(0,1fr)_3rem_7.5rem_6.5rem] lg:items-center lg:gap-3";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const lastSeg = (p: string) => p.split("/").pop() ?? p;
const day = (unix: number) => new Date(unix * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

interface CloudSlot {
  listing: CloudFolderListing | null;
  error: string | null;
  loading: boolean;
  stale: boolean;
}

/** One listing per cloud folder on screen (the open one and the tree's expanded ones). */
function useCloudFolders(shopId: number, wanted: string[]) {
  const [slots, setSlots] = useState<Record<string, CloudSlot>>({});
  const gen = useRef(0);
  const inflight = useRef(new Set<string>());
  const key = wanted.join("\n");
  useEffect(() => {
    for (const p of wanted) {
      const s = slots[p];
      if (s && (s.loading || !s.stale)) continue;
      if (inflight.current.has(p)) continue;
      inflight.current.add(p);
      const g = gen.current;
      setSlots((prev) => ({ ...prev, [p]: { listing: prev[p]?.listing ?? null, error: null, loading: true, stale: false } }));
      listCloudFolder(shopId, p).then(
        (l) => {
          if (g !== gen.current) return;
          inflight.current.delete(p);
          setSlots((prev) => ({ ...prev, [p]: { listing: l, error: null, loading: false, stale: false } }));
        },
        (e) => {
          if (g !== gen.current) return;
          inflight.current.delete(p);
          setSlots((prev) => ({
            ...prev,
            [p]: { listing: prev[p]?.listing ?? null, error: message(e), loading: false, stale: false },
          }));
        },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, key, shopId]);
  const invalidate = useCallback((paths?: string[]) => {
    gen.current++;
    inflight.current.clear();
    setSlots((prev) => {
      const next: Record<string, CloudSlot> = {};
      for (const [p, s] of Object.entries(prev)) {
        if (paths && !paths.includes(p)) next[p] = s.loading ? { ...s, loading: false, stale: true } : s;
        else if (s.listing) next[p] = { ...s, error: null, loading: false, stale: true };
      }
      return next;
    });
  }, []);
  return { slots, invalidate };
}

interface Line {
  name: string;
  ok: boolean;
  text: string;
}
type CloudClash = "revision" | "both" | "skip";
interface Ask {
  name: string;
  existing: Program | undefined;
  more: number;
  answer: (a: CloudClash) => void;
}
type UploadResult =
  | { file: string; ok: true; programId: number; rev: number; notices: string[] }
  | { file: string; ok: false; error: string; existing?: Program; content?: string };

export default function CloudFolderView({
  shopId,
  role,
  mode,
  clip,
  onClip,
  treeTarget,
  open,
}: {
  shopId: number;
  role: Role;
  mode: LibraryMode;
  clip: Clipboard | null;
  onClip: (c: Clipboard | null) => void;
  /** The explorer's place for this location's folder tree (null until it is on the page). */
  treeTarget: HTMLElement | null;
  /** Open this program (another screen saved it, or a PC file was just added to the cloud). */
  open: { id: number; nonce: number } | null;
}) {
  const uid = useId();
  const may = role === "owner" || role === "programmer";
  const [path, setPath] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([""]));
  const [programId, setProgramId] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Program[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploads, setUploads] = useState<UploadResult[]>([]);
  const [pasteLog, setPasteLog] = useState<Line[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setProgramId(open.id);
  }, [open]);

  const wanted = [path];
  for (const p of expanded) {
    if (p !== path && chainOf(p).slice(0, -1).every((a) => expanded.has(a))) wanted.push(p);
  }
  const { slots, invalidate } = useCloudFolders(shopId, wanted);
  const cur = slots[path];
  const listing = cur?.listing ?? null;
  const error = cur?.error ?? null;
  const loading = !cur || cur.loading;

  // The tree is the PC folders' tree, fed cloud folders in the Hub listing's shape.
  const treeSlots = useMemo(() => {
    const out: Record<string, Slot> = {};
    for (const [p, s] of Object.entries(slots)) {
      out[p] = {
        ...s,
        listing: s.listing
          ? {
              root: "",
              path: s.listing.path,
              entries: s.listing.folders.map((f) => ({ name: f.name, is_dir: true, size: 0, modified_ms: f.updated_at * 1000 })),
            }
          : null,
      };
    }
    return out;
  }, [slots]);

  // Search: the whole library, every folder (the server matches name, O-number and part name).
  const searching = q.trim() !== "";
  useEffect(() => {
    if (!searching) {
      setFound(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      listPrograms(shopId, q)
        .then((p) => live && setFound(p))
        .catch((e) => live && setActionError(message(e)));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [shopId, q, searching]);

  const goNow = (to: string, fromHistory = false) => {
    if (!fromHistory && to !== path) setHistory((h) => [...h.slice(-49), path]);
    setPath(to);
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const c of chainOf(to)) next.add(c);
      return next;
    });
    setSelected(new Set());
    setNewFolder(null);
    setRenamingFolder(null);
    setConfirmDelete(false);
    setPasteLog([]);
    setUploads([]);
    setNotice(null);
    setActionError(null);
    setQ("");
  };
  const goBack = () => {
    const prev = history[history.length - 1];
    if (prev === undefined) return;
    setHistory((h) => h.slice(0, -1));
    goNow(prev, true);
  };
  const toggleFolder = (p: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(p)) next.add(p);
      return next;
    });
  const chooseInTree = (p: string) => {
    if (p === path) setExpanded((prev) => new Set(prev).add(p));
    else goNow(p);
  };
  const openProgram = (id: number) => {
    setProgramId(id);
    if (!window.matchMedia?.("(min-width: 1536px)").matches)
      setTimeout(() => viewRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }), 0);
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await work();
    } catch (e) {
      setActionError(message(e));
    } finally {
      setBusy(false);
    }
  };

  // ─── folders ───
  const doNewFolder = () => {
    const name = (newFolder ?? "").trim();
    if (!name) return;
    if (/[\\/]/.test(name)) {
      setActionError("A folder name is one name, without folders.");
      return;
    }
    void run(async () => {
      await makeCloudFolder(shopId, joinRel(path, name));
      setNewFolder(null);
      setExpanded((prev) => new Set(prev).add(path));
      invalidate([path]);
      setNotice(`Made the folder ${name}.`);
    });
  };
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
      const r = await renameCloudFolder(shopId, old, to);
      const np = r.path || joinRel(parentOf(old), to);
      const remap = (x: string) => (x === old ? np : x.startsWith(`${old}/`) ? np + x.slice(old.length) : x);
      setHistory((h) => h.map(remap));
      setExpanded((prev) => new Set([...prev].map(remap)));
      if (clip && clip.kind === "cloud") onClip({ ...clip, dir: remap(clip.dir) });
      invalidate();
      goNow(np, true);
      setNotice(`Renamed the folder ${lastSeg(old)} to ${to}.`);
    });
  };
  const doDeleteFolder = () =>
    void run(async () => {
      const gone = path;
      await deleteCloudFolder(shopId, gone);
      setConfirmDelete(false);
      invalidate([parentOf(gone)]);
      goNow(parentOf(gone), true);
      setNotice(`Deleted the empty folder ${lastSeg(gone)}.`);
    });

  // ─── upload into this folder ───
  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const dest = path;
    setBusy(true);
    setUploads([]);
    const out: UploadResult[] = [];
    for (const f of files) {
      if (f.size > MAX_PROGRAM_BYTES) {
        out.push({
          file: f.name,
          ok: false,
          error: `${Math.ceil(f.size / 1024)} KB is over the ${MAX_PROGRAM_BYTES / 1024} KB limit — keep large drip-feed files in a PC folder for now`,
        });
        continue;
      }
      try {
        const content = await readProgramFile(f);
        try {
          const saved = await createProgram(shopId, f.name, content, "", "upload", dest);
          out.push({ file: f.name, ok: true, programId: saved.program.id, rev: saved.rev, notices: saved.notices });
        } catch (err) {
          const existing = err instanceof ApiError && err.status === 409 ? await findByName(shopId, f.name) : undefined;
          out.push({ file: f.name, ok: false, error: message(err), existing, content });
        }
      } catch (err) {
        out.push({ file: f.name, ok: false, error: message(err) });
      }
      setUploads([...out]);
    }
    setBusy(false);
    invalidate([dest]);
  };
  const addAsRevision = async (i: number) => {
    const r = uploads[i];
    if (r.ok || !r.existing || r.content === undefined) return;
    try {
      const saved = await addRevision(shopId, r.existing.id, r.content);
      setUploads((rs) =>
        rs.map((x, j) => (j === i ? { file: r.file, ok: true, programId: saved.program.id, rev: saved.rev, notices: saved.notices } : x)),
      );
      invalidate();
    } catch (err) {
      setUploads((rs) => rs.map((x, j) => (j === i ? { ...r, error: message(err), existing: undefined } : x)));
    }
  };

  // ─── copy / cut / paste ───
  const programs = searching ? (found ?? []) : (listing?.programs ?? []);
  const folders = searching ? [] : (listing?.folders ?? []);
  const take = (m: "copy" | "cut") => {
    const items = programs
      .filter((p) => selected.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, released_rev: p.released_rev, latest_rev: p.latest_rev }));
    if (items.length === 0) return;
    onClip({ kind: "cloud", mode: m, dir: path, items });
    setSelected(new Set());
    setPasteLog([]);
    setNotice(null);
  };

  const paste = async () => {
    if (!clip || clip.items.length === 0) return;
    const c = clip;
    const dest = path;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    setPasteLog([]);
    const log: Line[] = [];
    const push = (l: Line) => {
      log.push(l);
      setPasteLog([...log]);
    };
    const touched = new Set<string>([dest]);
    const done = new Set<string>();
    /** A new program named `name`, or "name (copy)" … — a free name is found first (names are
     *  unique in the whole library), so the usual case sends nothing the server would refuse. */
    const create = async (name: string, content: string, note: string, from = 0) => {
      for (let n = from; n <= 99; n++) {
        const tryName = n === 0 ? name : copyName(name, n);
        if (await findByName(shopId, tryName)) continue;
        const saved = await createProgram(shopId, tryName, content, note, "upload", dest);
        return { name: tryName, rev: saved.rev };
      }
      throw new Error("too many copies of this name already");
    };

    if (c.kind === "cloud") {
      for (const it of c.items) {
        try {
          if (c.mode === "cut") {
            if (c.dir === dest) {
              push({ name: it.name, ok: true, text: "is already in this folder — nothing to do" });
            } else {
              await moveProgram(shopId, it.id, dest);
              push({ name: it.name, ok: true, text: "moved here" });
              touched.add(c.dir);
            }
          } else {
            const content = (await getRevision(shopId, it.id, it.latest_rev)).content;
            const made = await create(it.name, content, `Copy of ${it.name} revision ${it.latest_rev}`, 1);
            push({ name: it.name, ok: true, text: `copied as ${made.name} (a new program, revision 1, a draft)` });
          }
          done.add(String(it.id));
        } catch (err) {
          push({ name: it.name, ok: false, text: message(err) });
        }
      }
    } else {
      let left = c.items.length;
      for (const it of c.items) {
        left--;
        if (it.size > MAX_PC_BYTES) {
          push({ name: it.name, ok: false, text: `is ${sizeText(it.size)} — the limit is 2 MB; keep it in a PC folder for now.` });
          continue;
        }
        let content: string;
        try {
          content = (await readLibraryFile(shopId, c.hubId, c.machineId, it.path, c.slot)).content;
        } catch (err) {
          push({ name: it.name, ok: false, text: `could not be read: ${message(err)}` });
          continue;
        }
        let outcome: string | null = null;
        // A name already in the library (any folder) is asked about before anything is written.
        const existing = await findByName(shopId, it.name).catch(() => undefined);
        if (!existing) {
          try {
            const saved = await createProgram(shopId, it.name, content, `From ${clipFrom(c)}`, "upload", dest);
            outcome = `added as a new program (revision ${saved.rev}, a draft)`;
          } catch (err) {
            push({ name: it.name, ok: false, text: message(err) });
            continue;
          }
        } else {
          const answer = await new Promise<CloudClash>((resolve) =>
            setAsk({
              name: it.name,
              existing,
              more: left,
              answer: (a) => {
                setAsk(null);
                resolve(a);
              },
            }),
          );
          try {
            if (answer === "skip") {
              push({ name: it.name, ok: false, text: "skipped — the cloud library was left as it was" });
              continue;
            }
            if (answer === "revision") {
              const saved = await addRevision(shopId, existing.id, content, `From ${clipFrom(c)}`);
              outcome = `added as revision ${saved.rev} of ${existing.name}${existing.folder ? ` (in ${existing.folder})` : ""}`;
              touched.add(existing.folder ?? "");
            } else {
              const made = await create(it.name, content, `From ${clipFrom(c)}`, 1);
              outcome = `kept both, saved as ${made.name}`;
            }
          } catch (e2) {
            push({ name: it.name, ok: false, text: message(e2) });
            continue;
          }
        }
        if (c.mode === "cut") {
          try {
            await deleteLibraryEntry(shopId, c.hubId, c.machineId, it.path, c.slot);
          } catch (err) {
            push({ name: it.name, ok: false, text: `${outcome}, but the PC file could not be deleted: ${message(err)}` });
            done.add(it.path);
            continue;
          }
          outcome += ", and removed from the PC folder";
        }
        done.add(it.path);
        push({ name: it.name, ok: true, text: outcome });
      }
    }
    if (c.mode === "cut") {
      const rest =
        c.kind === "cloud"
          ? { ...c, items: c.items.filter((x) => !done.has(String(x.id))) }
          : { ...c, items: c.items.filter((x) => !done.has(x.path)) };
      onClip(rest.items.length > 0 ? rest : null);
    }
    invalidate([...touched]);
    setBusy(false);
  };

  // ─── render ───
  const crumbs = path ? path.split("/") : [];
  const ticks = may && !searching;
  const allSelected = programs.length > 0 && programs.every((p) => selected.has(p.id));
  const selectedCount = programs.filter((p) => selected.has(p.id)).length;
  const missing = !loading && error !== null && /not found|404|no such|not there/i.test(error);

  const tree = (
    <PcFolderTree
      rootName="Top folder"
      label="Cloud library folders"
      captioned={false}
      slots={treeSlots}
      expanded={expanded}
      selected={path}
      onToggle={toggleFolder}
      onSelect={chooseInTree}
    />
  );

  const list = (
    <div className="min-w-0 space-y-3">
      <div className="rounded-lg border border-edge bg-field p-3">
        <p className="text-xs uppercase tracking-wide text-muted">Cloud library folder</p>
        <nav aria-label="Folder path" className="flex flex-wrap items-center gap-x-1 text-sm">
          <button type="button" className={`${TOUCH} px-1 font-medium underline`} onClick={() => goNow("")}>
            Cloud library
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              <span className="text-muted">/</span>
              <button type="button" className={`${TOUCH} break-all px-1 underline`} onClick={() => goNow(crumbs.slice(0, i + 1).join("/"))}>
                {c}
              </button>
            </span>
          ))}
        </nav>
      </div>

      <div className="flex flex-wrap items-center gap-2 mouse:gap-1.5">
        <button type="button" className={btn} disabled={history.length === 0} onClick={goBack}>
          Back
        </button>
        <button type="button" className={btn} disabled={path === ""} onClick={() => goNow(parentOf(path))}>
          Up
        </button>
        <button type="button" className={btn} disabled={loading} onClick={() => invalidate()}>
          Refresh
        </button>
        {may && (
          <>
            <button type="button" className={btn} disabled={busy} onClick={() => setNewFolder("")}>
              New folder
            </button>
            <button
              type="button"
              className={btn}
              disabled={busy}
              aria-label="Upload programs into this folder"
              title="Upload program files from this device into this folder"
              onClick={() => fileInput.current?.click()}
            >
              Upload
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              className="hidden"
              aria-label="Program files to add to this folder"
              onChange={(e) => void upload(e)}
            />
            <button type="button" className={btn} disabled={busy || selectedCount === 0} onClick={() => take("copy")}>
              Copy
            </button>
            <button type="button" className={btn} disabled={busy || selectedCount === 0} onClick={() => take("cut")}>
              Cut
            </button>
            <button type="button" className={btn} disabled={busy || !clip || clip.items.length === 0 || searching} onClick={() => void paste()}>
              Paste{clip && clip.items.length > 0 ? ` ${clip.items.length}` : ""}
            </button>
            {path !== "" && (
              <button type="button" className={btn} disabled={busy} onClick={() => setRenamingFolder(lastSeg(path))}>
                Rename folder
              </button>
            )}
          </>
        )}
        <input
          type="search"
          placeholder="Search all folders: O32, name or part"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className={`${field} min-w-[12rem] flex-1 sm:max-w-sm mouse:ml-auto`}
          aria-label="Search programs"
        />
      </div>

      {newFolder !== null && (
        <div className="space-y-2 rounded-lg border border-edge bg-field p-3">
          <label className={label} htmlFor={`${uid}-new-folder`}>
            New folder in {path || "Cloud library"}
          </label>
          <input
            id={`${uid}-new-folder`}
            className={field}
            value={newFolder}
            autoFocus
            maxLength={120}
            placeholder="Folder name"
            onChange={(e) => setNewFolder(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && doNewFolder()}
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
            onKeyDown={(e) => e.key === "Enter" && doRenameFolder()}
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

      {may && clip && clip.items.length > 0 && (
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

      {ask && (
        <div role="alert" className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
          <p>
            The cloud library already has a program called <span className="font-mono font-medium">{ask.existing?.name ?? ask.name}</span>
            {ask.existing?.folder ? (
              <>
                {" "}
                (in <span className="font-mono">{ask.existing.folder}</span>)
              </>
            ) : null}
            . Names are unique in the whole library. What should happen to the file being pasted?
          </p>
          <div className="flex flex-wrap gap-2">
            {ask.existing && (
              <button type="button" className={okBtn} onClick={() => ask.answer("revision")}>
                Add as revision {ask.existing.latest_rev + 1} of {ask.existing.name}
              </button>
            )}
            <button type="button" className={btn} onClick={() => ask.answer("both")}>
              Keep both
            </button>
            <button type="button" className={btn} onClick={() => ask.answer("skip")}>
              Skip
            </button>
          </div>
          {ask.more > 0 && <p className="text-xs text-muted">{ask.more} more to paste after this.</p>}
        </div>
      )}

      {pasteLog.length > 0 && (
        <ul aria-label="Paste result" className="space-y-1 text-sm">
          {pasteLog.map((u, i) => (
            <li key={`${u.name}-${i}`}>
              <span className="font-mono">{u.name}</span> <span className={u.ok ? "text-accent-dim" : "text-danger"}>— {u.text}</span>
            </li>
          ))}
        </ul>
      )}

      {uploads.length > 0 && (
        <ul aria-label="Upload result" className="space-y-2 text-sm">
          {uploads.map((r, i) => (
            <li key={`${r.file}-${i}`} className="rounded-lg border border-edge bg-field p-3">
              <span className="font-mono font-medium">{r.file}</span>
              {r.ok ? (
                <>
                  <span className="text-accent-dim"> — saved as revision {r.rev} (draft). </span>
                  <button type="button" className="underline" onClick={() => openProgram(r.programId)}>
                    Open
                  </button>
                  {r.notices.map((n) => (
                    <p key={n} className="mt-1 text-warn">
                      {n}
                    </p>
                  ))}
                </>
              ) : (
                <>
                  <p className="mt-1 text-danger">{r.error}</p>
                  {r.existing && (
                    <button type="button" className={`${btn} mt-2`} onClick={() => void addAsRevision(i)}>
                      Add as revision {r.existing.latest_rev + 1} of {r.existing.name}
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {notice && <p className="text-sm">{notice}</p>}
      {actionError && (
        <p role="alert" className="text-sm text-danger">
          {actionError}
        </p>
      )}
      {error && !searching && (
        <div>
          <p role="alert" className="text-sm text-danger">
            {missing ? `The folder ${path} is not in the cloud library any more.` : error}
          </p>
          {path !== "" && (
            <button type="button" className={`${btn} mt-2`} onClick={() => goNow("")}>
              Back to the top folder
            </button>
          )}
        </div>
      )}

      {(!error || searching) && (
        <div className="rounded-lg border border-edge bg-card">
          {!searching && loading && !listing && <p className="p-3 text-sm text-muted">Loading…</p>}
          {searching && found === null && <p className="p-3 text-sm text-muted">Searching…</p>}
          {ticks && programs.length > 0 && (
            <label className={`flex ${TOUCH} cursor-pointer items-center gap-3 border-b border-edge px-3 text-sm`}>
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-accent mouse:h-4 mouse:w-4"
                aria-label="Select all programs"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(programs.map((p) => p.id)))}
              />
              <span>Select all programs</span>
              {selectedCount > 0 && <span className="text-muted">· {selectedCount} selected</span>}
            </label>
          )}
          {(folders.length > 0 || programs.length > 0) && (
            <div
              aria-hidden
              className={`hidden border-b border-edge px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted ${
                ticks ? "lg:pl-[3.5rem] mouse:lg:pl-12" : ""
              } ${COLUMNS}`}
            >
              <span>Name</span>
              <span>O-no</span>
              <span>Part</span>
              <span>Rev</span>
              <span>Status</span>
              <span>Updated</span>
            </div>
          )}
          {searching && found !== null && found.length === 0 && <p className="p-3 text-sm text-muted">No program matches that search.</p>}
          {!searching && listing && folders.length === 0 && programs.length === 0 && (
            <p className="p-3 text-sm text-muted">{path ? "This folder is empty." : "No programs yet."}</p>
          )}
          <ul>
            {folders.map((f) => (
              <li key={`d-${f.path}`} className="flex items-center border-b border-edge">
                {ticks && <span className="w-11 shrink-0 mouse:w-9" aria-hidden />}
                <button
                  type="button"
                  className={`${TOUCH} flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left hover:text-accent mouse:py-1`}
                  onClick={() => goNow(f.path)}
                >
                  <FolderIcon className="text-accent" />
                  <span className="break-all font-mono text-sm font-medium">{f.name}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted">{day(f.updated_at)}</span>
                </button>
              </li>
            ))}
            {programs.map((p) => {
              const isOpen = programId === p.id;
              return (
                <li key={p.id} className="flex items-center border-b border-edge last:border-b-0">
                  {ticks && (
                    <label className={`flex ${TOUCH} w-11 shrink-0 cursor-pointer items-center justify-center mouse:w-9`}>
                      <input
                        type="checkbox"
                        className="h-5 w-5 accent-accent mouse:h-4 mouse:w-4"
                        aria-label={`Select ${p.name}`}
                        checked={selected.has(p.id)}
                        onChange={() =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (!next.delete(p.id)) next.add(p.id);
                            return next;
                          })
                        }
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    aria-current={isOpen ? "true" : undefined}
                    className={`${TOUCH} flex min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2 text-left hover:text-accent mouse:py-1 ${COLUMNS} ${
                      isOpen ? "bg-field" : ""
                    }`}
                    onClick={() => openProgram(p.id)}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <FileIcon className="text-muted" />
                      <span className="min-w-0 flex-1">
                        <span title={p.name} className="block break-all font-mono text-sm font-medium lg:truncate lg:break-normal">
                          {p.name}
                        </span>
                        {searching && <span className="block text-xs text-muted">in {p.folder ? p.folder : "Cloud library"}</span>}
                        <span className="block text-xs text-muted lg:hidden">
                          {[p.o_number && `O${p.o_number}`, p.comment, `r${p.latest_rev}`].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </span>
                    <span className="hidden font-mono text-xs lg:block">{p.o_number ? `O${p.o_number}` : "—"}</span>
                    <span className="hidden truncate text-xs text-muted lg:block">{p.comment || "—"}</span>
                    <span className="hidden text-xs lg:block">r{p.latest_rev}</span>
                    <span className="shrink-0 text-xs">
                      {p.released_rev ? <Badge tone="released">Released r{p.released_rev}</Badge> : <Badge tone="muted">Not released</Badge>}
                    </span>
                    <span className="hidden text-xs text-muted lg:block">{day(p.updated_at)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {!searching && listing && (folders.length > 0 || programs.length > 0) && (
            <p className="border-t border-edge px-3 py-2 text-xs text-muted">
              {programs.length} {programs.length === 1 ? "program" : "programs"}, {folders.length} {folders.length === 1 ? "folder" : "folders"}
            </p>
          )}
        </div>
      )}

      {may && path !== "" && listing && folders.length === 0 && programs.length === 0 && !searching && (
        <div>
          {confirmDelete ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={dangerBtn} disabled={busy} onClick={doDeleteFolder}>
                Yes, delete {lastSeg(path)}
              </button>
              <button type="button" className={btn} onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" className={btn} onClick={() => setConfirmDelete(true)}>
              Delete this empty folder
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className={programId !== null ? "space-y-4 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] 2xl:gap-4 2xl:space-y-0" : ""}>
      {treeTarget && createPortal(tree, treeTarget)}
      {/* Below 1536 px an open program takes the list's place ("← All programs" brings it back). */}
      <div className={programId !== null ? "hidden 2xl:block" : ""}>{list}</div>
      {programId !== null && (
        <div ref={viewRef} className="min-w-0 scroll-mt-4">
          <CloudProgramView
            key={programId}
            shopId={shopId}
            role={role}
            programId={programId}
            libraryMode={mode}
            onBack={() => {
              setProgramId(null);
              invalidate([path]);
            }}
          />
        </div>
      )}
    </div>
  );
}
