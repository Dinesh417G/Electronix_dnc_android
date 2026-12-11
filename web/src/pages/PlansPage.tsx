// Plans and payment (crates/ex-api/src/billing.rs, WEB-PLAN.md §9.2).
//
// The billing model is Free for every shop plus two add-ons that are independent
// of each other — Connect (per machine) and Shop (per shop); a shop may have
// either, both or neither (billing.rs). So this screen is an add-on picker, not a
// choice of one tier: Free is always included, and Connect and Shop are switched
// on and off, with the machine count and the monthly total updating as you go.
// It used to show three cards like tiers, with Connect highlighted for good and
// nothing to press when payments were off — "it always stays at 299" (owner,
// 2026-11-22).
//
// Paying happens on the payment service's own pages (Stripe, or Razorpay when the
// server is set up with it): this screen only asks the server for a Checkout,
// billing-portal or subscription link and sends the owner there. No card number
// is ever typed into this app. Each add-on is its own subscription, so choosing
// both means two payments, one after the other.
//
// Razorpay has no billing portal. Instead the owner stops a plan renewing here,
// and changes the machine count by adding Connect again with the new number; a
// plan set to end may be taken again, and the server makes the new subscription
// start when the paid period ends (routes/billing_routes.rs).
//
// Shown two ways: inside a shop (its plan, and the owner's buttons), and before
// sign-in, where the choice is kept in this browser (lib/planIntent.ts) and the
// Plan tab opens with it after the shop is made.

import { isNativeApp, openExternal } from "../lib/nativeFetch";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getPlans,
  getShopBilling,
  openBillingPortal,
  startCheckout,
  stopRenewing,
  type PaidPlan,
  type PlanCard,
  type PlansResponse,
  type Role,
  type ShopBilling,
  type StorageUsage,
  type Subscription,
} from "../lib/api";
import { readPlanIntent, writePlanIntent } from "../lib/planIntent";
import { card, primaryButton, secondaryButton } from "../ui";

