// Client for the ElectronIx Cloud API (crates/ex-api). Replaces the desktop app's
// Tauri `invoke` bridge: same idea — one typed function per endpoint — but over
// HTTP with a Bearer token, so it works from any phone or browser.
//
// Every API error body is {"error": "<a sentence>"}; that sentence is what the
// screen shows. A 401 signs this device out so the app falls back to sign-in.

import { markReachable } from "./pwa";

export type Role = "owner" | "programmer" | "operator";

export interface Shop {
  id: number;
  name: string;
  role: Role;
}

export interface Me {
  user: { id: number; email: string | null };
  shops: Shop[];
  /** Shops in `shops` being deleted (frozen). Absent from a server older than shop deletion. */
  deleting?: ShopDeletion[];
}

/** A shop an owner has asked to delete (crates/ex-api/src/deletion.rs). */
export interface ShopDeletion {
  shop_id: number;
  /** Unix seconds. */
  requested_at: number;
  /** Unix seconds: removed for good after this. */
  purge_after: number;
  /** The same day in words, India time: "11 January 2027". */
  purge_date: string;
  /** The caller is an owner and may undo it. */
  can_undo: boolean;
}

/** One line of the library list. */
export interface Program {
  id: number;
  name: string;
  /** O-number digits as written, e.g. "0032". */
  o_number: string | null;
  /** First ( … ) comment in the program — usually the part name. */
  comment: string | null;
  latest_rev: number;
  /** The revision a machine may be sent; null = none released. */
  released_rev: number | null;
  /** Unix seconds. */
  created_at: number;
  updated_at: number;
  /**
   * The cloud-library folder the program is filed in: "/"-separated, "" = the top.
   * Absent from a server older than cloud folders (= the top). A name stays unique in
   * the whole shop, folders or not.
   */
  folder?: string;
}

/** One level of the cloud library (owner's choice 2026-11-23: real cloud folders). */
export interface CloudFolderListing {
  /** The folder listed: "/"-separated, "" = the top of the cloud library. */
  path: string;
  /** Its direct sub-folders, sorted by name. */
  folders: { name: string; path: string; updated_at: number }[];
  /** The programs filed directly in it, sorted by name. */
  programs: Program[];
}

export type RevState = "draft" | "approved";
export type RevSource = "upload" | "generated" | "machine";

export interface Revision {
  rev: number;
  state: RevState;
  released: boolean;
  source: RevSource;
  bytes: number;
  lines: number;
  o_number: string | null;
  sha256: string;
  note: string;
  frame_warning: string | null;
  created_by: string | null;
  created_at: number;
  approved_by: string | null;
  approved_at: number | null;
}

export interface ProgramDetail extends Program {
  released_by: string | null;
  released_at: number | null;
  /** Newest first. */
  revisions: Revision[];
}

export interface RevisionContent extends Revision {
  content: string;
}

export interface Saved {
  program: ProgramDetail;
  rev: number;
  /** Said to the person; did not stop the upload. */
  notices: string[];
}

export interface DiffLine {
  kind: "same" | "removed" | "added";
  old: number | null;
  new: number | null;
  text: string;
}

export interface Comparison {
  from: number;
  to: number;
  added: number;
  removed: number;
  identical: boolean;
  /** e.g. "CRLF → LF" when only the line endings differ. */
  line_endings: string | null;
  hunks: { lines: DiffLine[] }[];
  truncated: boolean;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const TOKEN_KEY = "electronix.cloud.token";

// The sign-in token: a session from an emailed code (`exs_…`), or a development
// token (EX_DEV_AUTH servers only). Either way one string, sent as a Bearer token.
// Storage can be unavailable (private windows, blocked site data); the app must
// still work for the current tab, so it falls back to memory deliberately.
let memoryToken: string | null = null;

function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? memoryToken;
  } catch {
    return memoryToken;
  }
}

/** Keep the token from a sign-in (email code or development). */
export function setToken(token: string): void {
  memoryToken = token;
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* kept in memory only for this tab */
  }
}

/** Forget this device's token without asking the server (it already refused it). */
function forgetToken(): void {
  memoryToken = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* nothing stored */
  }
}

