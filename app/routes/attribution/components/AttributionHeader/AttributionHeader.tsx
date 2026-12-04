import { Database } from "lucide-react";
import { LastUpdated } from "~/components/LastUpdated/LastUpdated";
import { Badge } from "~/components/ui/badge";
import type { AttributionHeaderProps } from "./AttributionHeader.types";

export function AttributionHeader({
  reportingWindow,
  lastUpdatedLabel,
}: AttributionHeaderProps) {
  return (
    <div className="mb-6 grid min-h-[7.5rem] gap-4 md:min-h-[5.5rem] md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
      <div className="min-w-0">
        <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Database className="h-4 w-4" />
          <span>Amazon Attribution</span>
        </div>
        <h1 className="font-heading text-3xl leading-tight font-semibold tracking-tight">
          Attribution · {reportingWindow.label}
        </h1>
        <LastUpdated label={lastUpdatedLabel} />
      </div>
      <div className="flex min-h-6 flex-wrap items-center gap-2">
        <Badge variant="secondary" className="h-6 font-mono">
          USD
        </Badge>
        <Badge variant="outline" className="h-6 font-mono">
          US marketplace
        </Badge>
      </div>
    </div>
  );
}
