// Pick a folder on the Hub PC. The desktop app opens the Windows folder dialog
// for a library folder or an FTP home folder; a browser cannot see the Hub PC's
// disks, so this asks the Hub to list them (browseHubFolders). "" is the list of
// drives; click a folder to go into it; "Use this folder" takes the one shown.
// Folders only, never files, and the Hub leaves out its own program folders.

import { useEffect, useState } from "react";
import { browseHubFolders, type FolderListing } from "../lib/hubApi";
import { primaryButton, secondaryButton } from "../ui";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function HubFolderPicker({
  shopId,
  hubId,
  startPath,
  onPick,
  onClose,
}: {
  shopId: number;
  hubId: number;
  /** Where to open (the folder typed so far); blank = the drives. */
  startPath?: string;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const [path, setPath] = useState((startPath ?? "").trim());
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    browseHubFolders(shopId, hubId, path)
      .then((l) => {
        if (!live) return;
        setListing(l);
        setError(null);
      })
      .catch((e) => live && setError(message(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [shopId, hubId, path]);

  const here = listing?.path ?? "";

  return (
    <div className="space-y-2 rounded-lg border border-edge bg-field p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-all text-sm">
          <span className="text-muted">On the Hub PC: </span>
          <span className="font-mono">{loading && !listing ? "…" : here === "" ? "the drives" : here}</span>
        </p>
        <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={onClose}>
          Close
        </button>
      </div>

      {error && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
          {path !== "" && (
            <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={() => setPath("")}>
              Show the drives
            </button>
          )}
        </div>
      )}

      {listing && (
        <>
          <div className="flex flex-wrap gap-2">
            {here !== "" && (
              <button
                type="button"
                className={`${secondaryButton} min-h-[44px] mouse:min-h-8`}
                onClick={() => setPath(listing.parent ?? "")}
              >
                Up one level
              </button>
            )}
            {here !== "" && (
              <button type="button" className={`${primaryButton} min-h-[44px] mouse:min-h-8 w-auto`} onClick={() => onPick(here)}>
                Use this folder
              </button>
            )}
          </div>

          {loading && <p className="text-sm text-muted">Loading…</p>}
          {!loading && listing.folders.length === 0 && (
            <p className="text-sm text-muted">{here === "" ? "No drives found." : "No folders inside this one."}</p>
          )}
          <ul className="max-h-64 overflow-y-auto rounded-lg border border-edge bg-card">
            {listing.folders.map((f) => (
              <li key={f.path} className="border-b border-edge last:border-b-0">
                <button
                  type="button"
                  className="min-h-[44px] mouse:min-h-8 w-full break-all px-3 py-2 text-left font-mono text-sm hover:text-accent mouse:py-1"
                  onClick={() => setPath(f.path)}
                >
                  {f.name}
                </button>
              </li>
            ))}
          </ul>
          {here === "" && <p className="text-xs text-muted">Pick a drive, then go into the folders to the one you want.</p>}
        </>
      )}
    </div>
  );
}