/** The token to send, or none. */
export async function accessToken(): Promise<string | null> {
  return storedToken();
}

/** Sign this device out: the server ends the session, then the token is
 *  forgotten — even when the server cannot be reached, so the button always
 *  works on this device. */
export async function signOut(): Promise<void> {
  const token = storedToken();
  if (token) {
    try {
      await fetch("/api/auth/sign-out", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    } catch {
      /* offline: the session runs out on its own */
    }
  }
  forgetToken();
}

/** End every session this person has (a lost phone). This device signs out too. */
export async function signOutEverywhere(): Promise<number> {
  const { ended } = await call<{ ended: number }>("POST", "/api/auth/sign-out-everywhere");
  forgetToken();
  return ended;
}

/** Fired on `window` (detail: the server's sentence) when a call answers 402. */
export const PLAN_REQUIRED_EVENT = "electronix:plan-required";

export async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const token = await accessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    markReachable(false);
    throw new ApiError(0, "cannot reach the ElectronIx server — check your internet connection");
  }
  markReachable(true);

  if (!res.ok) {
    let message = `the server answered ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data?.error === "string") message = data.error;
    } catch {
      /* not JSON — keep the status sentence */
    }
    // The server refused the token: forget it here (no sign-out call — that would
    // be refused the same way).
    if (res.status === 401) forgetToken();
    // The shop's plan does not include this: the app shell offers the plan page.
    if (res.status === 402) window.dispatchEvent(new CustomEvent(PLAN_REQUIRED_EVENT, { detail: message }));
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

export const getMe = () => call<Me>("GET", "/api/me");

// ─── deleting a shop or an account (crates/ex-api/src/deletion.rs) ───────────

/** Fired on `window` when the shop list changed elsewhere (a shop deleted or
 *  brought back): the app reloads /api/me. */
export const SHOPS_CHANGED = "electronix:shops-changed";

/** Start the shop's 30-day deletion. `name` is the shop's name, typed to confirm. */
export const deleteShop = (shopId: number, name: string) =>
  call<{ deletion: ShopDeletion }>("POST", `/api/shops/${shopId}/delete`, { name }).then((r) => {
    window.dispatchEvent(new Event(SHOPS_CHANGED));
    return r.deletion;
  });

export const undoShopDeletion = (shopId: number) =>
  call<{ undone: boolean }>("POST", `/api/shops/${shopId}/delete/undo`, {}).then(() => {
    window.dispatchEvent(new Event(SHOPS_CHANGED));
  });

/** Download every revision of every program as a zip (owners; also while the shop is being deleted). */
export async function downloadShopExport(shopId: number): Promise<void> {
  const token = await accessToken();
  let res: Response;
  try {
    res = await fetch(`/api/shops/${shopId}/export`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ApiError(0, "cannot reach the ElectronIx server — check your internet connection");
  }
  if (!res.ok) {
    let message = `the server answered ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data?.error === "string") message = data.error;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = `electronix-shop-${shopId}-programs.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Delete this person's account for good. On success this device is signed out too. */
export async function deleteMyAccount(): Promise<void> {
  await call<{ sessions_ended: number; shops_left: number }>("POST", "/api/account/delete", {});
  forgetToken();
}

export const createShop = (name: string) => call<Shop>("POST", "/api/shops", { name });

export const listPrograms = (shopId: number, q = "") =>
  call<{ programs: Program[] }>(
    "GET",
    `/api/shops/${shopId}/programs${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
  ).then((r) => r.programs);

const programPath = (shopId: number, programId: number) => `/api/shops/${shopId}/programs/${programId}`;

/** A new program; the file becomes revision 1, a draft. `folder` must exist ("" = the top). */
export const createProgram = (
  shopId: number,
  name: string,
  content: string,
  note = "",
  source: "upload" | "generated" = "upload",
  folder = "",
) =>
  call<Saved>("POST", `/api/shops/${shopId}/programs`, {
    name,
    content,
    note,
    source,
    ...(folder ? { folder } : {}),
  });

