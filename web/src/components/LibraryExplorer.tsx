// The Library as one explorer (owner's choice 2026-11-23): a single tree on the left whose
// top-level entries are the places programs live — the cloud library, and each machine's
// PC folder on the Hub (an FTP machine: one entry per login folder, as the desktop lists
// them) — and the open place's folders under its entry. The right side is that place's
// table: CloudFolderView for the cloud, FolderView (PcFolderBrowser.tsx) for a PC folder.
//
// Where the shop keeps programs decides which entries show: "cloud" = the cloud library
// only, "pc" = the machines only, "both" = all of them. One clipboard serves every place,
// so files can be copied between the cloud and the machines and between machines.
//
// Only the open place lists its folders (one Hub call per folder opened, never the whole
// disk of every machine). On a phone the tree is a "Folder tree" disclosure above the table.

import { useEffect, useId, useMemo, useState } from "react";
import { Hub, Machine, Role, listHubs, listMachines } from "../lib/api";
import { HUB_MACHINES_CHANGED, HubMachineInfo, LibraryMode, listHubMachines } from "../lib/hubApi";
import { secondaryButton } from "../ui";
import CloudFolderView from "./CloudFolderView";
import { Clipboard, FolderView, foldersOf } from "./PcFolderBrowser";

const TOUCH = "min-h-[44px] mouse:min-h-8";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Place = { kind: "cloud" } | { kind: "pc"; hubId: number; machineId: number; slot: number | null };

const placeKey = (p: Place) => (p.kind === "cloud" ? "cloud" : `pc:${p.hubId}:${p.machineId}:${p.slot ?? "lib"}`);

function CloudIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden className="shrink-0 text-accent" fill="currentColor">
      <path d="M6 16a4 4 0 0 1-.6-7.96A5 5 0 0 1 15 7.1 4.5 4.5 0 0 1 14.5 16H6Z" />
    </svg>
  );
}
function MachineIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden className="shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth={1.6}>
      <rect x="2.5" y="3.5" width="15" height="10" rx="1.5" />
      <path d="M7 17h6M10 13.5V17" strokeLinecap="round" />
    </svg>
  );
}

