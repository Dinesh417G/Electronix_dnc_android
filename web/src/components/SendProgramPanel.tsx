// "Send a program" on a machine — the desktop DNC's Send, in the app. The owner
// asked (2026-11-22) for like-for-like operation: a shop already has its
// programs and only needs to move them to the machine.
//
// Two ways in, one way out:
// - pick a program from the library; its Released revision goes, exactly as
//   from the program page;
// - or pick a file from this device. A programmer or the owner adds it to the
//   library and releases it in one step — the shop's existing, proven programs
//   need no draft round — and then sends it. The same file again is recognised
//   and not added twice; a changed file becomes the next revision, said so.
//
// A third way in when the shop keeps PC folders (library setting "PC folders" or
// "Both"): "From the PC folder" browses THIS machine's program folder on the Hub PC
// (PcFolderBrowser) and sends the chosen file with sendPcFile — exactly the desktop
// Library's Send. That send is made by the cloud from the Hub's own copy of the file
// and never queues: the Hub must be online.
//
// Either way the send is the program page's own (SendToMachine): the virtual
// machine check is shown first, the Hub arms the machine, and the operator's
// READ is still required. What reaches the control is byte for byte what the
// desktop sends (virtual-cnc/tests/cloud_send.rs, the like-for-like tests).
// Only a Released revision is ever sent (plan §8 rule 1): releasing is the
// programmer's or owner's act, recorded with their name.

import { useEffect, useRef, useState } from "react";
import {
  addRevision,
  approveRevision,
  createProgram,
  getRevision,
  listPrograms,
  releaseRevision,
  type Machine,
  type Program,
  type Role,
} from "../lib/api";
import { LibraryMode, getShopSettings, sendPcFile } from "../lib/hubApi";
import { findByName, readProgramFile } from "../lib/programFiles";
import { primaryButton, secondaryButton, smallField } from "../ui";
import PcFolderBrowser, { PcPick } from "./PcFolderBrowser";
import SendToMachine from "./SendToMachine";

const NOTE = "added from Send a program";

/** The library stores a file without a leading byte-order mark (vault.rs). */
function stored(text: string): string {
  return text.startsWith("\u{FEFF}") ? text.slice(1) : text;
}