// ─── cloud-library folders ────────────────────────────────────────────────────
// Rules (ex-api): paths are "/"-separated names, "" = the top; no "", ".", ".." or "\"
// segment, no control characters, at most 500 characters. Anyone in the shop lists;
// a programmer or the owner makes, renames, deletes and moves. A folder is deleted only
// when empty (no programs, no sub-folders) — the same rule as the Hub's PC folders.

const libraryPath = (shopId: number) => `/api/shops/${shopId}/library`;

/** One level of the cloud library. A folder that is not there answers 404. */
export const listCloudFolder = (shopId: number, path = "") =>
  call<CloudFolderListing>("GET", `${libraryPath(shopId)}/folders${path ? `?path=${encodeURIComponent(path)}` : ""}`);

/** Make a folder (and any missing folders above it). Already there = 409. */
export const makeCloudFolder = (shopId: number, path: string) =>
  call<{ path: string }>("POST", `${libraryPath(shopId)}/folders`, { path });

/** Rename the last part of `path`; its programs and sub-folders move with it. */
export const renameCloudFolder = (shopId: number, path: string, newName: string) =>
  call<{ path: string }>("POST", `${libraryPath(shopId)}/folders/rename`, { path, new_name: newName });

/** Delete an EMPTY folder (409 "not empty" otherwise). */
export const deleteCloudFolder = (shopId: number, path: string) =>
  call<{ path: string }>("POST", `${libraryPath(shopId)}/folders/delete`, { path });

/** File a program in another folder (which must exist; "" = the top). */
export const moveProgram = (shopId: number, programId: number, folder: string) =>
  call<{ id: number; folder: string }>("POST", `/api/shops/${shopId}/programs/${programId}/move`, { folder });

export const addRevision = (
  shopId: number,
  programId: number,
  content: string,
  note = "",
  source: "upload" | "generated" = "upload",
) => call<Saved>("POST", `${programPath(shopId, programId)}/revisions`, { content, note, source });

export const getProgram = (shopId: number, programId: number) =>
  call<ProgramDetail>("GET", programPath(shopId, programId));

export const getRevision = (shopId: number, programId: number, rev: number) =>
  call<RevisionContent>("GET", `${programPath(shopId, programId)}/revisions/${rev}`);

/**
 * `simulated`: for an uploaded revision, the person says they checked it in a simulation (recorded).
 * A generated revision is approved only after a passing virtual machine check — the flag does not count.
 */
export const approveRevision = (shopId: number, programId: number, rev: number, simulated: boolean) =>
  call<ProgramDetail>("POST", `${programPath(shopId, programId)}/revisions/${rev}/approve`, { simulated });

/** One thing the virtual machine check wants the programmer to look at. */
export interface SimProblem {
  line: number | null;
  text: string;
}

/** One LinuxCNC move: `[Z, X radius]` like the backplot, with its place on the timeline. */
export interface SimMove {
  kind: "rapid" | "feed" | "arc";
  tool: number;
  end: [number, number];
  centre: [number, number] | null;
  rotation: number;
  start_s: number;
  duration_s: number;
}

/** Where a check found the tool in the wrong place: work coordinates, X as a diameter. */
export interface SimHit {
  move_index: number;
  kind: "rapid" | "feed" | "arc";
  tool: number;
  z: number;
  x_dia: number;
}

/** How many such points, and the first few. */
export interface SimHits {
  count: number;
  first: SimHit[];
}

/** A stored virtual machine check of one revision (docs/SIMULATION.md). */
export interface Simulation {
  /** The detailed judgement; the app reads the hits to mark them on the drawing. */
  evaluation: {
    inside_part: SimHits | null;
    past_part_end: SimHits | null;
    outside_travel: SimHits;
  } | null;
  passed: boolean;
  sim_version: string;
  machine: string;
  /** The shop's machine it ran on; null = the typical lathe (older results: absent). */
  profile_id?: number | null;
  refused: { line: number; reason: string } | null;
  problems: SimProblem[];
  warnings: { line: number; text: string }[];
  cycle_time_s: number | null;
  start: [number, number];
  path: SimMove[];
  path_truncated: boolean;
  checked_at: string;
}

/**
 * Run the virtual machine check on one of the shop's machines (`profileId`; omitted = its default,
 * or the typical lathe when it has none). Once per revision and machine: asking again returns the stored result.
 */
