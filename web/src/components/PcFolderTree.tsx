// The folder tree of one machine's PC library — what the desktop Library shows as
// "where am I" and the owner asked for on the web (2026-11-23): the machine's own
// folders as a tree that stays on screen while a file is open.
//
// Folders only; the files stay in the list next to it. A folder's children are asked
// for when it is first expanded (one `listLibrary` call per folder, never the whole
// disk), kept in a small cache keyed by path, and asked again after a Refresh or a
// change made in that folder. The cache is shared with the file list so opening a
// folder costs one call, not two.
//
// Paths are the Hub's: relative to the library folder, "/"-separated, "" = the
// library folder itself (the root node, labelled with its real name).

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { LibraryListing, LibrarySlot, listLibrary } from "../lib/hubApi";

export interface Slot {
  /** The last answer, kept while a newer one is on its way so nothing flickers. */
  listing: LibraryListing | null;
  error: string | null;
  loading: boolean;
  /** Needs asking again (Refresh, or a change was made in this folder). */
  stale: boolean;
}

export const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** "a/b/c" -> ["", "a", "a/b", "a/b/c"]. */
export function chainOf(path: string): string[] {
  const out = [""];
  if (!path) return out;
  const parts = path.split("/");
  for (let i = 1; i <= parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const folderFirst = (a: { is_dir: boolean; name: string }, b: { is_dir: boolean; name: string }) =>
  a.is_dir !== b.is_dir ? (a.is_dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/**
 * Listings of one machine's folders, by path. `wanted` are the folders on screen (the
 * open one and the expanded ones): whichever of them is missing or stale is fetched.
 */
export function useListingCache(
  shopId: number,
  hubId: number,
  machineId: number,
  /** The FTP login's slot (1..3) whose folder is listed; null = the machine's library folder. */
  slot: LibrarySlot,
  wanted: string[],
) {
  const [slots, setSlots] = useState<Record<string, Slot>>({});
  // Bumped by every invalidation: an answer that was asked for before it is dropped,
  // and the folder is asked for again.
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
      setSlots((prev) => ({
        ...prev,
        [p]: { listing: prev[p]?.listing ?? null, error: null, loading: true, stale: false },
      }));
      listLibrary(shopId, hubId, machineId, p, slot).then(
        (l) => {
          if (g !== gen.current) return;
          inflight.current.delete(p);
          const listing = { ...l, entries: [...l.entries].sort(folderFirst) };
          setSlots((prev) => ({ ...prev, [p]: { listing, error: null, loading: false, stale: false } }));
        },
        (e) => {
          if (g !== gen.current) return;
          inflight.current.delete(p);
          setSlots((prev) => ({
            ...prev,
            [p]: { listing: prev[p]?.listing ?? null, error: errorText(e), loading: false, stale: false },
          }));
        },
      );
    }
    // `wanted` is read through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, key, shopId, hubId, machineId, slot]);

  /** Ask again for these folders (all of them when none are named). */
  const invalidate = useCallback((paths?: string[]) => {
    gen.current++;
    inflight.current.clear();
    setSlots((prev) => {
      const next: Record<string, Slot> = {};
      for (const [p, s] of Object.entries(prev)) {
        if (paths && !paths.includes(p)) {
          next[p] = s.loading ? { ...s, loading: false, stale: true } : s;
        } else if (s.listing) {
          next[p] = { ...s, error: null, loading: false, stale: true };
        } // a folder that never answered is simply asked afresh
      }
      return next;
    });
  }, []);

  return { slots, invalidate };
}

// ─── the tree ────────────────────────────────────────────────────────────────

const ROW =
  "flex min-h-[44px] mouse:min-h-8 cursor-pointer items-center gap-1 rounded-md pr-2 text-sm";

export function FolderIcon({ open = false, className = "" }: { open?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden className={`shrink-0 ${className}`} fill="currentColor">
      {open ? (
        <path d="M2 5a2 2 0 0 1 2-2h3.2a2 2 0 0 1 1.5.7L9.6 5H16a2 2 0 0 1 2 2v1H5.4a2 2 0 0 0-1.9 1.4L2 14V5Zm1.6 10.5L5 9.9a1 1 0 0 1 1-.9h11.7a.6.6 0 0 1 .6.8l-1.6 5.2a1 1 0 0 1-1 .8H4a.5.5 0 0 1-.4-.3Z" />
      ) : (
        <path d="M2 5a2 2 0 0 1 2-2h3.2a2 2 0 0 1 1.5.7L9.6 5H16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5Z" />
      )}
    </svg>
  );
}

export function FileIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      aria-hidden
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d="M5 2.5h6.2L15.5 7v9.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1Z" />
      <path d="M11 2.5V7h4.5M7 11h5M7 14h5" />
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="14"
      height="14"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`transition-transform ${open ? "rotate-90" : ""}`}
    >
      <path d="M7 4l6 6-6 6" />
    </svg>
  );
}

