// Shared class names, so every screen looks and touches the same on a phone.
// `mouse:` (tailwind.config.js) makes the same controls desktop-sized when the page
// is driven by a mouse: 32-36 px tall, 14 px text. Touch screens keep 44 px.

export const field =
  "w-full rounded-lg border border-edge bg-field px-4 py-3 text-base outline-none focus:border-accent mouse:rounded-md mouse:px-3 mouse:py-1.5 mouse:text-sm";
export const smallField =
  "w-full rounded-md border border-edge bg-field px-2 py-2 text-sm outline-none focus:border-accent mouse:py-1";
export const primaryButton =
  "w-full rounded-lg bg-accent px-4 py-3 text-base font-semibold text-white hover:bg-accent-dim disabled:opacity-50 mouse:w-auto mouse:rounded-md mouse:px-4 mouse:py-1.5 mouse:text-sm";
export const secondaryButton =
  "rounded-lg border border-edge bg-card px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-50 mouse:rounded-md mouse:px-2.5 mouse:py-1";
export const card = "rounded-xl border border-edge bg-card p-5 mouse:p-4";
export const label = "mb-1 block text-xs font-medium uppercase tracking-wide text-muted";
/** A tick box: 20 px for a finger, 16 px with a mouse. */
export const tickBox = "h-5 w-5 shrink-0 accent-accent mouse:h-4 mouse:w-4";

/** ₹ with Indian digit grouping (1,23,456.78). */
export function rupees(n: number): string {
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A number typed into a text box, or NaN. Accepts "1,500" and "1500". */
export function num(text: string): number {
  const t = text.replace(/,/g, "").trim();
  return t === "" ? NaN : Number(t);
}