export const simulateRevision = (shopId: number, programId: number, rev: number, profileId?: number) =>
  call<Simulation>("POST", `${programPath(shopId, programId)}/revisions/${rev}/simulate`, {
    profile_id: profileId ?? null,
  });

/** The stored check of a revision on that machine as it is now; a 404 ApiError when it was not checked on it. */
export const getSimulation = (shopId: number, programId: number, rev: number, profileId?: number) =>
  call<Simulation>(
    "GET",
    `${programPath(shopId, programId)}/revisions/${rev}/simulation${profileId != null ? `?profile_id=${profileId}` : ""}`,
  );

/** One turret station's tool, as the virtual machine needs it. */
export interface TurretTool {
  number: number;
  nose_radius: number;
  tip: number;
}

/** A lathe for the virtual machine check (ex_sim::LatheMachine). Work coordinates, X as a diameter, mm. */
export interface LatheMachine {
  name: string;
  reference_x_dia: number;
  reference_z: number;
  travel_x_dia: [number, number];
  travel_z: [number, number];
  rapid_x_mm_min: number;
  rapid_z_mm_min: number;
  accel_mm_s2: number;
  max_rpm: number;
  tool_change_s: number;
  tools: TurretTool[];
}

/** One of the shop's lathes. */
export interface MachineProfile {
  id: number;
  name: string;
  is_default: boolean;
  machine: LatheMachine;
  updated_at: string;
}

export interface MachineProfiles {
  profiles: MachineProfile[];
  /** The typical lathe: a starting point for a new machine, and what a shop without machines is checked on. */
  typical: LatheMachine;
}

export const listMachineProfiles = (shopId: number) =>
  call<MachineProfiles>("GET", `/api/shops/${shopId}/machine-profiles`);

/**
 * Fired on `window` after a machine is added, changed or removed. Pages stay mounted behind their
 * tabs, so an open check panel would otherwise keep showing the machines it loaded first.
 */
export const PROFILES_CHANGED = "electronix:machine-profiles-changed";

/** Add (`id` omitted) or change a machine. */
export const saveMachineProfile = (
  shopId: number,
  id: number | null,
  name: string,
  machine: LatheMachine,
  isDefault: boolean,
) =>
  call<MachineProfile>(
    "POST",
    id == null ? `/api/shops/${shopId}/machine-profiles` : `/api/shops/${shopId}/machine-profiles/${id}`,
    { name, machine, is_default: isDefault },
  );

export const deleteMachineProfile = (shopId: number, id: number) =>
  call<MachineProfiles>("POST", `/api/shops/${shopId}/machine-profiles/${id}/delete`, {});

export const releaseRevision = (shopId: number, programId: number, rev: number) =>
  call<ProgramDetail>("POST", `${programPath(shopId, programId)}/revisions/${rev}/release`, {});

export const withdrawRelease = (shopId: number, programId: number) =>
  call<ProgramDetail>("POST", `${programPath(shopId, programId)}/withdraw`, {});

export const compareRevisions = (shopId: number, programId: number, from: number, to: number) =>
  call<Comparison>("GET", `${programPath(shopId, programId)}/compare?from=${from}&to=${to}`);

/** Development sign-in. Exists only when the server runs with EX_DEV_AUTH=1. */
export const devSignIn = (email: string) =>
  call<{ token: string; expires_at: number }>("POST", "/api/dev/token", { email });

// ─── people (crates/ex-api/src/members.rs) ──────────────────────────────────

export interface Member {
  user_id: number;
  email: string | null;
  role: Role;
  /** Unix seconds. */
  joined_at: number;
}

export interface Invitation {
  id: number;
  role: Role;
  label: string;
  created_by: string | null;
  created_at: number;
  expires_at: number;
}

export interface People {
  /** The caller's own user id. */
  you: number;
  members: Member[];
  /** Unused invitations — owners only; null for everyone else. */
  invitations: Invitation[] | null;
}

export interface InvitationCreated {
  invitation: Invitation;
  /** Shown once; the server keeps only its hash. */
  code: string;
  /** Grouped for reading out: abcd-efgh-… */
  code_display: string;
}

