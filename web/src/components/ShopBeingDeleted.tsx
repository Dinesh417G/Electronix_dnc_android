// What a shop that is being deleted shows instead of its pages: the date it will be
// removed for good and, for an owner, Undo and the programs download. Every other
// screen of the shop is refused by the server while it is frozen.

import { useState } from "react";
import { ShopDeletion, undoShopDeletion } from "../lib/api";
import { card, primaryButton } from "../ui";
import { ExportPrograms } from "./DangerZone";

export default function ShopBeingDeleted({ shopName, deletion }: { shopName: string; deletion: ShopDeletion }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section role="status" className={`${card} space-y-3 border-danger`}>
      <h2 className="text-lg font-semibold">{shopName} is being deleted</h2>
      {deletion.can_undo ? (
        <>
          <p className="text-sm">
            It will be removed for good on <span className="font-semibold">{deletion.purge_date}</span>, with its
            programs, send history, machines and people. Until then you can bring it back. Its Hubs were disconnected
            and stay that way: pair them again after an undo.
          </p>
          <div className="flex flex-wrap items-start gap-3">
            <button
              type="button"
              className={`${primaryButton} w-auto`}
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setError(null);
                // On success the app reloads the shop list and the shop opens again.
                undoShopDeletion(deletion.shop_id)
                  .catch((e) => setError(e instanceof Error ? e.message : String(e)))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Bringing it back…" : "Undo — keep this shop"}
            </button>
            <ExportPrograms shopId={deletion.shop_id} />
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </>
      ) : (
        <p className="text-sm">
          The shop's owner is deleting it. It will be removed for good on{" "}
          <span className="font-semibold">{deletion.purge_date}</span>. Ask the owner if it should be kept.
        </p>
      )}
    </section>
  );
}