export default function SendProgramPanel({
  shopId,
  machine,
  role,
}: {
  shopId: number;
  machine: Machine;
  role: Role;
}) {
  const [q, setQ] = useState("");
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Program | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const canAdd = role === "owner" || role === "programmer";

  // Where the shop keeps programs: PC folders are offered unless it is "cloud".
  const [mode, setMode] = useState<LibraryMode>("cloud");
  const [source, setSource] = useState<"cloud" | "pc" | null>(null);
  const [pcFile, setPcFile] = useState<PcPick | null>(null);
  const [pcBusy, setPcBusy] = useState(false);
  const [pcNote, setPcNote] = useState<string | null>(null);
  const [pcError, setPcError] = useState<string | null>(null);
  const showPc = mode !== "cloud";
  // Until the person chooses: PC folders when the shop works from them only, else the library.
  const active: "cloud" | "pc" = !showPc ? "cloud" : (source ?? (mode === "pc" ? "pc" : "cloud"));

  useEffect(() => {
    let live = true;
    getShopSettings(shopId)
      .then((s) => live && setMode(s.library_mode))
      .catch(() => {
        /* an older server: the cloud library only */
      });
    return () => {
      live = false;
    };
  }, [shopId]);

  const sendFromPc = async () => {
    if (!pcFile) return;
    setPcBusy(true);
    setPcError(null);
    setPcNote(null);
    try {
      await sendPcFile(shopId, machine.id, pcFile.path, pcFile.slot);
      setPcNote(
        machine.kind === "ftp"
          ? `Sent to the Hub. At ${machine.name}, open the host's file list, go into CLOUD and read ${pcFile.name}. Its progress shows in the Sent list.`
          : `Sent to the Hub. READ must be pressed at ${machine.name} when it says it is waiting. Its progress shows in the Sent list.`,
      );
    } catch (e) {
      setPcError(e instanceof Error ? e.message : String(e));
    } finally {
      setPcBusy(false);
    }
  };

  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      listPrograms(shopId, q)
        .then((p) => live && setPrograms(p))
        .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [shopId, q]);

  /** A file from this device: into the library, released, then ready to send. */
  const fromFile = async (file: File) => {
    setFileBusy(true);
    setError(null);
    setFileNote(null);
    try {
      const content = await readProgramFile(file);
      const existing = await findByName(shopId, file.name);
      if (existing && existing.released_rev !== null) {
        const current = await getRevision(shopId, existing.id, existing.released_rev);
        if (stored(current.content) === stored(content)) {
          setFileNote(`${existing.name} is already in the library as released revision ${existing.released_rev} — sending that.`);
          setPicked(existing);
          return;
        }
      }
      const saved = existing
        ? await addRevision(shopId, existing.id, content, NOTE)
        : await createProgram(shopId, file.name, content, NOTE);
      await approveRevision(shopId, saved.program.id, saved.rev, false);
      const done = await releaseRevision(shopId, saved.program.id, saved.rev);
      setFileNote(
        [
          existing
            ? `${done.name} is now revision ${saved.rev}, released${existing.released_rev !== null ? ` (was ${existing.released_rev})` : ""}.`
            : `${done.name} added to the library as revision ${saved.rev} and released.`,
          ...saved.notices,
        ].join(" "),
      );
      setPicked(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setFileBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  return (
    <div className="mt-3 w-full space-y-3 rounded-xl border border-accent bg-field p-4">
      <div>
        <h3 className="font-semibold">Send a program to {machine.name}</h3>
        <p className="text-xs text-muted">
          {machine.kind === "ftp"
            ? "Ethernet (FTP): it goes into the CLOUD folder; read it at the control from the host's file list."
            : "Serial: the Hub waits at the machine — press READ on the control when it says it is waiting."}
        </p>
      </div>

      {showPc && !picked && !pcFile && (
        <div role="tablist" aria-label="Where the program comes from" className="flex flex-wrap gap-2">
          {(
            [
              ["cloud", "From the cloud library"],
              ["pc", "From the PC folder"],
            ] as const
          ).map(([id, text]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active === id}
              onClick={() => setSource(id)}
              className={`min-h-[44px] mouse:min-h-8 rounded-lg border px-3 py-2 text-sm font-medium ${
                active === id ? "border-accent bg-accent text-white" : "border-edge bg-card hover:border-accent"
              }`}
            >
              {text}
            </button>
          ))}
        </div>
      )}

      {active === "pc" ? (
        pcFile ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-all">
                <span className="font-mono font-medium">{pcFile.name}</span>
                <span className="text-muted"> — from the PC folder{pcFile.folder ? ` (${pcFile.folder})` : ""}</span>
              </p>
              <button
                type="button"
                className={`${secondaryButton} min-h-[44px] mouse:min-h-8`}
                onClick={() => {
                  setPcFile(null);
                  setPcNote(null);
                  setPcError(null);
                }}
              >
                Choose another file
              </button>
            </div>
            <button
              type="button"
              disabled={pcBusy}
              className={`${primaryButton} min-h-[44px] mouse:min-h-8`}
              onClick={() => void sendFromPc()}
            >
              {pcBusy ? "Sending…" : `Send ${pcFile.name} to ${machine.name}`}
            </button>
            <p className="text-xs text-muted">
              This sends the file as it is in the folder, and needs the Hub online — it is not held for later.
            </p>
            {pcNote && <p className="text-sm">{pcNote}</p>}
            {pcError && (
              <p role="alert" className="text-sm text-danger">
                {pcError}
              </p>
            )}
          </div>
        ) : (
          <PcFolderBrowser shopId={shopId} role={role} purpose="file" lock={machine} onPickFile={setPcFile} />
        )
      ) : picked ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0">
              <span className="font-medium">{picked.name}</span>
              {picked.comment && <span className="text-muted"> — {picked.comment}</span>}
            </p>
            <button
              type="button"
              className={secondaryButton}
              onClick={() => {
                setPicked(null);
                setFileNote(null);
              }}
            >
              Choose another program
            </button>
          </div>
          {fileNote && <p className="text-sm">{fileNote}</p>}
          <SendToMachine
            shopId={shopId}
            programId={picked.id}
            releasedRev={picked.released_rev}
            machineId={machine.id}
          />
        </div>
      ) : (
        <div className="space-y-3">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search the library — O-number, name or comment"
            aria-label="Search the library"
            className={smallField}
          />
          {programs === null ? (
            <p className="text-sm text-muted">Loading the library…</p>
          ) : programs.length === 0 ? (
            <p className="text-sm text-muted">{q.trim() ? "Nothing matches." : "The library is empty — add a file below."}</p>
          ) : (
            <ul className="max-h-72 divide-y divide-edge overflow-y-auto rounded-lg border border-edge bg-card">
              {programs.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-medium">{p.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {p.released_rev !== null ? `revision ${p.released_rev} released` : "nothing released yet — release it in the Library"}
                      {p.comment ? ` · ${p.comment}` : ""}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={p.released_rev === null}
                    onClick={() => setPicked(p)}
                    className={secondaryButton}
                  >
                    Choose
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="rounded-lg border border-dashed border-edge bg-card p-3">
            <p className="text-sm font-medium">Or a program file from this device</p>
            {canAdd ? (
              <>
                <p className="mb-2 text-xs text-muted">
                  It is added to the library and released in your name, then sent — like Send in ElectronIx DNC. The same
                  file again is not added twice.
                </p>
                <input
                  ref={fileInput}
                  type="file"
                  aria-label="Program file to send"
                  disabled={fileBusy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void fromFile(f);
                  }}
                  className="block w-full text-sm"
                />
                {fileBusy && <p className="mt-2 text-sm text-muted">Adding to the library and releasing…</p>}
              </>
            ) : (
              <p className="text-xs text-muted">
                Only a programmer or the owner can add a program. Ask one to release it, then choose it from the list above.
              </p>
            )}
          </div>
        </div>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
