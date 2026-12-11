// Add or edit a machine on a shop Hub — the desktop app's MachineForm, in the
// app. Same fields, defaults and rules; what changes is the transport (the page
// sends the spec through the cloud to the Hub) and the folder boxes, which get a
// "Browse the Hub PC…" button because a browser cannot open the Hub PC's folder
// dialog (HubFolderPicker).
//
// Serial machines: the PC dials a converter (IP + TCP port). Baud, parity and
// the rest are a RECORD only — they are set on the converter and on the control
// and the software cannot change them. Flow control and framing are functional:
// they decide how a send is paced and framed. Remote request (auto program
// fetch) is serial-only.
// Ethernet Fanuc machines: the control dials IN to the Hub's FTP server, with up
// to 3 logins (Fanuc Host 1/2/3), each with its own home folder.
//
// FTP passwords never come back from the Hub. When editing, a login's password box
// starts empty: leave it empty to keep the saved password, type one to change it.
// A login that is new (its username is not one the machine already has) must
// have a password — checked here, before anything is sent.

import { useEffect, useId, useRef, useState } from "react";
import { defaultSpec, specOf, type HubMachineInfo, type HubMachineSpec } from "../lib/hubApi";
import { card, field, label, primaryButton, secondaryButton } from "../ui";
import HubFolderPicker from "./HubFolderPicker";

/** What a scan (or the page) already knows about a machine that is being added. */
export type MachinePrefill = Partial<HubMachineSpec>;

// A Fanuc control holds up to 3 FTP hosts; a machine has up to 3 logins to match.
const MAX_FTP_LOGINS = 3;

const PARITIES = ["none", "even", "odd", "space", "mark"];
// Standard RS-232 rates. The person PICKS rather than types, so a typo cannot
// slip into a value that must match the converter exactly. The machine's own
// stored value is merged in, so an unusual one still shows selected.
const BAUD_OPTIONS = [300, 600, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const DATA_BITS_OPTIONS = [5, 6, 7, 8];
const STOP_BITS_OPTIONS = [1, 2];

// Flow control is functional: it decides whether a PC -> CNC send honours the
// control's DC1/DC3. XON/XOFF waits for the CNC's initial DC1 and pauses on DC3.
const FLOW_OPTIONS = [
  { value: "xon_xoff", label: "XON/XOFF — honour CNC pacing (DC1/DC3)" },
  { value: "none", label: "None — send with no flow control" },
];

// Framing is the control's program grammar on a send, not a serial setting.
const FRAMING_OPTIONS = [
  { value: "percent", label: "% framed — Fanuc, Haas, most ISO controls" },
  { value: "none", label: "No % lines — program body only" },
];

interface LoginRow {
  slot: number;
  username: string;
  password: string;
  home_path: string;
  /** The password is shown in clear (eye toggle). */
  show: boolean;
}

const wholeNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);

function initialLogins(m: HubMachineInfo | undefined, spec: HubMachineSpec): LoginRow[] {
  if (m && spec.ftp_accounts.length === 0 && m.ftp_username) {
    // An old machine with the single legacy pair.
    return [{ slot: 1, username: m.ftp_username, password: "", home_path: "", show: false }];
  }
  return spec.ftp_accounts.map((a) => ({
    slot: a.slot,
    username: a.username,
    password: a.password,
    home_path: a.home_path ?? "",
    show: false,
  }));
}