export default function LibraryExplorer({
  shopId,
  role,
  mode,
  open,
  active,
}: {
  shopId: number;
  role: Role;
  mode: LibraryMode;
  /** Open this cloud program (another screen saved it into the library). */
  open: { id: number; nonce: number } | null;
  /** The Library tab is on screen. It stays mounted behind the other tabs, so each time it is
   *  opened the Hubs and machines are read again (a Hub paired meanwhile appears). No polling. */
  active: boolean;
}) {
  const uid = useId();
  const showPc = mode !== "cloud";
  const [hubs, setHubs] = useState<Hub[] | null>(null);
  const [machines, setMachines] = useState<Record<number, HubMachineInfo[] | string>>({});
  const [cloudMachines, setCloudMachines] = useState<Machine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [place, setPlace] = useState<Place | null>(null);
  /** The cloud library is shown even in "PC folders" mode when a program was opened from elsewhere. */
  const [forceCloud, setForceCloud] = useState(false);
  const [openCloud, setOpenCloud] = useState<{ id: number; nonce: number } | null>(null);
  const [clip, setClip] = useState<Clipboard | null>(null);
  const [treeOpen, setTreeOpen] = useState(false);
  const [treeEl, setTreeEl] = useState<HTMLElement | null>(null);
  // A program with unsaved edits in a PC folder, and a change of place waiting on the person.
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

  const showCloud = mode !== "pc" || forceCloud;

  const [shown, setShown] = useState(active);
  useEffect(() => {
    if (active && !shown) setAttempt((n) => n + 1);
    setShown(active);
  }, [active, shown]);

  useEffect(() => {
    if (open) {
      setForceCloud(true);
      setPlace({ kind: "cloud" });
      setOpenCloud(open);
    }
  }, [open]);

  // The shop's Hubs and each Hub's machines (a Hub that does not answer keeps its error).
  useEffect(() => {
    if (!showPc) return;
    let live = true;
    setError(null);
    listHubs(shopId)
      .then(async (hs) => {
        if (!live) return;
        setHubs(hs);
        const out: Record<number, HubMachineInfo[] | string> = {};
        await Promise.all(
          hs.map((h) =>
            listHubMachines(shopId, h.id).then(
              (r) => (out[h.id] = r.machines),
              (e) => (out[h.id] = h.online ? message(e) : "This Hub is offline."),
            ),
          ),
        );
        if (live) setMachines(out);
      })
      .catch((e) => live && setError(message(e)));
    listMachines(shopId)
      .then((r) => live && setCloudMachines(r.machines))
      .catch(() => live && setCloudMachines([]));
    return () => {
      live = false;
    };
  }, [shopId, showPc, attempt]);

  // A machine added, changed or removed in Hub setup: re-read in place.
  useEffect(() => {
    if (!showPc || !hubs) return;
    let live = true;
    const changed = () => {
      for (const h of hubs)
        listHubMachines(shopId, h.id)
          .then((r) => live && setMachines((m) => ({ ...m, [h.id]: r.machines })))
          .catch(() => {});
      listMachines(shopId)
        .then((r) => live && setCloudMachines(r.machines))
        .catch(() => {});
    };
    window.addEventListener(HUB_MACHINES_CHANGED, changed);
    return () => {
      live = false;
      window.removeEventListener(HUB_MACHINES_CHANGED, changed);
    };
  }, [shopId, showPc, hubs]);

  /** Every PC place, in the tree's order: Hub, machine, then its folders (FTP logins). */
  const pcPlaces = useMemo(() => {
    const out: { hub: Hub; machine: HubMachineInfo; folders: ReturnType<typeof foldersOf> }[] = [];
    for (const h of hubs ?? []) {
      const ms = machines[h.id];
      if (!Array.isArray(ms)) continue;
      for (const m of ms) out.push({ hub: h, machine: m, folders: foldersOf(m) });
    }
    return out;
  }, [hubs, machines]);

  // A place that is no longer offered (mode changed, machine removed) falls back to the first one.
  useEffect(() => {
    const valid = (p: Place | null): boolean => {
      if (!p) return false;
      if (p.kind === "cloud") return showCloud;
      if (!showPc) return false;
      const e = pcPlaces.find((x) => x.hub.id === p.hubId && x.machine.id === p.machineId);
      return !!e && e.folders.some((f) => (f.slot ?? null) === p.slot);
    };
    if (valid(place)) return;
    if (showCloud) {
      setPlace({ kind: "cloud" });
      return;
    }
    const first = pcPlaces.find((x) => x.folders.length > 0);
    if (first) setPlace({ kind: "pc", hubId: first.hub.id, machineId: first.machine.id, slot: first.folders[0].slot });
    else if (hubs !== null && Object.keys(machines).length > 0) setPlace(null);
  }, [place, showCloud, showPc, pcPlaces, hubs, machines]);

  const go = (p: Place) => {
    if (place && placeKey(p) === placeKey(place)) return;
    guarded(() => {
      setPlace(p);
      if (p.kind === "pc" && mode === "pc") setForceCloud(false);
    });
  };

  const current = place?.kind === "pc" ? pcPlaces.find((x) => x.hub.id === place.hubId && x.machine.id === place.machineId) : undefined;
  const currentFolder = current && place?.kind === "pc" ? current.folders.find((f) => (f.slot ?? null) === place.slot) : undefined;
  const several = (current?.folders.length ?? 0) > 1;
  const placeName =
    place?.kind === "cloud"
      ? "Cloud library"
      : current
        ? `${current.machine.name}${several && currentFolder ? ` · ${currentFolder.label}` : ""}`
        : "";
  const manyHubs = (hubs?.length ?? 0) > 1;

  const item = (p: Place, text: React.ReactNode, icon: React.ReactNode, attrs: Record<string, string>, indent = false) => {
    const isOpen = place !== null && placeKey(place) === placeKey(p);
    return (
      <li key={placeKey(p)}>
        <button
          type="button"
          {...attrs}
          aria-current={isOpen ? "true" : undefined}
          onClick={() => go(p)}
          className={`flex ${TOUCH} w-full items-center gap-2 rounded-md border-l-[3px] px-2 text-left text-sm ${indent ? "pl-7" : ""} ${
            isOpen ? "border-accent bg-field font-semibold text-primary" : "border-transparent hover:bg-field"
          }`}
        >
          {icon}
          <span className="min-w-0 truncate">{text}</span>
        </button>
        {/* The open place's folder tree is drawn here (portal from the view on the right). */}
        {isOpen && <div ref={setTreeEl} className="ml-3 border-l border-edge pl-1" />}
      </li>
    );
  };

  const nav = (
    <nav aria-label="Library locations" className="space-y-1 text-sm">
      <p className="px-2 pt-1 text-xs font-medium uppercase tracking-wide text-muted">Locations</p>
      <ul className="space-y-0.5">
        {showCloud && item({ kind: "cloud" }, "Cloud library", <CloudIcon />, { "data-place": "cloud" })}
      </ul>
      {showPc && (
        <>
          <p className="px-2 pt-2 text-xs font-medium uppercase tracking-wide text-muted">PC folders on the Hub</p>
          {error && (
            <div className="px-2 text-xs text-danger">
              {error}{" "}
              <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </div>
          )}
          {!error && hubs === null && <p className="px-2 text-xs text-muted">Asking the Hub…</p>}
          {hubs && hubs.length === 0 && <p className="px-2 text-xs text-muted">No Hub is paired yet — pair it on the Machines tab.</p>}
          {(hubs ?? []).map((h) => {
            const ms = machines[h.id];
            return (
              <div key={h.id}>
                {manyHubs && <p className="px-2 pt-1 text-xs font-semibold text-muted">{h.name}</p>}
                {ms === undefined && <p className="px-2 text-xs text-muted">Asking the Hub…</p>}
                {typeof ms === "string" && <p className="px-2 text-xs text-warn">{ms}</p>}
                {Array.isArray(ms) && ms.length === 0 && <p className="px-2 text-xs text-muted">No machines yet — add them on Hub setup.</p>}
                <ul className="space-y-0.5">
                  {Array.isArray(ms) &&
                    ms.map((m) => {
                      const fs = foldersOf(m);
                      if (fs.length === 0)
                        return (
                          <li key={m.id} className="flex items-center gap-2 px-2 py-1 text-sm text-muted" title="Set a PC library folder on Hub setup">
                            <MachineIcon /> {m.name} <span className="text-xs">(no folder)</span>
                          </li>
                        );
                      if (fs.length === 1)
                        return item({ kind: "pc", hubId: h.id, machineId: m.id, slot: fs[0].slot }, m.name, <MachineIcon />, {
                          "data-place": "pc",
                          "data-machine": m.name,
                          "data-slot": fs[0].slot === null ? "lib" : String(fs[0].slot),
                        });
                      return (
                        <li key={m.id}>
                          <p className="flex items-center gap-2 px-2 py-1 text-sm font-medium">
                            <MachineIcon /> {m.name}
                          </p>
                          <ul className="space-y-0.5">
                            {fs.map((f) =>
                              item(
                                { kind: "pc", hubId: h.id, machineId: m.id, slot: f.slot },
                                <span title={f.path}>{f.label}</span>,
                                <span className="w-[18px]" />,
                                { "data-place": "pc", "data-machine": m.name, "data-slot": f.slot === null ? "lib" : String(f.slot) },
                                true,
                              ),
                            )}
                          </ul>
                        </li>
                      );
                    })}
                </ul>
              </div>
            );
          })}
        </>
      )}
    </nav>
  );

  const pcView =
    place?.kind === "pc" && current && current.machine.library_path ? (
      <FolderView
        // A different place is a fresh view: its own listings, open file and history.
        key={`${placeKey(place)}:${current.machine.library_path}:${currentFolder?.path ?? ""}`}
        shopId={shopId}
        role={role}
        purpose="manage"
        hubId={place.hubId}
        machine={current.machine}
        slot={several ? (currentFolder?.slot ?? null) : null}
        folderLabel={several ? currentFolder?.label : undefined}
        folderPath={currentFolder?.path ?? current.machine.library_path}
        cloudMachine={cloudMachines.find((c) => c.hub_id === place.hubId && c.name === current.machine.name) ?? null}
        canAddToCloud={mode === "both"}
        onOpenInCloud={(id) => {
          setForceCloud(true);
          setPlace({ kind: "cloud" });
          setOpenCloud({ id, nonce: Date.now() });
        }}
        clip={clip}
        onClip={setClip}
        onDirty={setDirtyName}
        treeTarget={treeEl}
      />
    ) : null;

  return (
    <div className="space-y-3 lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start lg:gap-4 lg:space-y-0 2xl:grid-cols-[17rem_minmax(0,1fr)]">
      <div className="min-w-0 space-y-2 lg:sticky lg:top-4">
        <button
          type="button"
          className={`${secondaryButton} ${TOUCH} flex w-full items-center justify-between gap-2 text-left lg:hidden`}
          aria-expanded={treeOpen}
          aria-controls={`${uid}-tree`}
          onClick={() => setTreeOpen((o) => !o)}
        >
          <span>Folder tree</span>
          <span className="truncate text-xs text-muted">
            {placeName} · {treeOpen ? "Hide" : "Show"}
          </span>
        </button>
        <div
          id={`${uid}-tree`}
          className={`${treeOpen ? "block" : "hidden lg:block"} max-h-[60vh] overflow-auto rounded-lg border border-edge bg-card p-2 lg:max-h-[calc(100vh-2rem)]`}
        >
          {nav}
        </div>
      </div>

      <div className="min-w-0 space-y-3">
        {leave && dirtyName && (
          <div role="alert" className="space-y-2 rounded-lg border border-warn bg-field p-3 text-sm">
            <p>
              Discard your changes to <span className="font-mono font-medium">{dirtyName}</span>?
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={`${TOUCH} rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white mouse:py-1`}
                onClick={() => {
                  const run = leave;
                  setLeave(null);
                  run();
                }}
              >
                Discard
              </button>
              <button type="button" className={`${secondaryButton} ${TOUCH}`} onClick={() => setLeave(null)}>
                Keep editing
              </button>
            </div>
          </div>
        )}
        {place?.kind === "cloud" && (
          <CloudFolderView shopId={shopId} role={role} mode={mode} clip={clip} onClip={setClip} treeTarget={treeEl} open={openCloud} />
        )}
        {place?.kind === "pc" && current && !current.machine.library_path && (
          <p className="text-sm text-warn">Set a PC library folder for {current.machine.name} on the Hub setup tab.</p>
        )}
        {pcView}
        {place === null && showPc && hubs !== null && hubs.length > 0 && Object.keys(machines).length > 0 && (
          <p className="text-sm text-muted">No machine has a PC library folder yet — set one on the Hub setup tab.</p>
        )}
      </div>
    </div>
  );
}
