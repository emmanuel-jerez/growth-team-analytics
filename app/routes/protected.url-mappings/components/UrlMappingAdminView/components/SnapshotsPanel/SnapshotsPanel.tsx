import { History, RotateCcw } from "lucide-react";
import { Form } from "react-router";

import { Button } from "~/components/ui/button";
import { actorDisplayName } from "~/lib/admin/audit-identity";
import { formatPacificDateTime, titleCase } from "~/lib/admin/route-helpers";

import type {
  SnapshotRestoreFormProps,
  SnapshotsPanelProps,
} from "./SnapshotsPanel.types";

export function SnapshotsPanel({
  mapping,
  snapshots,
  isSubmitting,
  canMutate,
}: SnapshotsPanelProps) {
  return (
    <section className="rounded-md border p-4">
      <div className="mb-4 flex items-center gap-2">
        <History className="size-4" />
        <h2 className="text-lg font-semibold">Snapshots</h2>
      </div>
      {mapping === null ? (
        <p className="text-sm text-muted-foreground">
          Select a mapping to review its recent changes.
        </p>
      ) : (
        <div className="grid gap-3">
          {snapshots.map((snapshot) => (
            <div key={snapshot.id} className="rounded-md border p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium">
                    {titleCase(snapshot.operation)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Version {snapshot.mappingVersion} ·{" "}
                    {formatPacificDateTime(snapshot.createdAt)}
                  </div>
                </div>
                <SnapshotRestoreForm
                  mapping={mapping}
                  snapshotId={snapshot.id}
                  canMutate={canMutate}
                  isSubmitting={isSubmitting}
                />
              </div>
              <div className="mt-2 text-xs text-muted-foreground">
                {actorDisplayName({
                  email: snapshot.actorEmail,
                  clerkUserId: snapshot.actorClerkUserId,
                })}
              </div>
              {snapshot.reason === null ? null : (
                <p className="mt-2 text-sm">{snapshot.reason}</p>
              )}
            </div>
          ))}
          {snapshots.length === 0 ? (
            <p className="text-sm text-muted-foreground">No snapshots yet.</p>
          ) : null}
        </div>
      )}
    </section>
  );
}

function SnapshotRestoreForm({
  mapping,
  snapshotId,
  canMutate,
  isSubmitting,
}: SnapshotRestoreFormProps) {
  return (
    <Form method="post">
      <input type="hidden" name="intent" value="restore-snapshot" />
      <input type="hidden" name="id" value={mapping.id} />
      <input type="hidden" name="version" value={mapping.version} />
      <input type="hidden" name="snapshotId" value={snapshotId} />
      <input
        type="hidden"
        name="reason"
        value="Restored from admin snapshot UI."
      />
      <Button
        type="submit"
        variant="outline"
        size="sm"
        disabled={!canMutate || isSubmitting}
        className="cursor-pointer"
      >
        <RotateCcw />
        Restore
      </Button>
    </Form>
  );
}
