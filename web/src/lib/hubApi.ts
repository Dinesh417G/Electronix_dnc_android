// Setting up a shop Hub from the app: its machines (with FTP logins and remote
// request), its FTP server, a LAN scan, its PC library folders and its logs.
//
// Every call here goes app → ElectronIx Cloud → the Hub's one WebSocket → the
// Hub runs its own control request (the same one the desktop app makes on the
// Hub PC) → back. The contract is `.claude/session/artifacts/contract-hub-call.md`
// (ex-api `hubs.rs` hub_call, dnc-daemon `cloud.rs`).
//
// FTP passwords are never sent back from the Hub: a machine read from here has
// every `ftp_accounts[i].password` empty. On an update, leave a password empty to
// keep the one the Hub has; type one to change it.

import { TRANSFERS_CHANGED, call } from "./api";

// ─── shapes (dnc_core::control, as the Hub answers them) ─────────────────────

/** One FTP login on a machine (up to 3: Fanuc Host 1/2/3), each its own home folder. */
export interface FtpAccount {
  /** 1..3, assigned by the Hub on save (ignored on input). */
  slot: number;
  username: string;
  /** Always "" when read from the Hub. On update: "" = keep the stored password. */
  password: string;
  /** This login's home folder on the Hub PC; null/blank = the machine's library folder. */
  home_path: string | null;
}

/** Remote request (auto program fetch) for a serial machine — docs/remote-request.md. */
export interface AutoFetch {
  enabled: boolean;
  /** Trigger program number the operator punches (default 6666 → O6666). */
  trigger_program: number;
  /** "dc1" (wait for the control's DC1, bounded) | "delay" (fixed pause). */
  arm_mode: string;
  send_delay_secs: number;
  arm_timeout_secs: number;
  /** Preferred extensions, a tie-break order (any extension matches). */
  extensions: string[];
  /** Search inside files when no file name carries the number. */
  content_scan: boolean;
}

/** A machine in the Hub's own registry. `id` is the Hub's id, not the cloud's. */
export interface HubMachineInfo {
  id: number;
  name: string;
  converter_ip: string;
  tcp_port: number;
  /** Reference only: the line settings live on the converter (or the control). */
  baud: number;
  data_bits: number;
  stop_bits: number;
  /** none | even | odd | space | mark */
  parity: string;
  /** xon_xoff | none */
  flow_control: string;
  notes: string | null;
  /** Folder on the Hub PC holding this machine's programs (its library). */
  library_path: string | null;
  /** "serial" (through a converter) | "ftp" (the control dials in to the Hub). */
  transport: string;
  ftp_username: string | null;
  /** Always null from the Hub. */
  ftp_password: string | null;
  ftp_accounts: FtpAccount[];
  auto_fetch: AutoFetch;
  /** "percent" (%…% frame) | "none" (body only). */
  framing: string;
}

/** What to save for a machine (dnc_core::control::MachineSpec). */
export interface HubMachineSpec {
  name: string;
  converter_ip: string;
  tcp_port: number;
  baud: number;
  data_bits: number;
  stop_bits: number;
  parity: string;
  flow_control: string;
  notes: string | null;
  library_path: string | null;
  transport: string;
  ftp_username: string | null;
  ftp_password: string | null;
  ftp_accounts: FtpAccount[];
  /** null = leave the stored settings unchanged. */
  auto_fetch: AutoFetch | null;
  /** null = leave the stored setting unchanged. */
  framing: string | null;
}

/** The Hub's FTP server (the CNC controls are the clients that dial in). */
export interface FtpServerStatus {
  enabled: boolean;
  /** Actually bound and accepting right now. */
  listening: boolean;
  /** host:port, e.g. 0.0.0.0:21 */
  addr: string;
  pasv_start: number;
  pasv_end: number;
  /** Why it is not listening (port 21 in use, needs elevation …). */
  error: string | null;
  machine_count: number;
}

export interface FtpLogEntry {
  ts_ms: number;
  /** info | auth | data | warn | error */
  level: string;
  user: string | null;
  message: string;
}

