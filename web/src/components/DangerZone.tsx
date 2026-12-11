// The owner's Danger zone (crates/ex-api/src/deletion.rs): download every program,
// and delete the shop. Deleting is confirmed by typing the shop's name; the shop is
// then frozen for 30 days, during which an owner can undo it (ShopBeingDeleted.tsx).

import { FormEvent, useState } from "react";
import { deleteShop, downloadShopExport } from "../lib/api";
import { card, field, secondaryButton } from "../ui";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The export button, also shown on a shop that is being deleted. */
export function ExportPrograms({ shopId }: { shopId: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <button
        type="button"
        className={secondaryButton}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          downloadShopExport(shopId)
            .catch((e) => setError(message(e)))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Preparing the download…" : "Download all programs (zip)"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export default function DangerZone({ shopId, shopName }: { shopId: number; shopName: string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim() === shopName;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    setError(null);
    // On success the app reloads the shop list and shows the "being deleted" page.
    deleteShop(shopId, typed)
      .catch((err) => setError(message(err)))
      .finally(() => setBusy(false));
  };

  return (
    <section className={`${card} border-danger`}>
      <h2 className="mb-1 text-lg font-semibold text-danger">Danger zone</h2>

      <h3 className="mt-3 font-semibold">Download all programs</h3>
      <p className="mb-2 text-sm text-muted">
        Every revision of every program in the cloud library, in one zip file, with a list of which revision is
        released.
      </p>
      <ExportPrograms shopId={shopId} />

      <h3 className="mt-5 font-semibold">Delete this shop</h3>
      <p className="mb-2 text-sm text-muted">
        The shop is closed at once: nobody can open it, its Hubs are disconnected (they must be paired again if you
        change your mind) and the paid plan does not renew. For 30 days an owner can undo this. After that, its
        programs, send history, machines and people are removed for good. Download the programs first if you want to
        keep them. Billing records are kept, without names, because tax law requires it. Backups keep deleted data
        until they expire.
      </p>
      {open ? (
        <form onSubmit={submit} className="space-y-2">
          <label className="block text-sm" htmlFor="confirm-shop-name">
            Type the shop's name, <span className="font-semibold">{shopName}</span>, to confirm:
          </label>
          <input
            id="confirm-shop-name"
            className={field}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoFocus
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={!matches || busy}
              className="rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 mouse:py-1"
            >
              {busy ? "Deleting…" : "Delete this shop"}
            </button>
            <button
              type="button"
              className={secondaryButton}
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setTyped("");
                setError(null);
              }}
            >
              Keep the shop
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </form>
      ) : (
        <button type="button" className={secondaryButton} onClick={() => setOpen(true)}>
          Delete this shop…
        </button>
      )}
    </section>
  );
}
