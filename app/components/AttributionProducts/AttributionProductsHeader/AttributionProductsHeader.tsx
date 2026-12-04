import { Boxes, FileSpreadsheet } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { formatAttributionProductsDate } from "../AttributionProducts.formatting";
import type { AttributionProductsHeaderProps } from "./AttributionProductsHeader.types";

export function AttributionProductsHeader({
  campaignId,
  since,
  until,
  sourceKind,
}: AttributionProductsHeaderProps) {
  return (
    <header className="mb-6 grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
      <div className="min-w-0">
        <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Boxes className="size-4" aria-hidden />
          <span>Amazon Attribution · PRODUCTS</span>
        </div>
        <h1 className="font-heading text-3xl leading-tight font-semibold tracking-tight">
          Campaign product report
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {formatAttributionProductsDate(since)}–
          {formatAttributionProductsDate(until)}
          {campaignId === null ? "" : ` · ${campaignId}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {sourceKind === "manual-csv" ? (
          <Badge variant="outline" className="h-6 gap-1.5">
            <FileSpreadsheet aria-hidden />
            Manual import
          </Badge>
        ) : null}
        <Badge variant="secondary" className="h-6 font-mono">
          USD
        </Badge>
        <Badge variant="outline" className="h-6 font-mono">
          AMAZON.COM
        </Badge>
      </div>
    </header>
  );
}
