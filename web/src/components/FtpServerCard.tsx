// The Hub's FTP server — what the desktop app's "FTP Server" panel does, from
// the app. This Hub PC HOSTS the FTP server; Fanuc controls on Ethernet are the
// clients that dial IN to fetch or return programs from their machine's folder.
// Only the owner can change it (it opens a port on the shop PC). Everyone in the
// shop can see whether it is listening and why not.

import { useEffect, useState } from "react";
import { getFtpServer, setFtpServer, type FtpServerStatus } from "../lib/hubApi";
import type { Role } from "../lib/api";
import { card, field, label, primaryButton } from "../ui";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "0.0.0.0:21" → host "0.0.0.0", port "21". An address without a port keeps all of it as the host. */
function splitAddr(addr: string): { host: string; port: string } {
  const i = addr.lastIndexOf(":");
  if (i < 0) return { host: addr, port: "" };
  return { host: addr.slice(0, i), port: addr.slice(i + 1) };
}

const wholeNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);
const validPort = (n: number) => Number.isInteger(n) && n >= 1 && n <= 65535;

export default function FtpServerCard({
  shopId,
  hubId,
  online,
  role,
}: {
  shopId: number;
  hubId: number;
  /** An offline Hub cannot answer: keep what is known, change nothing. */
  online: boolean;
  role: Role;
}) {
  const isOwner = role === "owner";
  const [status, setStatus] = useState<FtpServerStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState("0.0.0.0");
  const [port, setPort] = useState("21");
  const [pasvStart, setPasvStart] = useState("50000");
  const [pasvEnd, setPasvEnd] = useState("50100");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const fill = (s: FtpServerStatus) => {
    const a = splitAddr(s.addr);
    setEnabled(s.enabled);
    setHost(a.host);
    setPort(a.port);
    setPasvStart(String(s.pasv_start));
    setPasvEnd(String(s.pasv_end));
  };

  // A different Hub is a different server: forget the last one's values.
  useEffect(() => {
    setStatus(null);
    setLoadError(null);
    setDirty(false);
    setSaved(null);
    setSaveError(null);
  }, [shopId, hubId]);

  useEffect(() => {
    if (!online) return;
    let live = true;
    getFtpServer(shopId, hubId)
      .then((s) => {
        if (!live) return;
        setStatus(s);
        setLoadError(null);
        if (!dirty) fill(s);
      })
      .catch((e) => live && setLoadError(message(e)));
    return () => {
      live = false;
    };
    // `dirty` is deliberately not a dependency: typing must not trigger a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId, hubId, online]);

  const edit = (set: (v: string) => void) => (v: string) => {
    setDirty(true);
    setSaved(null);
    set(v);
  };

  const portN = wholeNumber(port);
  const startN = wholeNumber(pasvStart);
  const endN = wholeNumber(pasvEnd);
  const problem = !host.trim()
    ? "Enter the address to listen on (0.0.0.0 means every network card)."
    : !validPort(portN)
      ? "The port must be a whole number from 1 to 65535."
      : !validPort(startN) || !validPort(endN)
        ? "The passive ports must be whole numbers from 1 to 65535."
        : startN > endN
          ? "The passive range must start at or below where it ends."
          : null;

  const canChange = isOwner && online;

  const save = async () => {
    if (problem || !canChange) return;
    setBusy(true);
    setSaveError(null);
    setSaved(null);
    try {
      const s = await setFtpServer(shopId, hubId, {
        enabled,
        addr: `${host.trim()}:${portN}`,
        pasv_start: startN,
        pasv_end: endN,
      });
      setStatus(s);
      fill(s);
      setDirty(false);
      setSaved(
        s.enabled && !s.listening
          ? "Saved, but the FTP server is not listening — see the reason above."
          : s.enabled
            ? "Saved. The FTP server is listening."
            : "Saved. The FTP server is off.",
      );
    } catch (e) {
      setSaveError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const badge = !status
    ? { text: online ? "checking…" : "unknown", cls: "bg-field text-muted" }
    : status.listening
      ? { text: "listening", cls: "bg-accent text-white" }
      : status.enabled
        ? { text: "not listening", cls: "bg-danger text-white" }
        : { text: "off", cls: "bg-field text-muted" };

  return (
    <section className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">FTP server on the Hub PC</h2>
        <span className={`rounded px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.text}</span>
        {status && <span className="text-xs text-muted">{status.machine_count} FTP machine(s)</span>}
      </div>

      <p className="text-sm text-muted">
        Ethernet Fanuc controls dial <b className="text-primary">in</b> to this FTP server on the Hub PC — point each
        control's FTP host at the Hub PC's address. Serial machines do not use it. It is plain FTP: shop network only.
      </p>

      {loadError && (
        <p role="alert" className="text-sm text-danger">
          {loadError}
        </p>
      )}

      {status?.enabled && !status.listening && (
        <p role="alert" className="rounded-lg border border-danger bg-field p-3 text-sm text-danger">
          The FTP server is switched on but not listening: {status.error ?? "it could not start"}.
          <span className="mt-1 block text-muted">
            Port 21 is protected on Windows — run the Hub as administrator and allow it through the firewall, or use a
            free port such as 2121 if the control lets you set one.
          </span>
        </p>
      )}

      <label className="flex min-h-[44px] mouse:min-h-8 items-center gap-3 text-base">
        <input
          type="checkbox"
          className="h-5 w-5 accent-accent mouse:h-4 mouse:w-4"
          checked={enabled}
          disabled={!canChange}
          onChange={(e) => {
            setDirty(true);
            setSaved(null);
            setEnabled(e.target.checked);
          }}
        />
        Turn the FTP server on
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={label} htmlFor="ftp-host">
            Listen on (address)
          </label>
          <input
            id="ftp-host"
            className={`${field} font-mono`}
            value={host}
            disabled={!canChange}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => edit(setHost)(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted">0.0.0.0 = every network card on the Hub PC.</p>
        </div>
        <div>
          <label className={label} htmlFor="ftp-port">
            Port
          </label>
          <input
            id="ftp-port"
            className={`${field} font-mono`}
            inputMode="numeric"
            value={port}
            disabled={!canChange}
            onChange={(e) => edit(setPort)(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted">21 is standard FTP; 2121 needs no administrator rights.</p>
        </div>
        <div>
          <label className={label} htmlFor="ftp-pasv-start">
            Passive ports, from
          </label>
          <input
            id="ftp-pasv-start"
            className={`${field} font-mono`}
            inputMode="numeric"
            value={pasvStart}
            disabled={!canChange}
            onChange={(e) => edit(setPasvStart)(e.target.value)}
          />
        </div>
        <div>
          <label className={label} htmlFor="ftp-pasv-end">
            Passive ports, to
          </label>
          <input
            id="ftp-pasv-end"
            className={`${field} font-mono`}
            inputMode="numeric"
            value={pasvEnd}
            disabled={!canChange}
            onChange={(e) => edit(setPasvEnd)(e.target.value)}
          />
        </div>
      </div>

      {!isOwner && <p className="text-sm text-muted">Only the owner can change this.</p>}
      {isOwner && !online && <p className="text-sm text-muted">The Hub is offline, so this cannot be changed now.</p>}
      {isOwner && dirty && problem && <p className="text-sm text-danger">{problem}</p>}
      {saveError && (
        <p role="alert" className="text-sm text-danger">
          {saveError}
        </p>
      )}
      {saved && <p role="status" className="text-sm text-accent-dim">{saved}</p>}

      {isOwner && (
        <button
          type="button"
          className={`${primaryButton} min-h-[44px] mouse:min-h-8 w-auto`}
          disabled={busy || !canChange || !dirty || problem !== null}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save and apply"}
        </button>
      )}
    </section>
  );
}
