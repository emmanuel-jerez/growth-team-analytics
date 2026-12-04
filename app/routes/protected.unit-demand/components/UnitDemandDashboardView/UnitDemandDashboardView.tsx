import { Boxes, CalendarDays } from "lucide-react";
import { useActionData } from "react-router";

import { AutoDismissNotice } from "~/components/AutoDismissNotice/AutoDismissNotice";
import { DashboardNav } from "~/components/DashboardNav/DashboardNav";
import { Badge } from "~/components/ui/badge";
import type { UnitDemandForecastActionData } from "../../../protected.unit-demand.types";
import { UnitDemandBulkEditor } from "./components/UnitDemandBulkEditor/UnitDemandBulkEditor";
import { UnitDemandCsvImporter } from "./components/UnitDemandCsvImporter/UnitDemandCsvImporter";
import { UnitDemandFilters } from "./components/UnitDemandFilters/UnitDemandFilters";
import { UnitDemandSummary } from "./components/UnitDemandSummary/UnitDemandSummary";
import { UnitDemandTable } from "./components/UnitDemandTable/UnitDemandTable";
import { UnitDemandTrendline } from "./components/UnitDemandTrendline/UnitDemandTrendline";
import type { UnitDemandDashboardViewProps } from "./UnitDemandDashboardView.types";

export function UnitDemandDashboardView({
  loaderData,
}: UnitDemandDashboardViewProps) {
  const actionData = useActionData<UnitDemandForecastActionData>();

  return (
    <main className="min-h-[calc(100vh-64px)] bg-background text-foreground">
      <div className="mx-auto w-full max-w-[1500px] px-4 py-8 sm:px-6 lg:px-8">
        <DashboardNav />
        <UnitDemandHeader
          canMutate={loaderData.canMutate}
          rowCount={loaderData.rows.length}
          salesChannelLabel={loaderData.salesChannel.label}
        />
        <ActionBanner actionData={actionData} />
        <SchemaWarning warning={loaderData.schemaWarning} />
        <UnitDemandFilters
          filters={loaderData.filters}
          months={loaderData.months}
          products={loaderData.products}
        />
        <UnitDemandBulkEditor
          canMutate={loaderData.canMutate}
          filters={loaderData.filters}
          months={loaderData.months}
          products={loaderData.products}
          salesChannel={loaderData.salesChannel}
        />
        <UnitDemandCsvImporter
          actionData={actionData}
          canMutate={loaderData.canMutate}
        />
        <UnitDemandSummary summary={loaderData.summary} />
        <UnitDemandTrendline rows={loaderData.rows} />
        <UnitDemandTable
          canMutate={loaderData.canMutate}
          rows={loaderData.rows}
        />
      </div>
    </main>
  );
}

function UnitDemandHeader({
  canMutate,
  rowCount,
  salesChannelLabel,
}: {
  canMutate: boolean;
  rowCount: number;
  salesChannelLabel: string;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Boxes className="h-4 w-4" />
          <span>{salesChannelLabel} ordered units · daily grain</span>
        </div>
        <h1 className="font-heading text-3xl font-semibold tracking-tight">
          Unit Demand
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Daily forecasted units, actual ordered units, and unit variance for
          all available products through December 31, 2026.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={canMutate ? "secondary" : "outline"}>
          {canMutate ? "Forecast edits enabled" : "Read only"}
        </Badge>
        <Badge variant="outline" className="font-mono">
          {rowCount} rows
        </Badge>
        <Badge variant="outline">
          <CalendarDays className="h-3 w-3" />
          Daily
        </Badge>
      </div>
    </div>
  );
}

function ActionBanner({
  actionData,
}: {
  actionData: UnitDemandForecastActionData | undefined;
}) {
  if (actionData === undefined) return null;

  if (actionData.status === "success") {
    return (
      <AutoDismissNotice
        className="mb-4 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
        resetKey={actionData}
      >
        {actionData.message}
      </AutoDismissNotice>
    );
  }

  if (actionData.status === "invalid") {
    return (
      <div className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
        {actionData.errors.join(" ")}
      </div>
    );
  }

  return (
    <div className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
      {actionData.message}
    </div>
  );
}

function SchemaWarning({ warning }: { warning: string | null }) {
  if (warning === null) return null;

  return (
    <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      {warning}
    </div>
  );
}