/** ₹2,499 or ₹2,499.50 — Indian digit grouping, paise only when there are any. */
function money(amountMinor: number, currency: string): string {
  const value = amountMinor / 100;
  const whole = Number.isInteger(value);
  const text = value.toLocaleString("en-IN", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return currency.toLowerCase() === "inr" ? `₹${text}` : `${text} ${currency.toUpperCase()}`;
}

/** What one unit of a plan costs: the live price, else the planning figure. */
function unitPrice(plan: PlanCard): { minor: number; currency: string; interval: string; indicative: boolean } | null {
  if (plan.key === "free") return { minor: 0, currency: "inr", interval: "month", indicative: false };
  if (plan.price) {
    return { minor: plan.price.amount_minor, currency: plan.price.currency, interval: plan.price.interval, indicative: false };
  }
  if (plan.indicative_inr !== null) return { minor: plan.indicative_inr * 100, currency: "inr", interval: "month", indicative: true };
  return null;
}

function priceLine(plan: PlanCard): { amount: string; unit: string; indicative: boolean } | null {
  if (plan.key === "free") return { amount: "₹0", unit: "for ever", indicative: false };
  const p = unitPrice(plan);
  if (!p) return null;
  const unit = `${plan.per_machine ? "per machine" : "per shop"} / ${p.interval}`;
  return { amount: money(p.minor, p.currency), unit, indicative: p.indicative };
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** "1.4 GB", "12.0 MB", "3 KB" — the same words the server's refusal uses (storage.rs). */
function bytes(n: number): string {
  if (n >= GB) return `${(n / GB).toFixed(1)} GB`;
  if (n >= MB) return `${(n / MB).toFixed(1)} MB`;
  return `${Math.ceil(Math.max(0, n) / 1024)} KB`;
}

/** A limit: "2 GB" when it is whole. */
function limit(n: number): string {
  return n >= GB && n % GB === 0 ? `${n / GB} GB` : bytes(n);
}

/** Cloud storage used against the plan's limit (storage.rs). */
function StorageMeter({ storage }: { storage: StorageUsage }) {
  const { used_bytes: used, limit_bytes: cap } = storage;
  const full = cap !== null && used >= cap;
  const share = cap ? Math.min(1, used / cap) : 0;
  return (
    <section className={`rounded-lg border bg-card p-3 text-sm ${full && cap ? "border-warn" : "border-edge"}`} aria-label="Cloud storage">
      <p className="flex flex-wrap justify-between gap-x-4">
        <b>Cloud storage</b>
        <span className="text-muted">
          {cap === null ? `${bytes(used)} used — no limit while payments are off` : cap === 0 ? "Not on Free" : `${bytes(used)} of ${limit(cap)} used`}
        </span>
      </p>
      {cap !== null && cap > 0 && (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-field" role="meter" aria-valuemin={0} aria-valuemax={cap} aria-valuenow={used}>
          <div className={`h-full ${full ? "bg-warn" : "bg-accent"}`} style={{ width: `${share * 100}%` }} />
        </div>
      )}
      {cap === 0 && (
        <p className="mt-1 text-muted">
          On Free, programs stay on the shop PC. Cloud storage comes with Connect or Shop.
          {used > 0 && ` This shop already has ${bytes(used)} in the cloud from before; it can still be read and sent.`}
        </p>
      )}
      {full && cap !== null && cap > 0 && (
        <p className="mt-1 text-warn">
          New uploads are refused until old programs are deleted or the plan changes. Reading and sending still work.
        </p>
      )}
    </section>
  );
}

function date(unix: number | null): string {
  if (!unix) return "";
  return new Date(unix * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

const STATUS_WORDS: Record<string, string> = {
  active: "Active",
  trialing: "Trial",
  past_due: "Payment failed — retrying",
  canceled: "Cancelled",
  unpaid: "Unpaid",
  incomplete: "Waiting for payment",
  incomplete_expired: "Payment not completed",
  paused: "Paused",
};

const ON_STATES = ["active", "trialing", "past_due"];
const PAID_ORDER: PaidPlan[] = ["connect", "shop"];

/** The banner after Stripe sends the owner back (`#billing=…`). */
function takeReturnNotice(): "success" | "cancel" | "portal" | null {
  const m = /^#billing=(success|cancel|portal)$/.exec(window.location.hash);
  if (!m) return null;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  return m[1] as "success" | "cancel" | "portal";
}

function Check() {
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 flex-none text-accent-dim" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
      <path d="M4 10.5l4 4 8-9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MachineStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="text-sm">
      <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-muted">Machines</span>
      <span className="grid grid-cols-[2.75rem_1fr_2.75rem] gap-1">
        <button
          type="button"
          className={`${secondaryButton} h-11 w-11 p-0 text-lg`}
          onClick={() => onChange(Math.max(1, value - 1))}
          aria-label="One machine fewer"
        >
          −
        </button>
        <input
          inputMode="numeric"
          value={value}
          onChange={(e) => {
            const n = Number(e.target.value.replace(/\D/g, ""));
            onChange(Math.min(200, Math.max(1, n || 1)));
          }}
          className="h-11 w-full min-w-0 rounded-lg border border-edge bg-field text-center text-base"
          aria-label="Number of machines"
        />
        <button
          type="button"
          className={`${secondaryButton} h-11 w-11 p-0 text-lg`}
          onClick={() => onChange(Math.min(200, value + 1))}
          aria-label="One machine more"
        >
          +
        </button>
      </span>
    </div>
  );
}

export default function PlansPage({ shopId, role }: { shopId?: number; role?: Role }) {
  const [plans, setPlans] = useState<PlansResponse | null>(null);
  const [billing, setBilling] = useState<ShopBilling | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice] = useState(takeReturnNotice);
  const [chosen, setChosen] = useState<Set<PaidPlan>>(new Set());
  const [machines, setMachines] = useState(1);
  const seeded = useRef(false);

  const load = useCallback(async () => {
    try {
      const [p, b] = await Promise.all([getPlans(), shopId ? getShopBilling(shopId) : Promise.resolve(null)]);
      setPlans(p);
      setBilling(b);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [shopId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Stripe's webhook usually lands within seconds of the redirect; look again a
  // few times so the plan turns on without a manual refresh.
  useEffect(() => {
    if (notice !== "success" && notice !== "portal") return;
    let n = 0;
    const t = window.setInterval(() => {
      n += 1;
      void load();
      if (n >= 6) window.clearInterval(t);
    }, 3000);
    return () => window.clearInterval(t);
  }, [notice, load]);

  const active = useCallback(
    (plan: PaidPlan): Subscription | undefined =>
      billing?.subscriptions.find((s) => s.plan === plan && ON_STATES.includes(s.status)),
    [billing],
  );
  // On and going on. With Razorpay a plan set to end may be chosen again (the new
  // one starts when it ends); with Stripe that is done in the billing portal.
  const razorpay = plans?.provider === "razorpay";
  const renewing = useCallback(
    (plan: PaidPlan): Subscription | undefined => {
      const sub = active(plan);
      return sub && !(razorpay && sub.cancel_at_period_end) ? sub : undefined;
    },
    [active, razorpay],
  );

  // The starting choice, once: what the shop already has, plus what was picked
  // before (on the signed-out page or an earlier visit).
  useEffect(() => {
    if (!plans || seeded.current || (shopId && !billing)) return;
    seeded.current = true;
    const intent = readPlanIntent();
    const on = PAID_ORDER.filter((p) => renewing(p));
    setChosen(new Set([...on, ...(intent?.plans ?? [])]));
    setMachines(Math.max(1, intent?.machines ?? 1, billing?.machines_reported ?? 1));
  }, [plans, billing, shopId, renewing]);

  const remember = (next: Set<PaidPlan>, n: number) =>
    writePlanIntent({ plans: PAID_ORDER.filter((p) => next.has(p) && !renewing(p)), machines: n });

  const toggle = (plan: PaidPlan) => {
    if (renewing(plan)) return; // an add-on that is on is changed under Manage billing
    const next = new Set(chosen);
    if (next.has(plan)) next.delete(plan);
    else next.add(plan);
    setChosen(next);
    remember(next, machines);
  };

  const changeMachines = (n: number) => {
    setMachines(n);
    remember(chosen, n);
  };

  const stop = async (plan: PaidPlan) => {
    setBusy(`stop-${plan}`);
    setError(null);
    try {
      await stopRenewing(shopId!, plan);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(null);
  };

  const go = async (what: string, fn: () => Promise<string>) => {
    setBusy(what);
    setError(null);
    try {
      const url = await fn();
      if (isNativeApp()) {
        // Pay in the phone's browser; the app reloads the plan when the person comes back.
        await openExternal(url);
        setBusy(null);
        const back = () => {
          if (document.visibilityState === "visible") {
            document.removeEventListener("visibilitychange", back);
            void load();
          }
        };
        document.addEventListener("visibilitychange", back);
      } else {
        window.location.assign(url);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };

  if (!plans) {
    return <div className={card}>{error ? <p className="text-danger">{error}</p> : <p className="text-muted">Loading plans…</p>}</div>;
  }

  // Before sign-in this is a section of the landing page.
  const landing = !shopId;
  const owner = role === "owner";
  const providerName = razorpay ? "Razorpay" : "Stripe";
  const connectSub = active("connect");
  const covered = billing?.entitlements.machines ?? null;
  const short = billing && billing.configured && connectSub && covered !== null && billing.machines_reported > covered;
  const byKey = (k: PlanCard["key"]) => plans.plans.find((p) => p.key === k);

  // The summary: Free, then each add-on that is on or chosen.
  const lines = PAID_ORDER.filter((k) => chosen.has(k) || renewing(k)).flatMap((k) => {
    const plan = byKey(k);
    const p = plan ? unitPrice(plan) : null;
    if (!plan || !p) return [];
    const sub = renewing(k);
    const qty = plan.per_machine ? (sub ? sub.quantity : machines) : 1;
    return [{ key: k, plan, qty, minor: p.minor * qty, currency: p.currency, interval: p.interval, indicative: p.indicative, on: !!sub }];
  });
  const intervals = new Set(lines.map((l) => l.interval));
  const total = lines.reduce((sum, l) => sum + l.minor, 0);
  const anyIndicative = lines.some((l) => l.indicative);
  const pending = lines.filter((l) => !l.on);
  const pendingWords = (l: (typeof lines)[number]) =>
    l.plan.per_machine ? `${l.plan.name} (${l.qty} machine${l.qty === 1 ? "" : "s"})` : l.plan.name;

  return (
    <div className={landing ? "space-y-6" : "space-y-4"}>
      <div className={`flex flex-wrap items-end gap-2 ${landing ? "flex-col items-center text-center" : "justify-between"}`}>
        <div>
          <h2 className={landing ? "text-2xl font-bold tracking-tight sm:text-3xl" : "text-xl font-semibold"}>
            {landing ? "Plans and prices" : "Plans"}
          </h2>
          <p className={landing ? "mt-2 text-base text-muted" : "text-sm text-muted"}>
            Free for every shop. Switch on Connect, Shop or both when you need them.
          </p>
        </div>
        {plans.configured && !plans.live && (
          <span className="rounded-full border border-warn px-3 py-1 text-xs font-semibold text-warn">
            Test mode — no real money moves
          </span>
        )}
      </div>

      {notice === "success" && (
        <p className="rounded-lg border border-accent bg-card p-3 text-sm">
          {billing?.subscriptions.some((s) => ["active", "trialing"].includes(s.status))
            ? "Payment done — your plan is on. Thank you."
            : `Payment done. Your plan turns on as soon as ${providerName} confirms it — usually within a minute.`}
        </p>
      )}
      {notice === "cancel" && (
        <p className="rounded-lg border border-edge bg-card p-3 text-sm text-muted">Payment cancelled — nothing was charged.</p>
      )}
      {error && <p className="rounded-lg border border-danger bg-card p-3 text-sm text-danger">{error}</p>}
      {billing && <StorageMeter storage={billing.storage} />}
      {short && (
        <p className="rounded-lg border border-warn bg-card p-3 text-sm">
          Your Hub reports <b>{billing!.machines_reported}</b> machines but Connect covers <b>{covered}</b>. Sending is paused
          until the number matches — change it under <b>Manage billing</b>.
        </p>
      )}

      {/* Side by side, each card is five rows of one shared subgrid (heading, price,
          features, machines or subscription, switch), so prices and feature lists
          line up across the cards whatever their text lengths. Stacked, each card is
          a column. */}
      <div className="grid gap-4 lg:grid-cols-3 lg:gap-y-0">
        {plans.plans.map((plan) => {
          const price = priceLine(plan);
          const isFree = plan.key === "free";
          const sub = isFree ? undefined : active(plan.key as PaidPlan);
          const renewSub = isFree ? undefined : renewing(plan.key as PaidPlan);
          const selected = isFree || (!isFree && chosen.has(plan.key as PaidPlan));
          const featured = plan.key === "connect";
          const badge = sub ? (
            <span className="inline-flex h-6 items-center whitespace-nowrap rounded-full bg-accent px-2.5 text-xs font-semibold text-white">
              On
            </span>
          ) : isFree ? (
            <span className="inline-flex h-6 items-center whitespace-nowrap rounded-full border border-edge px-2.5 text-xs font-semibold text-muted">
              Always included
            </span>
          ) : featured ? (
            <span className="inline-flex h-6 items-center whitespace-nowrap rounded-full border border-accent px-2.5 text-xs font-semibold text-accent-dim">
              Most shops start here
            </span>
          ) : null;
          return (
            <section
              key={plan.key}
              aria-label={`${plan.name} plan${selected ? ", included in your plan" : ""}`}
              className={`flex flex-col rounded-2xl border bg-card p-5 shadow-sm transition-shadow lg:row-span-5 lg:grid lg:grid-rows-subgrid ${
                selected && !isFree ? "border-accent ring-2 ring-accent" : "border-edge"
              }`}
            >
              <div>
                {/* The badge sits on its own line, so it never crowds the name; side by
                    side, every card keeps the line so the names stay level. */}
                <div className={badge ? "mb-2" : "hidden lg:mb-2 lg:block lg:h-6"}>{badge}</div>
                <h3 className="text-lg font-semibold">{plan.name}</h3>
                <p className="mt-1 text-sm text-muted">{plan.summary}</p>
              </div>

              <div className="mt-4">
                {price && (
                  <>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-3xl font-bold tracking-tight">{price.amount}</span>
                      {price.indicative && (
                        <span className="rounded-full border border-warn px-2 py-0.5 text-[11px] font-medium leading-none text-warn">
                          indicative
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-sm text-muted">{price.unit}</p>
                  </>
                )}
                {isFree && <p className="mt-1 text-xs text-muted">No card needed.</p>}
              </div>

              <ul className="mt-4 flex-1 space-y-2 text-sm">
                {plan.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check />
                    <span>{f}</span>
                  </li>
                ))}
                {!isFree && plans.storage_limits && (
                  <li className="flex gap-2">
                    <Check />
                    <span>{limit(plans.storage_limits[plan.key as PaidPlan])} of cloud program storage</span>
                  </li>
                )}
              </ul>

              {/* Always rendered: it is a row of the shared grid even when empty. */}
              <div>
                {sub ? (
                  <div className="mt-4 rounded-lg bg-field p-3 text-sm">
                    <p>
                      <b>{STATUS_WORDS[sub.status] ?? sub.status}</b>
                      {plan.per_machine && <> · {sub.quantity} machine{sub.quantity === 1 ? "" : "s"}</>}
                    </p>
                    {sub.current_period_end && (
                      <p className="text-muted">
                        {sub.cancel_at_period_end ? "Ends" : "Renews"} on {date(sub.current_period_end)}
                      </p>
                    )}
                    {sub.status === "past_due" && (
                      <p className="text-warn">
                        {razorpay
                          ? "The last payment failed. Razorpay retries it and emails a link to change the card."
                          : "The last payment failed. Update the card under Manage billing."}
                      </p>
                    )}
                    {!renewSub && plan.per_machine && selected && (
                      <div className="mt-3">
                        <MachineStepper value={machines} onChange={changeMachines} />
                      </div>
                    )}
                  </div>
                ) : plan.per_machine && selected ? (
                  <div className="mt-4">
                    <MachineStepper value={machines} onChange={changeMachines} />
                  </div>
                ) : null}
              </div>

              <div className="mt-5">
                {isFree ? (
                  <p className="py-3 text-center text-sm text-muted">Included for every shop</p>
                ) : renewSub ? (
                  <p className="py-3 text-center text-sm font-medium text-accent-dim">On for this shop</p>
                ) : (
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggle(plan.key as PaidPlan)}
                    className={
                      selected
                        ? "w-full rounded-lg bg-accent px-4 py-3 text-base font-semibold text-white hover:bg-accent-dim"
                        : `${secondaryButton} w-full py-3 text-base`
                    }
                  >
                    {selected ? `✓ ${plan.name} added — tap to remove` : `Add ${plan.name}`}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* The plan as chosen, its total, and the one next step. */}
      <section className="rounded-2xl border border-edge bg-card p-5 shadow-sm" aria-live="polite">
        {/* Phone: the lines, then the total under them. Wider: the total beside them. */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold">Your plan</h3>
            <ul className="mt-2 space-y-1 text-sm">
              <li className="flex justify-between gap-4">
                <span>Free</span>
                <span className="whitespace-nowrap text-muted">₹0</span>
              </li>
              {lines.map((l) => (
                <li key={l.key} className="flex justify-between gap-4">
                  <span>
                    {l.plan.name}
                    {l.plan.per_machine && (
                      <span className="text-muted">
                        {" "}
                        × {l.qty} machine{l.qty === 1 ? "" : "s"}
                      </span>
                    )}
                    {l.on && <span className="ml-2 text-xs font-semibold text-accent-dim">on</span>}
                  </span>
                  <span className="whitespace-nowrap text-muted">
                    {money(l.minor, l.currency)} / {l.interval}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex items-start justify-between gap-3 border-t border-edge pt-3 sm:block sm:border-0 sm:pt-0 sm:text-right">
            <p className="text-xs uppercase tracking-wide text-muted">Total</p>
            <div className="text-right">
              {intervals.size <= 1 ? (
                <p className="whitespace-nowrap text-2xl font-bold tracking-tight">
                  {money(total, lines[0]?.currency ?? "inr")}
                  <span className="text-sm font-normal text-muted"> / {lines[0]?.interval ?? "month"}</span>
                </p>
              ) : (
                <p className="text-sm text-muted">see each line</p>
              )}
              <p className="text-xs text-muted">{anyIndicative ? "indicative · " : ""}+ GST</p>
            </div>
          </div>
        </div>

        <div className="mt-4 border-t border-edge pt-4">
          {landing ? (
            <div className="space-y-2">
              <a
                href="#sign-in"
                onClick={() => remember(chosen, machines)}
                className="block w-full rounded-lg bg-accent px-4 py-3 text-center text-base font-semibold text-white hover:bg-accent-dim"
              >
                {pending.length > 0 ? `Start with ${pending.map(pendingWords).join(" + ")}` : "Start free"}
              </a>
              <p className="text-center text-xs text-muted">
                Sign in and name your shop — your choice is waiting on the Plan tab.
              </p>
            </div>
          ) : !owner ? (
            <p className="text-sm text-muted">Only the shop's owner can change the plan.</p>
          ) : !plans.configured ? (
            <div className="space-y-2">
              <button type="button" className={primaryButton} disabled>
                Payments are not switched on yet
              </button>
              <p className="text-sm text-muted">
                Every feature is open on this server meanwhile, so there is nothing to pay. Your choice is kept for when
                payments start.
              </p>
            </div>
          ) : pending.length > 0 ? (
            <div className="space-y-2">
              <button
                type="button"
                className={primaryButton}
                disabled={busy !== null}
                onClick={() =>
                  go(pending[0].key, () =>
                    startCheckout(shopId!, pending[0].key, pending[0].plan.per_machine ? pending[0].qty : undefined),
                  )
                }
              >
                {busy === pending[0].key
                  ? `Opening ${providerName}…`
                  : `Continue to payment — ${pendingWords(pending[0])}`}
              </button>
              {pending.length > 1 && (
                <p className="text-sm text-muted">
                  {pendingWords(pending[1])} comes right after: each add-on is its own payment.
                </p>
              )}
            </div>
          ) : lines.length > 0 && razorpay ? (
            <div className="space-y-2">
              {lines.map((l) => (
                <button
                  key={l.key}
                  type="button"
                  className={`${secondaryButton} w-full py-3`}
                  disabled={busy !== null}
                  onClick={() => void stop(l.key)}
                >
                  {busy === `stop-${l.key}` ? "Stopping…" : `Stop renewing ${l.plan.name}`}
                </button>
              ))}
              <p className="text-sm text-muted">
                It stays on until the paid period ends. To change the number of machines, stop renewing Connect and add it
                again with the new number — the new one starts when the paid period ends.
              </p>
            </div>
          ) : lines.length > 0 ? (
            <button
              type="button"
              className={`${secondaryButton} w-full py-3`}
              disabled={busy !== null}
              onClick={() => go("portal", () => openBillingPortal(shopId!))}
            >
              {busy === "portal" ? "Opening…" : "Manage billing — machines, card, invoices, cancel"}
            </button>
          ) : (
            <p className="text-sm text-muted">You are on Free. Add Connect or Shop above when you need them.</p>
          )}
        </div>
      </section>

      <div className={`${card} text-sm text-muted`}>
        {razorpay ? (
          <p>
            Payments are handled by <b className="text-primary">Razorpay</b> on their own secure page — this app never sees
            your card or UPI details. Razorpay emails each receipt, and a link to change the card when a payment fails.
            Stop a plan renewing here any time; it stays on until the paid period ends.
          </p>
        ) : (
          <p>
            Payments are handled by <b className="text-primary">Stripe</b> on their own secure page — this app never sees
            your card. Stripe asks for your billing address and, if you have one, your GSTIN for the invoice. Change the
            number of machines, change the card, download invoices or cancel any time under{" "}
            <b className="text-primary">Manage billing</b>.
          </p>
        )}
      </div>
    </div>
  );
}
