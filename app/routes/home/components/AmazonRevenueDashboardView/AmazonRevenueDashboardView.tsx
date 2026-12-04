import { Database } from "lucide-react";

import { DashboardNav } from "~/components/DashboardNav/DashboardNav";
import { LastUpdated } from "~/components/LastUpdated/LastUpdated";
import { Badge } from "~/components/ui/badge";
import { Tabs } from "~/components/ui/tabs";
import { monthYear } from "~/lib/months/months";
import { groupMonthDataByYear } from "../../../home.model";
import type { MonthData } from "../../../home.types";
import {
  formatCompactCurrency,
  formatCount,
} from "./AmazonRevenueDashboardView.formatting";
import { MonthPanel } from "./components/MonthPanel/MonthPanel";
import { MonthTabs } from "./components/MonthTabs/MonthTabs";
import type { AmazonRevenueDashboardViewProps } from "./AmazonRevenueDashboardView.types";

export function AmazonRevenueDashboardView({
  loaderData,
}: AmazonRevenueDashboardViewProps) {
  const { months, activeMonthKey, lastUpdatedLabel } = loaderData;

  const totalRevenue = months.reduce(
    (sum, monthData) => sum + monthData.summary.totalRevenue,
    0,
  );
  const totalDays = months.reduce(
    (sum, monthData) => sum + monthData.summary.daysCount,
    0,
  );
  const monthsWithData = months.filter(
    (monthData) => monthData.rows.length > 0,
  );
  const monthGroups = groupMonthDataByYear(months);
  const yearsWithData = new Set(
    monthsWithData.map((monthData: MonthData) => monthYear(monthData.month)),
  );

  return (
    <main className="min-h-[calc(100vh-64px)] bg-background text-foreground">
      <div className="container mx-auto max-w-6xl px-6 py-8">
        <DashboardNav />
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
              <Database className="h-4 w-4" />
              <span>Amazon SP-API · daily_summary</span>
            </div>
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
              Amazon Revenue
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {formatCount(totalDays, "day", "days")} across{" "}
              {formatCount(monthsWithData.length, "month", "months")} in{" "}
              {formatCount(yearsWithData.size, "year", "years")} · US
              marketplace · ordered product sales
            </p>
            <LastUpdated label={lastUpdatedLabel} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="font-mono">
              USD
            </Badge>
            <Badge variant="outline" className="font-mono">
              US marketplace
            </Badge>
            <Badge variant="outline" className="font-mono">
              Total {formatCompactCurrency(totalRevenue)}
            </Badge>
          </div>
        </div>

        <Tabs defaultValue={activeMonthKey}>
          <MonthTabs monthGroups={monthGroups} />

          {months.map((monthData) => (
            <MonthPanel key={monthData.month.key} data={monthData} />
          ))}
        </Tabs>
      </div>
    </main>
  );
}