export interface InvitePreview {
  shop_id: number;
  shop_name: string;
  role: Role;
  label: string;
  expires_at: number;
  /** Set when the person is already in that shop. */
  current_role: Role | null;
}

export const getPeople = (shopId: number) => call<People>("GET", `/api/shops/${shopId}/members`);

export const createInvitation = (shopId: number, role: "programmer" | "operator", label: string) =>
  call<InvitationCreated>("POST", `/api/shops/${shopId}/invitations`, { role, label });

export const revokeInvitation = (shopId: number, invitationId: number) =>
  call<People>("POST", `/api/shops/${shopId}/invitations/${invitationId}/revoke`, {});

export const setMemberRole = (shopId: number, userId: number, role: Role) =>
  call<People>("POST", `/api/shops/${shopId}/members/${userId}/role`, { role });

export const removeMember = (shopId: number, userId: number) =>
  call<People>("POST", `/api/shops/${shopId}/members/${userId}/remove`, {});

export const leaveShop = (shopId: number) => call<{ left: boolean }>("POST", `/api/shops/${shopId}/leave`, {});

// The code goes in the body, never the URL, so it stays out of server logs.
export const previewInvitation = (code: string) => call<InvitePreview>("POST", "/api/invitations/preview", { code });

export const acceptInvitation = (code: string) => call<Shop>("POST", "/api/invitations/accept", { code });

// ─── backplot (crates/ex-gcode) ──────────────────────────────────────────────

export type MachineKind = "lathe" | "mill";
export type DecimalMode = "fanuc" | "calculator";

export interface PlotMove {
  kind: "rapid" | "feed" | "cycle" | "hole";
  /** 1-based line in the program text. */
  line: number;
  tool: number | null;
  /** Drawing plane: lathe [Z, X/2], mill [X, Y]. */
  points: [number, number][];
}

export interface Backplot {
  machine: MachineKind;
  decimal: DecimalMode;
  axes: [string, string];
  units: "mm" | "inch";
  moves: PlotMove[];
  bounds: [[number, number], [number, number]] | null;
  rapid_length: number;
  feed_length: number;
  warnings: { line: number; text: string }[];
  more_warnings: number;
  truncated: boolean;
}

/** `machine` omitted = the server guesses from the program. */
export const getBackplot = (program: string, machine: MachineKind | null, decimal: DecimalMode) =>
  call<Backplot>("POST", "/api/backplot", machine ? { program, machine, decimal } : { program, decimal });

// ─── setup sheets (crates/ex-api/src/setup.rs) ───────────────────────────────

export interface ToolRow {
  code: string;
  description: string;
  insert: string;
  notes: string;
}

export interface SetupSheet {
  machine: string;
  material: string;
  stock: string;
  workholding: string;
  work_offset: string;
  zero_point: string;
  tools: ToolRow[];
  notes: string;
  inspection: string;
  cycle_time_min: number | null;
}

export interface ToolCall {
  code: string;
  tool: number;
  offset: number | null;
  comment: string | null;
  line: number;
}

export interface SheetView {
  stored: { sheet: SetupSheet; for_rev: number; updated_by: string | null; updated_at: number } | null;
  /** The revision the program's tools below were read from. */
  facts_rev: number;
  machine: MachineKind;
  facts: { tools: ToolCall[]; work_offsets: string[] };
  /** Sheet vs program; null without a saved sheet. */
  check: { missing_from_sheet: string[]; not_in_program: string[] } | null;
  can_edit: boolean;
}

export const getSetupSheet = (shopId: number, programId: number) =>
  call<SheetView>("GET", `/api/shops/${shopId}/programs/${programId}/setup-sheet`);

export const saveSetupSheet = (shopId: number, programId: number, sheet: SetupSheet, forRev: number) =>
  call<SheetView>("POST", `/api/shops/${shopId}/programs/${programId}/setup-sheet`, { sheet, for_rev: forRev });

// ─── machines, Hubs, transfers (crates/ex-api/src/hubs.rs, transfers.rs) ─────