export type FlowEvent =
  | { kind: "started"; flow_control: string; lines_total: number }
  | { kind: "waiting_initial_xon" }
  | { kind: "initial_xon_seen" }
  | { kind: "initial_xon_timeout" }
  | { kind: "paused"; lines_sent: number; lines_total: number }
  | { kind: "resumed"; paused_ms: number }
  | { kind: "resume_timeout" }
  | { kind: "link_closed_while_paused" }
  | { kind: "aborted"; reason: string }
  | { kind: "completed"; bytes_sent: number; lines_sent: number; pauses: number }
  | { kind: "upload_rejected"; received_bytes: number; non_ascii_bytes: number; reason: string; hint: string; preview: string }
  | { kind: "upload_received"; bytes: number; warning?: string | null }
  | { kind: "remote_request_received"; trigger: number; target: number | null }
  | { kind: "remote_request_not_found"; target: number; files_seen: number; content_scan: boolean }
  | { kind: "remote_request_armed"; target: number; file: string; mode: string; wait_secs: number }
  | { kind: "remote_request_sending"; target: number; file: string }
  | { kind: "remote_request_completed"; target: number; file: string; bytes: number }
  | { kind: "remote_request_timed_out"; target: number; waited_secs: number }
  | { kind: "remote_request_superseded"; old_target: number; new_target: number }
  | { kind: "remote_request_cancelled"; target: number; reason: string };

export interface FlowLogEntry {
  ts_ms: number;
  /** The Hub's machine id. */
  machine_id: number;
  message: string;
  event: FlowEvent;
}

/** One row of the Hub's own transfer history: desktop sends, receives, FTP, remote requests. */
export interface HubTransfer {
  id: number;
  machine_id: number;
  machine_name: string;
  /** "download" (PC → CNC) | "upload" (CNC → PC) */
  direction: string;
  /** "bulk" | "dripfeed" */
  mode: string;
  bytes: number;
  /** running | success | failed | cancelled */
  result: string;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface HubSession {
  id: number;
  name: string;
  state: string;
}

export type FoundKind = "serial_converter" | "fanuc_control" | "converter_by_mac" | "open_port";

export interface FoundDevice {
  ip: string;
  /** The port that answered; null when recognised by its MAC only. */
  port: number | null;
  kind: FoundKind;
  label: string;
  mac: string | null;
  hint: string | null;
}

export interface NetworkScan {
  /** The Hub PC's own address on each network — what an Ethernet Fanuc's FTP host needs. */
  this_pc: string[];
  scanned: string[];
  hosts_probed: number;
  ports: number[];
  found: FoundDevice[];
  /** Registered machines in range, deliberately not touched. */
  not_probed: { ip: string; port: number; machine: string }[];
  notes: string[];
  took_ms: number;
}

/** A scan just started. */
export interface ScanStarted {
  id: string;
  state: "running";
  /** The longest the Hub is given, in seconds. */
  limit_secs: number;
}

/** A scan as the server holds it. The Hub reports no progress: elapsed against the limit is all there is. */
export interface ScanStatus {
  id: string;
  state: "running" | "done" | "failed";
  elapsed_secs: number;
  limit_secs: number;
  /** `done` only: the Hub's answer. */
  result?: NetworkScan;
  /** `failed` only: why, in a sentence. */
  error?: string;
}

export interface LibraryEntry {
  name: string;
  is_dir: boolean;
  size: number;
  modified_ms: number;
}

export interface LibraryListing {
  /** The machine's library folder on the Hub PC. */
  root: string;
  /** Relative to root, "/"-separated; "" = the root. */
  path: string;
  entries: LibraryEntry[];
  /**
   * false = the machine's library folder is not on the Hub PC yet (entries is empty,
   * path is ""). `makeLibraryFolder(…, "")` creates it; New folder and Upload create it
   * too. Absent (a Hub older than this field) = the folder is there.
   */
  exists?: boolean;
  /**
   * Which folder was listed: the FTP login slot (1..3) asked for, or null = the machine's
   * library folder. Absent = a Hub older than FTP-login folders: it ignored the slot and
   * listed the library folder, so the app must not label that listing "Host N".
   */
  slot?: number | null;
}

/**
 * Which of a machine's folders a library call works in: an FTP login's slot (1..3, its
 * home folder — or the library folder when that login has none), or null/undefined =
 * the machine's library folder. The desktop's Library "Folder" choice (Host 1/2/3).
 */
export type LibrarySlot = number | null | undefined;
const withSlot = <T extends object>(body: T, slot: LibrarySlot) => (slot == null ? body : { ...body, slot });

export interface LibraryFile {
  name: string;
  path: string;
  size: number;
  sha256: string;
  content: string;
}

export interface FolderListing {
  /** Absolute on the Hub PC; "" = the list of drives. */
  path: string;
  parent: string | null;
  folders: { name: string; path: string }[];
}

/** Which libraries the shop works from (an owner's display choice). */
export type LibraryMode = "cloud" | "pc" | "both";

export interface ShopSettings {
  remote_send_enabled: boolean;
  library_mode: LibraryMode;
}

// ─── calls ───────────────────────────────────────────────────────────────────

const base = (shopId: number, hubId: number) => `/api/shops/${shopId}/hubs/${hubId}`;
const q = (params: Record<string, string | number | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined) s.set(k, String(v));
  const t = s.toString();
  return t ? `?${t}` : "";
};

