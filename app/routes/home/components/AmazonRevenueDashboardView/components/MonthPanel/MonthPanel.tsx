import { CalendarDays } from "lucide-react";
import { TabsContent } from "~/components/ui/tabs";
import { Separator } from "~/components/ui/separator";
import { formatMonthYear } from "~/lib/months/months";
import { MonthKpis } from "../MonthKpis/MonthKpis";
import { RevenueTable } from "../RevenueTable/RevenueTable";
import { RevenueTrendChart } from "../RevenueTrendChart/RevenueTrendChart";
import type {
  EmptyMonthProps,
  MonthPanelProps,
  PendingLegendProps,
} from "./MonthPanel.types";

function PendingLegend({ pendingDaysCount }: PendingLegendProps) {
  if (pendingDaysCount === 0) return null;
  const dayLabel = pendingDaysCount === 1 ? "day" : "days";
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground">
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 rounded-full bg-amber-500"
      />
      <span>
        {pendingDaysCount} {dayLabel} still pending — Amazon may restate.
      </span>
    </p>
  );
}

function EmptyMonth({ month }: EmptyMonthProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-16 text-muted-foreground">
      <CalendarDays className="h-8 w-8" />
      <p className="text-sm">
        No data available for {formatMonthYear(month)} yet.
      </p>
    </div>
  );
}

export function MonthPanel({ data }: MonthPanelProps) {
  const { month, rows, summary } = data;

  return (
    <TabsContent value={month.key}>
      {rows.length === 0 ? (
        <EmptyMonth month={month} />
      ) : (
        <div className="flex flex-col gap-6">
          <MonthKpis summary={summary} />

          <RevenueTrendChart
            rows={rows}
            since={month.since}
            until={month.until}
          />

          <Separator />

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="font-heading text-xl font-semibold tracking-tight">
                  Daily revenue
                </h2>
              </div>
              <PendingLegend pendingDaysCount={summary.pendingDaysCount} />
            </div>
            <RevenueTable rows={rows} summary={summary} />
          </section>
        </div>
      )}
    </TabsContent>
  );
}