export interface Hub {
  id: number;
  name: string;
  agent_version: string | null;
  claimed_at: number | null;
  last_seen_at: number | null;
  online: boolean;
}

export interface Machine {
  id: number;
  name: string;
  kind: "serial" | "ftp";
  hub_id: number;
  hub_name: string;
  hub_online: boolean;
  present: boolean;
  /** The lathe profile this machine is, for the send-time check; null = not linked. */
  profile_id: number | null;
}

export type SendCheckState = "passed" | "failed" | "stale" | "not_checked" | "no_profile";

/** What the virtual machine check says about sending a program's released revision to a machine. */
export interface SendCheck {
  state: SendCheckState;
  rev: number;
  machine: string;
  profile_id: number | null;
  profile: string | null;
  checked_at: string | null;
  problems: string[];
  message: string;
}

export const getSendCheck = (shopId: number, machineId: number, programId: number) =>
  call<SendCheck>("GET", `/api/shops/${shopId}/machines/${machineId}/send-check?program_id=${programId}`);

export const linkMachineLathe = (shopId: number, machineId: number, profileId: number | null) =>
  call<{ machines: Machine[]; remote_send_enabled: boolean }>(
    "POST",
    `/api/shops/${shopId}/machines/${machineId}/lathe`,
    { profile_id: profileId },
  ).then((r) => r.machines);

export type TransferState = "queued" | "delivered" | "armed" | "sending" | "done" | "failed" | "cancelled";

export interface Transfer {
  id: number;
  machine_id: number;
  machine_name: string;
  /** null for a send from a PC library folder (no cloud program). */
  program_id: number | null;
  program_name: string;
  /** 0 for a PC-folder send. */
  rev: number;
  /** "library" = a cloud program; "pc_folder" = a file from the machine's PC library folder. */
  source: "library" | "pc_folder";
  /** The path inside the machine's PC library folder (pc_folder only). */
  local_path: string | null;
  /** "drip_feed" = streamed as the control asked for it (2026-11-24); absent from an older server = bulk. */
  mode?: "bulk" | "drip_feed";
  state: TransferState;
  detail: string;
  requested_by: string | null;
  created_at: number;
  updated_at: number;
}

export const listMachines = (shopId: number) =>
  call<{ machines: Machine[]; remote_send_enabled: boolean }>("GET", `/api/shops/${shopId}/machines`);

export const listHubs = (shopId: number) =>
  call<{ hubs: Hub[] }>("GET", `/api/shops/${shopId}/hubs`).then((r) => r.hubs);

/** Pair the Hub showing `code` on its screen. */
export const claimHub = (shopId: number, code: string, name: string) =>
  call<Hub>("POST", `/api/shops/${shopId}/hubs`, { code, name: name.trim() || null });

export const revokeHub = (shopId: number, hubId: number) =>
  call<{ hubs: Hub[] }>("POST", `/api/shops/${shopId}/hubs/${hubId}/revoke`, {}).then((r) => r.hubs);

/**
 * Fired on `window` after the shop's transfers changed (a send, a PC-folder send, a
 * cancel) so every transfer list on screen reloads at once instead of waiting for its
 * next poll. Dispatched inside the wrappers, so no caller can forget.
 */
export const TRANSFERS_CHANGED = "electronix:transfers-changed";

export const sendToMachine = (shopId: number, machineId: number, programId: number) =>
  call<{ transfer: Transfer; hub_online: boolean }>("POST", `/api/shops/${shopId}/machines/${machineId}/send`, {
    program_id: programId,
  }).then((r) => {
    window.dispatchEvent(new Event(TRANSFERS_CHANGED));
    return r;
  });

export const listTransfers = (shopId: number) =>
  call<{ transfers: Transfer[] }>("GET", `/api/shops/${shopId}/transfers`).then((r) => r.transfers);

export const cancelTransfer = (shopId: number, transferId: number) =>
  call<{ transfers: Transfer[] }>("POST", `/api/shops/${shopId}/transfers/${transferId}/cancel`, {}).then((r) => {
    window.dispatchEvent(new Event(TRANSFERS_CHANGED));
    return r.transfers;
  });

