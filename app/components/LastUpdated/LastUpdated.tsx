import { Clock } from "lucide-react";
import type { LastUpdatedProps } from "./LastUpdated.types";

export function LastUpdated({ label }: LastUpdatedProps) {
  if (label === null) return null;
  return (
    <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Last updated {label}</span>
    </p>
  );
}
