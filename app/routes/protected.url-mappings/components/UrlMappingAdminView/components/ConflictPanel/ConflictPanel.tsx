import type { ConflictPanelProps } from "./ConflictPanel.types";

export function ConflictPanel({ actionData }: ConflictPanelProps) {
  if (actionData?.status !== "conflict") return null;
  const { latest, attempted } = actionData.conflict;

  return (
    <div className="mt-4 rounded-md border bg-muted/50 p-3 text-sm">
      <h3 className="font-semibold">Latest saved row</h3>
      <p className="mt-1 text-muted-foreground">
        Discard the draft or reapply it against version{" "}
        {latest?.version ?? "unknown"}.
      </p>
      {latest === null ? null : (
        <dl className="mt-3 grid gap-1 text-xs">
          <dt className="font-medium">URL</dt>
          <dd className="font-mono">{latest.destinationUrl}</dd>
          <dt className="font-medium">Bucket</dt>
          <dd>
            {latest.channelSlug} / {latest.countryCode} / {latest.productSlug}
          </dd>
        </dl>
      )}
      {attempted === null ? null : (
        <p className="mt-3 text-xs text-muted-foreground">
          Draft URL:{" "}
          <span className="font-mono">{attempted.destinationUrl}</span>
        </p>
      )}
    </div>
  );
}
