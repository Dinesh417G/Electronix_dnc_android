// "Delete my account", next to "Sign out everywhere" (crates/ex-api/src/deletion.rs).
// The server refuses while the person is the only owner of a shop that is not being
// deleted, and says what to do; that sentence is shown here as it comes.

import { useState } from "react";
import { deleteMyAccount } from "../lib/api";
import { secondaryButton } from "../ui";

export default function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!confirm) {
    return (
      <button type="button" className={secondaryButton} onClick={() => setConfirm(true)}>
        Delete my account
      </button>
    );
  }
  return (
    <span className="flex max-w-md flex-col items-end gap-1">
      <span className="text-right text-sm">
        Delete your account for good? You are signed out everywhere and taken out of every shop. This cannot be
        undone.
      </span>
      <span className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          className="rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 mouse:py-1"
          onClick={() => {
            setBusy(true);
            setError(null);
            deleteMyAccount()
              .then(onDeleted)
              .catch((e) => setError(e instanceof Error ? e.message : String(e)))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? "Deleting…" : "Yes, delete my account"}
        </button>
        <button
          type="button"
          className={secondaryButton}
          disabled={busy}
          onClick={() => {
            setConfirm(false);
            setError(null);
          }}
        >
          Cancel
        </button>
      </span>
      {error && (
        <p role="alert" className="text-right text-sm text-danger">
          {error}
        </p>
      )}
    </span>
  );
}