export default function PcFolderTree({
  rootName,
  slots,
  expanded,
  selected,
  onToggle,
  onSelect,
  label = "Folders",
  captioned = true,
}: {
  /** The library folder's real name, e.g. "vlathe-serial". */
  rootName: string;
  /** The tree's accessible name (and its caption when shown). */
  label?: string;
  /** Show the caption above the tree; the Library explorer's own entry already names it. */
  captioned?: boolean;
  slots: Record<string, Slot>;
  expanded: ReadonlySet<string>;
  /** The folder the list shows. */
  selected: string;
  /** Open or close one folder's children. */
  onToggle: (path: string) => void;
  /** Show this folder in the list (the caller also expands it). */
  onSelect: (path: string) => void;
}) {
  const uid = useId();
  const items = useRef(new Map<string, HTMLElement>());
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const [hasFocus, setHasFocus] = useState(false);

  const childDirs = (path: string) => (slots[path]?.listing?.entries ?? []).filter((e) => e.is_dir).map((e) => e.name);
  const childPath = (path: string, name: string) => (path ? `${path}/${name}` : name);
  /** A folder whose children are not known yet might have some; a listed one is known. */
  const mayHaveChildren = (path: string) => {
    const l = slots[path]?.listing;
    return l ? childDirs(path).length > 0 : !slots[path]?.error;
  };

  // The tree as it is on screen, top to bottom — what the arrow keys walk.
  const flat: string[] = [];
  const walk = (path: string) => {
    flat.push(path);
    if (expanded.has(path)) for (const n of childDirs(path)) walk(childPath(path, n));
  };
  walk("");
  const tabStop = focusPath !== null && flat.includes(focusPath) ? focusPath : flat.includes(selected) ? selected : "";

  const focusItem = (path: string) => {
    setFocusPath(path);
    items.current.get(path)?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[role=treeitem]");
    if (!el || e.altKey || e.ctrlKey || e.metaKey) return;
    const path = el.dataset.path ?? "";
    const at = flat.indexOf(path);
    switch (e.key) {
      case "ArrowDown":
        if (at < flat.length - 1) focusItem(flat[at + 1]);
        break;
      case "ArrowUp":
        if (at > 0) focusItem(flat[at - 1]);
        break;
      case "Home":
        focusItem(flat[0]);
        break;
      case "End":
        focusItem(flat[flat.length - 1]);
        break;
      case "ArrowRight":
        if (!mayHaveChildren(path)) return;
        if (!expanded.has(path)) onToggle(path);
        else if (childDirs(path).length > 0) focusItem(childPath(path, childDirs(path)[0]));
        break;
      case "ArrowLeft":
        if (expanded.has(path) && mayHaveChildren(path)) onToggle(path);
        else if (path !== "") focusItem(parentOf(path));
        break;
      case "Enter":
      case " ":
        onSelect(path);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const node = (path: string, name: string, depth: number): JSX.Element => {
    const slot = slots[path];
    const open = expanded.has(path);
    const dirs = childDirs(path);
    const expandable = mayHaveChildren(path);
    const isSelected = path === selected;
    const ringed = hasFocus && focusPath === path;
    return (
      <li
        key={path}
        role="treeitem"
        data-path={path}
        aria-level={depth + 1}
        aria-selected={isSelected}
        aria-expanded={expandable ? open : undefined}
        tabIndex={tabStop === path ? 0 : -1}
        ref={(el) => {
          if (el) items.current.set(path, el);
          else items.current.delete(path);
        }}
        className="outline-none"
        onFocus={(e) => {
          if (e.target === e.currentTarget) setFocusPath(path);
        }}
      >
        <div
          className={`${ROW} ${
            isSelected ? "bg-accent font-semibold text-white" : "hover:bg-field hover:text-accent"
          } ${ringed ? "ring-2 ring-inset ring-primary" : ""}`}
          style={{ paddingLeft: `${depth * 16 + 4}px` }}
          title={name}
          onClick={() => onSelect(path)}
        >
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center ${expandable ? "" : "invisible"}`}
            onClick={(e) => {
              e.stopPropagation();
              if (expandable) onToggle(path);
            }}
          >
            <Chevron open={open} />
          </span>
          <FolderIcon open={open && dirs.length > 0} className={isSelected ? "" : "text-accent"} />
          <span className="min-w-0 truncate font-mono">{name}</span>
        </div>
        {open && (
          <>
            {dirs.length > 0 && (
              <ul role="group">{dirs.map((n) => node(childPath(path, n), n, depth + 1))}</ul>
            )}
            {slot?.loading && !slot.listing && (
              <p className="py-1 text-xs text-muted" style={{ paddingLeft: `${(depth + 1) * 16 + 32}px` }}>
                Loading…
              </p>
            )}
            {slot?.error && !slot.listing && (
              <p className="py-1 text-xs text-danger" style={{ paddingLeft: `${(depth + 1) * 16 + 32}px` }}>
                Could not open this folder.
              </p>
            )}
          </>
        )}
      </li>
    );
  };

  return (
    <div>
      <p id={`${uid}-label`} className={captioned ? "mb-1 px-1 text-xs font-medium uppercase tracking-wide text-muted" : "sr-only"}>
        {label}
      </p>
      <ul
        role="tree"
        aria-labelledby={`${uid}-label`}
        onKeyDown={onKeyDown}
        onFocus={() => setHasFocus(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHasFocus(false);
        }}
      >
        {node("", rootName, 0)}
      </ul>
    </div>
  );
}
