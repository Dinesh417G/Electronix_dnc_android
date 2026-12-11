// Home: the shop at a glance (RESPONSIVE-PLAN.md P3, WEB-PLAN.md §6.4).
//
// Rectangular widgets in one grid that reflows 4 → 2 → 1 columns. Everything is
// read from endpoints the other pages already use — programs, machines, sends,
// the plan — so this page adds no new server surface. It refreshes itself while
// it is on screen.

import { type ReactNode, useCallback, useEffect, useState } from "react";
import {
  getShopBilling,
  listMachines,
  listPrograms,
  listTransfers,
  type Machine,
  type Program,
  type Role,
  type ShopBilling,
  type Transfer,
  type TransferState,
} from "../lib/api";

export type HomeTarget = "drawing" | "quote" | "library" | "machines" | "people" | "plan";

const REFRESH_MS = 15_000;

const STATE_WORDS: Record<TransferState, string> = {
  queued: "Queued",
  delivered: "At the Hub",
  armed: "Waiting for READ",
  sending: "Sending",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

const STATE_TONE: Record<TransferState, string> = {
  queued: "border-edge text-muted",
  delivered: "border-edge text-muted",
  armed: "border-warn text-warn",
  sending: "border-accent text-accent-dim",
  done: "border-accent text-accent-dim",
  failed: "border-danger text-danger",
  cancelled: "border-edge text-muted",
};

function ago(unix: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - unix));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(unix * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime() / 1000;
}

function Icon({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function Tile({
  label,
  value,
  sub,
  icon,
  tone = "text-primary",
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: string;
  tone?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-h-[7.5rem] flex-col justify-between rounded-2xl border border-edge bg-card p-4 text-left shadow-sm transition hover:border-accent hover:shadow-md"
    >
      <span className="flex items-center justify-between text-sm font-medium text-muted">
        {label}
        <span className="rounded-lg bg-field p-1.5 text-accent-dim">
          <Icon d={icon} className="h-4 w-4" />
        </span>
      </span>
      <span className={`text-3xl font-bold tracking-tight ${tone}`}>{value}</span>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </button>
  );
}

function Widget({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col rounded-2xl border border-edge bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        {action}
      </div>
      <div className="flex-1">{children}</div>
    </section>
  );
}

function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="min-h-[2.75rem] mouse:min-h-9 px-2 text-sm font-medium text-accent-dim hover:underline">
      {children}
    </button>
  );
}

