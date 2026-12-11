/** @type {import('tailwindcss').Config} */
// Maps the CSS custom properties in src/styles/theme.css to Tailwind colour
// utilities so the cherry-picked components (ProgramPreview uses text-primary /
// text-muted / bg-field / border-edge) resolve against one source of truth.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // `mouse:` = the page is driven by a mouse (an office PC, a laptop). Touch
      // screens need ~44 px targets (index.css); with a mouse those make every
      // button, tick box and list row look oversized and push toolbars onto a
      // second row (owner, 2026-11-24, on a 27" screen). Phones and tablets never
      // match, whatever their width, so they keep the big targets.
      screens: {
        mouse: { raw: "(hover: hover) and (pointer: fine)" },
      },
      colors: {
        // Not "base": Tailwind's `text-base` is a font size, and a colour of the
        // same name made every `text-base` input paint its text in the page
        // background colour — typed text was near-invisible.
        canvas: "var(--bg-base)",
        sidebar: "var(--bg-sidebar)",
        card: "var(--bg-card)",
        field: "var(--bg-input)",
        accent: "var(--accent)",
        "accent-dim": "var(--accent-dim)",
        primary: "var(--text-primary)",
        muted: "var(--text-muted)",
        edge: "var(--border)",
        danger: "var(--danger)",
        warn: "var(--warn)",
      },
    },
  },
  plugins: [],
};
