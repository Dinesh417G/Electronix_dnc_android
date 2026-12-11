// The left half of the signed-out page on desktop (below the sign-in on a phone):
// what ElectronIx Cloud does, in the shop's words. Every line here is something the
// app does today — no figures, customers or claims it cannot back.

import type { ReactNode } from "react";

function Icon({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg border border-edge bg-field text-accent-dim">
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </span>
  );
}

const FEATURES: { title: string; text: string; icon: ReactNode }[] = [
  {
    title: "Drawing to lathe program",
    text: "Read the drawing, get a program, and check it on a virtual machine before it is approved.",
    icon: (
      <>
        <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
        <path d="M14 3v6h6M8 13h8M8 17h5" />
      </>
    ),
  },
  {
    title: "One program library",
    text: "Revisions, approval and release. Only the released revision can go to a machine.",
    icon: (
      <>
        <path d="M4 7h16M4 12h16M4 17h10" />
        <path d="M18 15l2 2-2 2" />
      </>
    ),
  },
  {
    title: "Send from your phone",
    text: "Through the shop's Hub to Fanuc controls. It waits for the operator's READ, never sends blind.",
    icon: (
      <>
        <rect x="7" y="2.5" width="10" height="19" rx="2" />
        <path d="M11 18h2" />
      </>
    ),
  },
  {
    title: "Costing and quotes",
    text: "Cycle time, material and machine rate turned into a quote you can send the customer.",
    icon: (
      <>
        <path d="M7 4h10M7 8h10M7 4c3.5 0 5 2 5 4s-1.5 4-5 4h-.5L14 20" />
      </>
    ),
  },
];

export default function LandingPitch() {
  return (
    <div>
      <span className="inline-flex items-center rounded-full border border-edge bg-card px-3 py-1 text-xs font-semibold uppercase tracking-wide text-muted">
        For CNC job shops
      </span>
      <h1 className="mt-4 text-balance text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
        All your shop's programs, machines and quotes in one place.
      </h1>
      <p className="mt-4 max-w-xl text-base text-muted sm:text-lg">
        From the drawing to the program, from approval to the machine. Your programmers, operators and the owner see
        the same thing, on the shop PC or on a phone.
      </p>

      <ul className="mt-8 grid gap-6 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <li key={f.title} className="flex gap-3">
            <Icon>{f.icon}</Icon>
            <div>
              <h2 className="font-semibold">{f.title}</h2>
              <p className="mt-1 text-sm text-muted">{f.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