export default function HubMachineForm({
  shopId,
  hubId,
  initial,
  prefill,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  shopId: number;
  hubId: number;
  /** Present = edit that machine; absent = add a new one. */
  initial?: HubMachineInfo;
  /** For an add: values a scan found (never a name — the person names it). */
  prefill?: MachinePrefill;
  busy: boolean;
  /** The Hub's answer to the last save, as its own sentence. */
  error: string | null;
  onSubmit: (spec: HubMachineSpec) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const id = (s: string) => `${uid}-${s}`;
  const base: HubMachineSpec = initial ? specOf(initial) : { ...defaultSpec(), ...prefill };
  const baseAf = base.auto_fetch ?? defaultSpec().auto_fetch!;

  const [name, setName] = useState(base.name);
  const [transport, setTransport] = useState(base.transport);
  const [converterIp, setConverterIp] = useState(base.converter_ip);
  const [tcpPort, setTcpPort] = useState(String(base.tcp_port));
  const [showRef, setShowRef] = useState(true);
  const [baud, setBaud] = useState(base.baud);
  const [dataBits, setDataBits] = useState(base.data_bits);
  const [stopBits, setStopBits] = useState(base.stop_bits);
  const [parity, setParity] = useState(base.parity);
  const [flow, setFlow] = useState(base.flow_control);
  const [framing, setFraming] = useState(base.framing ?? "percent");
  const [notes, setNotes] = useState(base.notes ?? "");
  const [libraryPath, setLibraryPath] = useState(base.library_path ?? "");
  const [logins, setLogins] = useState<LoginRow[]>(() => {
    const rows = initialLogins(initial, base);
    // An Ethernet Fanuc found by a scan starts with one empty login to fill in.
    return rows.length === 0 && base.transport === "ftp"
      ? [{ slot: 1, username: "", password: "", home_path: "", show: false }]
      : rows;
  });
  const [afEnabled, setAfEnabled] = useState(baseAf.enabled);
  const [afTrigger, setAfTrigger] = useState(String(baseAf.trigger_program));
  const [afMode, setAfMode] = useState(baseAf.arm_mode);
  const [afDelay, setAfDelay] = useState(String(baseAf.send_delay_secs));
  const [afTimeout, setAfTimeout] = useState(String(baseAf.arm_timeout_secs));
  const [afExts, setAfExts] = useState(
    (baseAf.extensions.length ? baseAf.extensions : defaultSpec().auto_fetch!.extensions).join(", "),
  );
  const [afContentScan, setAfContentScan] = useState(baseAf.content_scan);
  /** Which folder box has the Hub folder browser open: the library, or a login row. */
  const [picker, setPicker] = useState<null | "library" | number>(null);
  const [tried, setTried] = useState(false);

  const nameBox = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start" });
    // A new machine starts with the cursor in the (empty) name box: naming it is the first job.
    if (!initial) nameBox.current?.focus({ preventScroll: true });
  }, [initial]);

  const isFtp = transport === "ftp";
  const storedUsers = new Set([...(initial?.ftp_accounts.map((a) => a.username) ?? []), ...(initial?.ftp_username ? [initial.ftp_username] : [])]);
  const isSaved = (l: LoginRow) => initial !== undefined && storedUsers.has(l.username.trim());

  const updateLogin = (i: number, patch: Partial<LoginRow>) =>
    setLogins((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const addLogin = () =>
    setLogins((rows) =>
      rows.length >= MAX_FTP_LOGINS
        ? rows
        : [...rows, { slot: rows.length + 1, username: "", password: "", home_path: "", show: false }],
    );
  const removeLogin = (i: number) => {
    setPicker(null);
    setLogins((rows) => rows.filter((_, j) => j !== i));
  };

  // Rows that carry something (blank trailing rows are ignored on save).
  const filled = logins.filter((l) => l.username.trim() !== "" || l.password.trim() !== "" || l.home_path.trim() !== "");

  const portN = wholeNumber(tcpPort);
  const triggerN = wholeNumber(afTrigger);

  // The first thing wrong, as a sentence — shown by Save so the person knows why.
  const users = filled.map((l) => l.username.trim().toLowerCase());
  const problem: string | null =
    name.trim() === ""
      ? "Give the machine a name."
      : isFtp
        ? libraryPath.trim() === ""
          ? "An Ethernet Fanuc needs a program library folder on the Hub PC (its default FTP home)."
          : filled.length === 0
            ? "Add at least one FTP login — the control signs in with it."
            : filled.some((l) => l.username.trim() === "")
              ? "Every FTP login needs a username."
              : new Set(users).size !== users.length
                ? "Two FTP logins cannot share a username."
                : (() => {
                    const bad = filled.find((l) => l.password.trim() === "" && !isSaved(l));
                    return bad ? `Enter a password for the new FTP login '${bad.username.trim()}'.` : null;
                  })()
        : converterIp.trim() === ""
          ? "Enter the serial converter's IP address."
          : !(portN >= 1 && portN <= 65535)
            ? "The converter's TCP port must be a whole number from 1 to 65535."
            : afEnabled && !(triggerN >= 1 && triggerN <= 99999)
              ? "The trigger program number must be from 1 to 99999."
              : afEnabled && libraryPath.trim() === ""
                ? "Remote request needs a program library folder to fetch from."
                : null;

  const submit = () => {
    setTried(true);
    if (problem) return;
    const ftp_accounts = isFtp
      ? filled.map((l, i) => ({
          slot: i + 1, // the Hub reassigns by order; sent for completeness
          username: l.username.trim(),
          // Empty on a saved login = keep the Hub's stored password.
          password: l.password.trim(),
          home_path: l.home_path.trim() === "" ? null : l.home_path.trim(),
        }))
      : [];
    onSubmit({
      name: name.trim(),
      converter_ip: converterIp.trim(),
      tcp_port: Number.isFinite(portN) ? portN : base.tcp_port,
      baud,
      data_bits: dataBits,
      stop_bits: stopBits,
      parity,
      flow_control: flow,
      framing,
      notes: notes.trim() === "" ? null : notes.trim(),
      library_path: libraryPath.trim() === "" ? null : libraryPath.trim(),
      transport,
      // The logins list supersedes the legacy single pair.
      ftp_username: null,
      ftp_password: null,
      ftp_accounts,
      auto_fetch: {
        // Remote request is serial-only; an FTP machine always saves it off.
        enabled: isFtp ? false : afEnabled,
        trigger_program: Number.isFinite(triggerN) ? triggerN : baseAf.trigger_program,
        arm_mode: afMode,
        send_delay_secs: wholeNumber(afDelay) || baseAf.send_delay_secs,
        arm_timeout_secs: wholeNumber(afTimeout) || baseAf.arm_timeout_secs,
        extensions: afExts
          .split(",")
          .map((e) => e.trim())
          .filter((e) => e !== ""),
        content_scan: afContentScan,
      },
    });
  };

  const ip = converterIp.trim();
  const ipLooksUsable = /^[A-Za-z0-9.-]+$/.test(ip);

  return (
    <section ref={top} className={`${card} space-y-4`}>
      <h2 className="text-lg font-semibold">{initial ? `Edit ${initial.name}` : "Add a machine"}</h2>

      <div>
        <label className={label} htmlFor={id("name")}>
          Name
        </label>
        <input
          id={id("name")}
          ref={nameBox}
          className={field}
          value={name}
          maxLength={80}
          placeholder={initial ? "" : "e.g. LATHE-2"}
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div>
        <label className={label} htmlFor={id("transport")}>
          Transport
        </label>
        <select
          id={id("transport")}
          className={field}
          value={transport}
          onChange={(e) => {
            const t = e.target.value;
            setTransport(t);
            setPicker(null);
            // Switching to FTP with no logins yet: start one, with the machine name as a suggested username.
            if (t === "ftp" && logins.length === 0) {
              setLogins([{ slot: 1, username: name.trim(), password: "", home_path: "", show: false }]);
            }
          }}
        >
          <option value="serial">serial (RS-232 via converter)</option>
          <option value="ftp">ftp (Ethernet Fanuc dials in)</option>
        </select>
      </div>

      {!isFtp && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor={id("ip")}>
                Converter IP
              </label>
              <input
                id={id("ip")}
                className={`${field} font-mono`}
                value={converterIp}
                inputMode="decimal"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="192.168.0.50"
                onChange={(e) => setConverterIp(e.target.value)}
              />
            </div>
            <div>
              <label className={label} htmlFor={id("port")}>
                TCP port
              </label>
              <input
                id={id("port")}
                className={`${field} font-mono`}
                inputMode="numeric"
                value={tcpPort}
                onChange={(e) => setTcpPort(e.target.value)}
              />
            </div>
          </div>
          {ip !== "" && ipLooksUsable && (
            <p className="text-sm">
              <a
                className="font-medium text-accent underline"
                href={`http://${ip}/`}
                target="_blank"
                rel="noreferrer"
              >
                Open converter settings
              </a>
              <span className="text-muted"> — works when this phone/PC is on the shop network.</span>
            </p>
          )}

          <div>
            <label className={label} htmlFor={id("flow")}>
              Flow control (affects how programs are sent)
            </label>
            <select id={id("flow")} className={field} value={flow} onChange={(e) => setFlow(e.target.value)}>
              {FLOW_OPTIONS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-muted">
              XON/XOFF waits for the CNC's DC1 and pauses on DC3 — use it for a control that drives the link (e.g.
              Fanuc PRM 0102 = 0). None blasts with no pacing.
            </p>
          </div>

          <div>
            <label className={label} htmlFor={id("framing")}>
              Program framing (affects how programs are sent)
            </label>
            <select id={id("framing")} className={field} value={framing} onChange={(e) => setFraming(e.target.value)}>
              {FRAMING_OPTIONS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-muted">
              % framed adds the % start and end lines if the file lacks them. Pick "No % lines" only for a control that
              rejects them.
            </p>
          </div>

          {/* Remote request: the operator punches the trigger program at the control and
              the Hub streams back the file its first comment names. Serial only. */}
          <label className="flex min-h-[44px] mouse:min-h-8 items-center gap-3 text-base">
            <input
              type="checkbox"
              className="h-5 w-5 accent-accent mouse:h-4 mouse:w-4"
              checked={afEnabled}
              onChange={(e) => setAfEnabled(e.target.checked)}
            />
            Remote request (auto program fetch)
          </label>
          {afEnabled && (
            <div className="space-y-3 border-l-4 border-accent pl-3">
              <p className="text-sm text-muted">
                The Hub listens on this machine's port whenever no transfer is running. The operator punches trigger
                program O{String(Number.isFinite(triggerN) ? triggerN : 0).padStart(4, "0")} with the wanted program in
                its first comment — e.g. <code>N100 (O0032)</code> — and the matching file from the library folder below
                is sent back automatically. Needs a library folder.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={label} htmlFor={id("af-trigger")}>
                    Trigger program number
                  </label>
                  <input
                    id={id("af-trigger")}
                    className={`${field} font-mono`}
                    inputMode="numeric"
                    value={afTrigger}
                    onChange={(e) => setAfTrigger(e.target.value)}
                  />
                </div>
                <div>
                  <label className={label} htmlFor={id("af-mode")}>
                    Start mode
                  </label>
                  <select id={id("af-mode")} className={field} value={afMode} onChange={(e) => setAfMode(e.target.value)}>
                    <option value="dc1">DC1 — send when READ is pressed</option>
                    <option value="delay">Delay — send after a fixed pause</option>
                  </select>
                </div>
                {afMode === "dc1" ? (
                  <div>
                    <label className={label} htmlFor={id("af-timeout")}>
                      DC1 wait limit (seconds)
                    </label>
                    <input
                      id={id("af-timeout")}
                      className={`${field} font-mono`}
                      inputMode="numeric"
                      value={afTimeout}
                      onChange={(e) => setAfTimeout(e.target.value)}
                    />
                  </div>
                ) : (
                  <div>
                    <label className={label} htmlFor={id("af-delay")}>
                      Send delay (seconds)
                    </label>
                    <input
                      id={id("af-delay")}
                      className={`${field} font-mono`}
                      inputMode="numeric"
                      value={afDelay}
                      onChange={(e) => setAfDelay(e.target.value)}
                    />
                  </div>
                )}
                <div>
                  <label className={label} htmlFor={id("af-exts")}>
                    Preferred extensions (tie-break order)
                  </label>
                  <input
                    id={id("af-exts")}
                    className={`${field} font-mono`}
                    value={afExts}
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder=".nc, .txt, .cnc"
                    onChange={(e) => setAfExts(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted">Any extension matches; this only decides which wins a tie.</p>
                </div>
              </div>
              <label className="flex min-h-[44px] mouse:min-h-8 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-accent mouse:h-4 mouse:w-4"
                  checked={afContentScan}
                  onChange={(e) => setAfContentScan(e.target.checked)}
                />
                Search inside files when no file name carries the program number
              </label>
            </div>
          )}
        </>
      )}

      {/* FTP: up to 3 logins (Fanuc Host 1/2/3), each its own home folder. */}
      {isFtp && (
        <div className="space-y-3 border-l-4 border-accent pl-3">
          <p className="text-sm text-muted">
            FTP logins (up to {MAX_FTP_LOGINS}) — one per Fanuc host. Each can use its own home folder; leave a folder
            blank to use the library folder below. A login sees only its own folder.
          </p>
          {logins.map((row, i) => (
            <div key={i} className="space-y-3 rounded-lg border border-edge bg-field p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-muted">Host {i + 1}</span>
                {logins.length > 1 && (
                  <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={() => removeLogin(i)}>
                    Remove this login
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={label} htmlFor={id(`u${i}`)}>
                    Username
                  </label>
                  <input
                    id={id(`u${i}`)}
                    className={`${field} font-mono`}
                    value={row.username}
                    autoCapitalize="none"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={i === 0 ? name.trim() || "machine name" : "login name"}
                    onChange={(e) => updateLogin(i, { username: e.target.value })}
                  />
                </div>
                <div>
                  <label className={label} htmlFor={id(`p${i}`)}>
                    Password
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={id(`p${i}`)}
                      className={`${field} min-w-0 font-mono`}
                      type={row.show ? "text" : "password"}
                      value={row.password}
                      autoComplete="new-password"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={isSaved(row) ? "leave empty to keep the saved password" : "required"}
                      onChange={(e) => updateLogin(i, { password: e.target.value })}
                    />
                    <button
                      type="button"
                      className={`${secondaryButton} min-h-[44px] mouse:min-h-8 shrink-0`}
                      onClick={() => updateLogin(i, { show: !row.show })}
                    >
                      {row.show ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>
              </div>
              <div>
                <label className={label} htmlFor={id(`h${i}`)}>
                  Home folder on the Hub PC (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    id={id(`h${i}`)}
                    className={`${field} min-w-0 font-mono`}
                    value={row.home_path}
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="blank = use the library folder below"
                    onChange={(e) => updateLogin(i, { home_path: e.target.value })}
                  />
                  <button
                    type="button"
                    className={`${secondaryButton} min-h-[44px] mouse:min-h-8 shrink-0`}
                    onClick={() => setPicker(picker === i ? null : i)}
                  >
                    Browse the Hub PC…
                  </button>
                </div>
                {picker === i && (
                  <div className="mt-2">
                    <HubFolderPicker
                      shopId={shopId}
                      hubId={hubId}
                      startPath={row.home_path}
                      onPick={(p) => {
                        updateLogin(i, { home_path: p });
                        setPicker(null);
                      }}
                      onClose={() => setPicker(null)}
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
          {logins.length < MAX_FTP_LOGINS && (
            <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={addLogin}>
              + Add login (Host {logins.length + 1})
            </button>
          )}
        </div>
      )}

      {/* Serial line settings: a record, not a control. */}
      {!isFtp && (
        <div className="space-y-3">
          <button
            type="button"
            className="min-h-[44px] mouse:min-h-8 text-sm font-medium text-muted hover:text-primary"
            aria-expanded={showRef}
            onClick={() => setShowRef((v) => !v)}
          >
            {showRef ? "▾" : "▸"} Serial settings (baud / parity / stop)
          </button>
          {showRef && (
            <div className="space-y-3 border-l-4 border-edge pl-3">
              <p className="text-sm text-muted">
                The line settings are set on the converter (its own settings page) and on the control — the software
                cannot change them; save the same values here as a record. A parity / stop-bit / data-bit mismatch shows
                up as corrupt <em>receive</em> (send stays clean because ASCII is 7-bit). Baud also times the post-send
                drain, so keep it accurate.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={label} htmlFor={id("baud")}>
                    Baud
                  </label>
                  <select id={id("baud")} className={field} value={baud} onChange={(e) => setBaud(Number(e.target.value))}>
                    {Array.from(new Set([...BAUD_OPTIONS, baud]))
                      .sort((a, b) => a - b)
                      .map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor={id("data")}>
                    Data bits
                  </label>
                  <select
                    id={id("data")}
                    className={field}
                    value={dataBits}
                    onChange={(e) => setDataBits(Number(e.target.value))}
                  >
                    {Array.from(new Set([...DATA_BITS_OPTIONS, dataBits]))
                      .sort((a, b) => a - b)
                      .map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor={id("stop")}>
                    Stop bits
                  </label>
                  <select
                    id={id("stop")}
                    className={field}
                    value={stopBits}
                    onChange={(e) => setStopBits(Number(e.target.value))}
                  >
                    {Array.from(new Set([...STOP_BITS_OPTIONS, stopBits]))
                      .sort((a, b) => a - b)
                      .map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor={id("parity")}>
                    Parity
                  </label>
                  <select id={id("parity")} className={field} value={parity} onChange={(e) => setParity(e.target.value)}>
                    {Array.from(new Set([...PARITIES, parity])).map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div>
        <label className={label} htmlFor={id("lib")}>
          {isFtp ? "Program library folder (default FTP home)" : "Program library folder"}
        </label>
        <div className="flex gap-2">
          <input
            id={id("lib")}
            className={`${field} min-w-0 font-mono`}
            value={libraryPath}
            autoCapitalize="none"
            spellCheck={false}
            placeholder={isFtp ? "e.g. D:\\NC\\haas-vf2 — required" : "e.g. D:\\NC\\haas-vf2"}
            onChange={(e) => setLibraryPath(e.target.value)}
          />
          <button
            type="button"
            className={`${secondaryButton} min-h-[44px] mouse:min-h-8 shrink-0`}
            onClick={() => setPicker(picker === "library" ? null : "library")}
          >
            Browse the Hub PC…
          </button>
        </div>
        <p className="mt-1 text-xs text-muted">
          {isFtp
            ? "The folder on the Hub PC the control reads from and writes to — the default home for logins without their own folder."
            : "The folder on the Hub PC holding this machine's programs."}
        </p>
        {picker === "library" && (
          <div className="mt-2">
            <HubFolderPicker
              shopId={shopId}
              hubId={hubId}
              startPath={libraryPath}
              onPick={(p) => {
                setLibraryPath(p);
                setPicker(null);
              }}
              onClose={() => setPicker(null)}
            />
          </div>
        )}
      </div>

      <div>
        <label className={label} htmlFor={id("notes")}>
          Notes
        </label>
        <input
          id={id("notes")}
          className={field}
          value={notes}
          placeholder="optional"
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      {tried && problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${primaryButton} min-h-[44px] mouse:min-h-8 w-auto`} disabled={busy} onClick={submit}>
          {busy ? "Saving…" : initial ? "Save" : "Add machine"}
        </button>
        <button type="button" className={`${secondaryButton} min-h-[44px] mouse:min-h-8`} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </section>
  );
}
