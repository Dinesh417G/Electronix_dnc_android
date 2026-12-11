// The plan someone picked before they could buy it — on the signed-out page, or
// on the Plan tab while payments are not switched on — kept in this browser so
// the choice is still there after signing in and naming the shop. Only add-ons
// are stored: Free is always included. Nothing here grants anything; the server
// decides what a shop has.

import type { PaidPlan } from "./api";

const KEY = "ex.plan-intent";
/** Set once the Plan tab has been opened for an intent, so it opens by itself once. */
const OPENED_KEY = "ex.plan-intent-opened";

export interface PlanIntent {
  plans: PaidPlan[];
  /** Machines for Connect. */
  machines: number;
}

function clampMachines(n: unknown): number {
  const v = typeof n === "number" && Number.isFinite(n) ? Math.round(n) : 1;
  return Math.min(200, Math.max(1, v));
}

export function readPlanIntent(): PlanIntent | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { plans?: unknown; machines?: unknown };
    const plans = Array.isArray(v.plans)
      ? v.plans.filter((p): p is PaidPlan => p === "connect" || p === "shop")
      : [];
    return plans.length > 0 ? { plans: [...new Set(plans)], machines: clampMachines(v.machines) } : null;
  } catch {
    return null;
  }
}

export function writePlanIntent(intent: PlanIntent | null): void {
  try {
    if (!intent || intent.plans.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ plans: intent.plans, machines: clampMachines(intent.machines) }));
  } catch {
    // Private window or storage blocked: the choice just is not remembered.
  }
}

/** Whether the Plan tab should open by itself now (once per browser session). */
export function takePlanTabOpening(): boolean {
  try {
    if (!readPlanIntent() || sessionStorage.getItem(OPENED_KEY)) return false;
    sessionStorage.setItem(OPENED_KEY, "1");
    return true;
  } catch {
    return false;
  }
}