export const listHubMachines = (shopId: number, hubId: number) =>
  call<{ machines: HubMachineInfo[] }>("GET", `${base(shopId, hubId)}/setup/machines`);

/**
 * Fired after a Hub machine is added, changed or removed from this app. The pages stay
 * mounted behind their tabs, so Library's PC folders (and the pickers) listen for it
 * instead of only reading the Hub's machines when they first open (bench 2026-11-23:
 * a machine added in Hub setup was missing from Library's machine list).
 */
export const HUB_MACHINES_CHANGED = "electronix:hub-machines-changed";

const machinesChanged = <T>(r: T): T => {
  window.dispatchEvent(new Event(HUB_MACHINES_CHANGED));
  return r;
};

export const addHubMachine = (shopId: number, hubId: number, spec: HubMachineSpec) =>
  call<{ machine: HubMachineInfo }>("POST", `${base(shopId, hubId)}/setup/machines`, spec).then(machinesChanged);

export const updateHubMachine = (shopId: number, hubId: number, id: number, spec: HubMachineSpec) =>
  call<{ machine: HubMachineInfo }>("POST", `${base(shopId, hubId)}/setup/machines/${id}`, spec).then(machinesChanged);

export const deleteHubMachine = (shopId: number, hubId: number, id: number) =>
  call<{ deleted: number }>("POST", `${base(shopId, hubId)}/setup/machines/${id}/delete`).then(machinesChanged);

export const getFtpServer = (shopId: number, hubId: number) =>
  call<FtpServerStatus>("GET", `${base(shopId, hubId)}/setup/ftp`);

export const setFtpServer = (
  shopId: number,
  hubId: number,
  cfg: { enabled: boolean; addr: string; pasv_start: number; pasv_end: number },
) => call<FtpServerStatus>("POST", `${base(shopId, hubId)}/setup/ftp`, cfg);

export const getFtpLog = (shopId: number, hubId: number, limit?: number) =>
  call<{ entries: FtpLogEntry[] }>("GET", `${base(shopId, hubId)}/logs/ftp${q({ limit })}`);

export const getFlowLog = (shopId: number, hubId: number, machineId?: number | null, limit?: number) =>
  call<{ entries: FlowLogEntry[] }>("GET", `${base(shopId, hubId)}/logs/flow${q({ machine_id: machineId, limit })}`);

export const getHubTransfers = (shopId: number, hubId: number, limit?: number) =>
  call<{ transfers: HubTransfer[] }>("GET", `${base(shopId, hubId)}/logs/transfers${q({ limit })}`);

export const getHubSessions = (shopId: number, hubId: number) =>
  call<{ sessions: HubSession[] }>("GET", `${base(shopId, hubId)}/sessions`);

/**
 * Start a network scan on the Hub. Answers at once with the scan's id: the Hub may take
 * minutes (up to `limit_secs`), longer than a request may be held, so the app checks
 * `getNetworkScan` every couple of seconds. Empty lists = the Hub's defaults.
 */
export const startNetworkScan = (shopId: number, hubId: number, ports: number[] = [], targets: string[] = []) =>
  call<ScanStarted>("POST", `${base(shopId, hubId)}/scan`, { ports, targets });

/** Where a scan is. Not found (404) once it is 10 minutes past its end, or after a server restart. */
export const getNetworkScan = (shopId: number, hubId: number, scanId: string) =>
  call<ScanStatus>("GET", `${base(shopId, hubId)}/scan/${encodeURIComponent(scanId)}`);

export const listLibrary = (shopId: number, hubId: number, machineId: number, path = "", slot?: LibrarySlot) =>
  call<LibraryListing>("GET", `${base(shopId, hubId)}/library${q({ machine_id: machineId, path, slot })}`);

export const readLibraryFile = (shopId: number, hubId: number, machineId: number, path: string, slot?: LibrarySlot) =>
  call<LibraryFile>("GET", `${base(shopId, hubId)}/library/file${q({ machine_id: machineId, path, slot })}`);