/** What `GET` and `POST /api/shops/:id/settings` return. `library_mode` is typed in hubApi.ts. */
export interface ShopSettings {
  remote_send_enabled: boolean;
  ai_drawings_allowed: boolean;
}

export const getShopSettings = (shopId: number) => call<ShopSettings>("GET", `/api/shops/${shopId}/settings`);

export const setRemoteSend = (shopId: number, enabled: boolean) =>
  call<ShopSettings>("POST", `/api/shops/${shopId}/settings`, { remote_send_enabled: enabled });

export const setAiDrawings = (shopId: number, allowed: boolean) =>
  call<ShopSettings>("POST", `/api/shops/${shopId}/settings`, { ai_drawings_allowed: allowed });

// ─── billing (crates/ex-api/src/billing.rs) ─────────────────────────────────

export type PaidPlan = "connect" | "shop";

export interface Price {
  /** Smallest unit of the currency (paise for INR). */
  amount_minor: number;
  currency: string;
  interval: string;
}

export interface PlanCard {
  key: "free" | PaidPlan;
  name: string;
  summary: string;
  features: string[];
  per_machine: boolean;
  /** Live price from the payment service; null for Free or when billing is not set up. */
  price: Price | null;
  /** Planning figure in rupees, only when billing is not set up. */
  indicative_inr: number | null;
}

/** Cloud storage each plan includes, in bytes (crates/ex-api/src/storage.rs). */
export interface StorageLimits {
  free: number;
  connect: number;
  shop: number;
}
/** The payment service the server is set up with (billing.rs, razorpay.rs). */
export type BillingProvider = "stripe" | "razorpay";

export interface PlansResponse {
  configured: boolean;
  live: boolean;
  /** null when billing is not set up. */
  provider: BillingProvider | null;
  plans: PlanCard[];
  storage_limits: StorageLimits;
}

/** A shop's cloud storage: programs, revisions, setup sheets, check results. */
export interface StorageUsage {
  used_bytes: number;
  /** null = no limit (payments not set up on this server). */
  limit_bytes: number | null;
}

export interface Entitlements {
  enforced: boolean;
  machine_link: boolean;
  machines: number | null;
  ai_drawing_reading: boolean;
  drawing_to_program: boolean;
}

export interface Subscription {
  /** The payment service's subscription id (Stripe's or Razorpay's). */
  stripe_subscription_id: string;
  provider: BillingProvider;
  plan: PaidPlan;
  quantity: number;
  status: string;
  current_period_end: number | null;
  cancel_at_period_end: boolean;
}

export interface ShopBilling {
  configured: boolean;
  live: boolean;
  entitlements: Entitlements;
  subscriptions: Subscription[];
  machines_reported: number;
  can_manage: boolean;
  has_billing_account: boolean;
  storage: StorageUsage;
}

/** Public: works before sign-in. */
export async function getPlans(): Promise<PlansResponse> {
  const res = await fetch("/api/billing/plans").catch(() => null);
  if (!res || !res.ok) throw new ApiError(res?.status ?? 0, "could not load the plans — check your connection");
  return (await res.json()) as PlansResponse;
}

export const getShopBilling = (shopId: number) => call<ShopBilling>("GET", `/api/shops/${shopId}/billing`);

/** A payment page to send the owner to: Stripe Checkout or Razorpay's subscription link. */
export const startCheckout = (shopId: number, plan: PaidPlan, machines?: number) =>
  call<{ url: string }>("POST", `/api/shops/${shopId}/billing/checkout`, { plan, machines }).then((r) => r.url);

/** Stripe's billing portal: machine count, card, invoices, cancel. */
export const openBillingPortal = (shopId: number) =>
  call<{ url: string }>("POST", `/api/shops/${shopId}/billing/portal`, {}).then((r) => r.url);

/** Stop a plan (or every plan) renewing; it stays on until the paid period ends. */
export const stopRenewing = (shopId: number, plan?: PaidPlan) =>
  call<{ ok: boolean }>("POST", `/api/shops/${shopId}/billing/cancel`, { plan });

/** The server refused because the shop's plan does not include this. */
export const isPlanRequired = (e: unknown) => e instanceof ApiError && e.status === 402;