export default function HomePage({
  shopId,
  shopName,
  role,
  onGo,
  onOpenProgram,
}: {
  shopId: number;
  shopName: string;
  role: Role;
  onGo: (target: HomeTarget) => void;
  onOpenProgram: (programId: number) => void;
}) {
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [machines, setMachines] = useState<Machine[] | null>(null);
  const [transfers, setTransfers] = useState<Transfer[] | null>(null);
  const [billing, setBilling] = useState<ShopBilling | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [p, m, t, b] = await Promise.allSettled([
      listPrograms(shopId),
      listMachines(shopId),
      listTransfers(shopId),
      getShopBilling(shopId),
    ]);
    if (p.status === "fulfilled") setPrograms(p.value);
    if (m.status === "fulfilled") setMachines(m.value.machines);
    if (t.status === "fulfilled") setTransfers(t.value);
    if (b.status === "fulfilled") setBilling(b.value);
    const failed = [p, m, t, b].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    setError(failed ? (failed.reason instanceof Error ? failed.reason.message : String(failed.reason)) : null);
  }, [shopId]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const present = machines?.filter((m) => m.present) ?? [];
  const online = present.filter((m) => m.hub_online);
  const today = startOfToday();
  const sentToday = transfers?.filter((t) => t.state === "done" && t.updated_at >= today).length ?? 0;
  const waiting = transfers?.filter((t) => ["queued", "delivered", "armed", "sending"].includes(t.state)) ?? [];
  const failedToday = transfers?.filter((t) => t.state === "failed" && t.updated_at >= today).length ?? 0;
  const unreleased = programs?.filter((p) => p.released_rev === null || p.latest_rev > p.released_rev) ?? [];
  const recentPrograms = [...(programs ?? [])].sort((a, b) => b.updated_at - a.updated_at).slice(0, 5);
  const recentSends = [...(transfers ?? [])].sort((a, b) => b.updated_at - a.updated_at).slice(0, 6);

  const activeSubs = billing?.subscriptions.filter((s) => ["active", "trialing", "past_due"].includes(s.status)) ?? [];
  const planName = !billing
    ? "…"
    : !billing.configured
      ? "All features"
      : activeSubs.length === 0
        ? "Free"
        : activeSubs.map((s) => (s.plan === "connect" ? `Connect × ${s.quantity}` : "Shop")).join(" + ");

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const canChange = role !== "operator";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{greeting}</h2>
          <p className="text-sm text-muted">Here is {shopName} today.</p>
        </div>
        <p className="text-sm text-muted">
          {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
        </p>
      </div>

      {error && <p className="rounded-lg border border-warn bg-card px-4 py-2 text-sm">Some figures could not load: {error}</p>}

      {/* Quick actions */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { t: "drawing" as const, label: "Read a drawing", icon: "M4 4h12l4 4v12H4z M8 12h8 M8 16h5", show: true },
          { t: "quote" as const, label: "New quote", icon: "M7 5h10 M7 9h10 M7 5c4 0 6 2 6 4s-2 4-6 4l7 6", show: true },
          { t: "library" as const, label: canChange ? "Upload a program" : "Programs", icon: "M12 16V4 M7 9l5-5 5 5 M4 20h16", show: true },
          { t: "machines" as const, label: "Send to a machine", icon: "M3 5h18v11H3z M8 20h8 M12 16v4 M7 9h4 M7 12h7", show: true },
        ]
          .filter((a) => a.show)
          .map((a) => (
            <button
              key={a.t}
              type="button"
              onClick={() => onGo(a.t)}
              className="flex min-h-[3.5rem] items-center gap-3 rounded-2xl bg-accent px-4 py-3 text-left font-semibold text-white shadow-sm hover:bg-accent-dim"
            >
              <Icon d={a.icon} />
              <span className="text-sm leading-tight">{a.label}</span>
            </button>
          ))}
      </div>

      {/* Figures */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile
          label="Machines online"
          value={machines ? `${online.length}/${present.length}` : "…"}
          sub={present.length === 0 ? "No Hub paired yet" : `${new Set(present.map((m) => m.hub_id)).size} Hub(s)`}
          icon="M3 5h18v11H3z M8 20h8 M12 16v4"
          tone={machines && present.length > 0 && online.length < present.length ? "text-warn" : "text-primary"}
          onClick={() => onGo("machines")}
        />
        <Tile
          label="Sent today"
          value={transfers ? String(sentToday) : "…"}
          sub={failedToday > 0 ? `${failedToday} failed today` : "Programs loaded on machines"}
          icon="M5 12h14 M13 6l6 6-6 6"
          tone={failedToday > 0 ? "text-danger" : "text-primary"}
          onClick={() => onGo("machines")}
        />
        <Tile
          label="Waiting at machines"
          value={transfers ? String(waiting.length) : "…"}
          sub={waiting.some((t) => t.state === "armed") ? "Press READ on the control" : "Nothing waiting"}
          icon="M12 7v5l3 2 M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z"
          tone={waiting.length > 0 ? "text-warn" : "text-primary"}
          onClick={() => onGo("machines")}
        />
        <Tile
          label="Programs"
          value={programs ? String(programs.length) : "…"}
          sub={unreleased.length > 0 ? `${unreleased.length} not released` : "All released"}
          icon="M3 6h7l2 2h9v11H3z"
          onClick={() => onGo("library")}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Widget title="Recent sends" action={<LinkButton onClick={() => onGo("machines")}>All</LinkButton>}>
          {recentSends.length === 0 ? (
            <p className="text-sm text-muted">No program has been sent from the app yet.</p>
          ) : (
            <ul className="divide-y divide-edge">
              {recentSends.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{t.program_name}</span>
                    <span className="block truncate text-xs text-muted">
                      {t.machine_name} · rev {t.rev} · {ago(t.updated_at)}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${STATE_TONE[t.state]}`}>
                    {STATE_WORDS[t.state]}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Widget>

        <Widget title="Needs release" action={<LinkButton onClick={() => onGo("library")}>Library</LinkButton>}>
          {unreleased.length === 0 ? (
            <p className="text-sm text-muted">Every program's latest revision is released.</p>
          ) : (
            <ul className="divide-y divide-edge">
              {unreleased.slice(0, 6).map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onOpenProgram(p.id)}
                    className="flex min-h-[2.75rem] mouse:min-h-9 w-full items-center justify-between gap-3 py-2 text-left text-sm hover:text-accent-dim"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-muted">{p.comment ?? (p.o_number ? `O${p.o_number}` : "")}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted">
                      {p.released_rev === null ? `rev ${p.latest_rev}, none released` : `rev ${p.latest_rev} > released ${p.released_rev}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Widget>

        <Widget title="Machines" action={<LinkButton onClick={() => onGo("machines")}>Open</LinkButton>}>
          {present.length === 0 ? (
            <div className="space-y-2 text-sm text-muted">
              <p>Pair the shop's Hub to see your machines here and send programs from your phone.</p>
              <LinkButton onClick={() => onGo("machines")}>Pair a Hub</LinkButton>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
              {present.slice(0, 8).map((m) => (
                <li key={m.id} className="flex items-center gap-2 rounded-lg bg-field px-3 py-2 text-sm mouse:py-1">
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${m.hub_online ? "bg-accent" : "bg-danger"}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium">{m.name}</span>
                  <span className="shrink-0 text-xs text-muted">{m.hub_online ? "online" : "Hub offline"}</span>
                </li>
              ))}
            </ul>
          )}
        </Widget>

        <Widget title="Recently changed programs" action={<LinkButton onClick={() => onGo("library")}>All</LinkButton>}>
          {recentPrograms.length === 0 ? (
            <div className="space-y-2 text-sm text-muted">
              <p>No programs yet. Upload one, or read a drawing to make one.</p>
              <LinkButton onClick={() => onGo(canChange ? "library" : "drawing")}>Get started</LinkButton>
            </div>
          ) : (
            <ul className="divide-y divide-edge">
              {recentPrograms.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onOpenProgram(p.id)}
                    className="flex min-h-[2.75rem] mouse:min-h-9 w-full items-center justify-between gap-3 py-2 text-left text-sm hover:text-accent-dim"
                  >
                    <span className="min-w-0 truncate font-medium">{p.name}</span>
                    <span className="shrink-0 text-xs text-muted">{ago(p.updated_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Widget>

        <Widget title="Your plan" action={<LinkButton onClick={() => onGo("plan")}>Plans</LinkButton>}>
          <p className="text-2xl font-bold tracking-tight">{planName}</p>
          {billing && (
            <ul className="mt-3 space-y-1.5 text-sm">
              {[
                ["Program library, quotes, setup sheets", true],
                ["Send to machines", billing.entitlements.machine_link],
                ["AI drawing reading", billing.entitlements.ai_drawing_reading],
                ["Drawing to program", billing.entitlements.drawing_to_program],
              ].map(([label, on]) => (
                <li key={label as string} className={`flex items-center gap-2 ${on ? "" : "text-muted"}`}>
                  <span className={`h-2 w-2 rounded-full ${on ? "bg-accent" : "bg-edge"}`} aria-hidden="true" />
                  {label as string}
                </li>
              ))}
            </ul>
          )}
        </Widget>

        <Widget title="People" action={<LinkButton onClick={() => onGo("people")}>Manage</LinkButton>}>
          <p className="text-sm text-muted">
            {role === "owner"
              ? "Invite programmers and operators with a link on WhatsApp. Each link lets one person in."
              : `You are a${role === "operator" ? "n" : ""} ${role} in this shop.`}
          </p>
        </Widget>
      </div>
    </div>
  );
}