export const writeLibraryFile = (
  shopId: number,
  hubId: number,
  machineId: number,
  path: string,
  content: string,
  overwrite = false,
  slot?: LibrarySlot,
) =>
  call<{ path: string; size: number; sha256: string }>(
    "POST",
    `${base(shopId, hubId)}/library/file`,
    withSlot({ machine_id: machineId, path, content, overwrite }, slot),
  );

/** Make a folder in a machine's library. `path` "" = create the library folder itself. */
export const makeLibraryFolder = (shopId: number, hubId: number, machineId: number, path: string, slot?: LibrarySlot) =>
  call<{ path: string }>("POST", `${base(shopId, hubId)}/library/folder`, withSlot({ machine_id: machineId, path }, slot));

export const deleteLibraryEntry = (shopId: number, hubId: number, machineId: number, path: string, slot?: LibrarySlot) =>
  call<{ path: string }>("POST", `${base(shopId, hubId)}/library/delete`, withSlot({ machine_id: machineId, path }, slot));

export const renameLibraryEntry = (
  shopId: number,
  hubId: number,
  machineId: number,
  path: string,
  newName: string,
  slot?: LibrarySlot,
) =>
  call<{ path: string }>(
    "POST",
    `${base(shopId, hubId)}/library/rename`,
    withSlot({ machine_id: machineId, path, new_name: newName }, slot),
  );

/** Folders on the Hub PC, for picking a library folder. "" = the drives. */
export const browseHubFolders = (shopId: number, hubId: number, path = "") =>
  call<FolderListing>("GET", `${base(shopId, hubId)}/folders${q({ path })}`);

/**
 * Send a file from a machine's PC library folder (or, with `slot`, from that FTP login's
 * home folder). `machineId` is the CLOUD machine id.
 */
/**
 * Send a file from a machine's PC folder. `mode` "drip_feed" streams it line by line as the
 * control asks (serial machines; a Hub new enough to send from its own disk, 2026-11-24 —
 * which also lifts the 2 MB limit). "bulk" (default) is the ordinary send.
 */
export const sendPcFile = (
  shopId: number,
  machineId: number,
  path: string,
  slot?: LibrarySlot,
  mode: "bulk" | "drip_feed" = "bulk",
) =>
  call<{ transfer_id: number }>(
    "POST",
    `/api/shops/${shopId}/machines/${machineId}/send-file`,
    withSlot(mode === "bulk" ? { path } : { path, mode }, slot),
  ).then((r) => {
    window.dispatchEvent(new Event(TRANSFERS_CHANGED));
    return r;
  });

export const getShopSettings = (shopId: number) => call<ShopSettings>("GET", `/api/shops/${shopId}/settings`);

export const saveShopSettings = (shopId: number, s: Partial<ShopSettings>) =>
  call<ShopSettings>("POST", `/api/shops/${shopId}/settings`, s);

/** A sensible new machine, like the desktop form's defaults. */
export function defaultSpec(transport: "serial" | "ftp" = "serial"): HubMachineSpec {
  return {
    name: "",
    converter_ip: "",
    tcp_port: 4196,
    baud: 9600,
    data_bits: 8,
    stop_bits: 1,
    parity: "none",
    flow_control: "xon_xoff",
    notes: null,
    library_path: null,
    transport,
    ftp_username: null,
    ftp_password: null,
    ftp_accounts: [],
    auto_fetch: {
      enabled: false,
      trigger_program: 6666,
      arm_mode: "dc1",
      send_delay_secs: 20,
      arm_timeout_secs: 60,
      extensions: [".nc", ".txt", ".cnc"],
      content_scan: true,
    },
    framing: "percent",
  };
}

/** Turn a machine read from the Hub into a spec for its edit form. */
export function specOf(m: HubMachineInfo): HubMachineSpec {
  return {
    name: m.name,
    converter_ip: m.converter_ip,
    tcp_port: m.tcp_port,
    baud: m.baud,
    data_bits: m.data_bits,
    stop_bits: m.stop_bits,
    parity: m.parity,
    flow_control: m.flow_control,
    notes: m.notes,
    library_path: m.library_path,
    transport: m.transport,
    ftp_username: null,
    ftp_password: null,
    ftp_accounts: m.ftp_accounts.map((a) => ({ ...a, password: "" })),
    auto_fetch: m.auto_fetch,
    framing: m.framing,
  };
}
