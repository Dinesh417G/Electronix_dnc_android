// Unified diff of two revisions, phone-first: one column, old and new line
// numbers in the gutter, removed lines red, added lines green. The diff itself is
// computed by the server (crates/ex-api/src/vault.rs::compare), which matches
// moved/inserted lines properly — unlike the desktop DiffViewer, which compares
// line N with line N.

import type { Comparison, DiffLine } from "../lib/api";

const ROW: Record<DiffLine["kind"], string> = {
  same: "",
  removed: "bg-[rgba(239,68,68,0.15)]",
  added: "bg-[rgba(34,197,94,0.18)]",
};
const MARK: Record<DiffLine["kind"], string> = { same: " ", removed: "−", added: "+" };

export default function DiffView({ comparison: c }: { comparison: Comparison }) {
  if (c.identical) return <p className="text-sm text-muted">Revisions {c.from} and {c.to} are identical.</p>;

  return (
    <div className="space-y-3">
      <p className="text-sm">
        <span className="font-semibold text-accent-dim">+{c.added}</span>{" "}
        <span className="font-semibold text-danger">−{c.removed}</span>{" "}
        <span className="text-muted">
          line{c.added + c.removed === 1 ? "" : "s"} from revision {c.from} to {c.to}
        </span>
      </p>
      {c.line_endings && (
        <p className="text-sm text-warn">
          Line endings changed ({c.line_endings}). That alone does not change the program; the machine's own line ending
          is used when it is sent.
        </p>
      )}
      {c.hunks.map((h, i) => (
        <div key={i} className="overflow-x-auto rounded-lg border border-edge bg-field">
          <table className="w-full border-collapse font-mono text-xs leading-5">
            <tbody>
              {h.lines.map((l, j) => (
                <tr key={j} className={ROW[l.kind]}>
                  <td className="select-none px-2 text-right text-muted">{l.old ?? ""}</td>
                  <td className="select-none px-2 text-right text-muted">{l.new ?? ""}</td>
                  <td className="select-none px-1 text-muted">{MARK[l.kind]}</td>
                  <td className="whitespace-pre pr-3">{l.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {c.truncated && (
        <p className="text-sm text-warn">
          Too many changes to list them all here — open both revisions to see the whole files.
        </p>
      )}
    </div>
  );
}
