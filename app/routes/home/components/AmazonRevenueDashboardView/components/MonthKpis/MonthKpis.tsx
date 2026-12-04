import { CalendarDays, CircleDollarSign, TrendingUp } from "lucide-react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "~/components/ui/card";
import {
  formatCompactCurrency,
  formatCurrency,
  formatDateShort,
  formatPreciseCurrency,
} from "../../AmazonRevenueDashboardView.formatting";
import type { KpiCardProps, MonthKpisProps } from "./MonthKpis.types";

function KpiCard({ label, value, helper, icon }: KpiCardProps) {
  return (
    <Card className="gap-2 transition-colors hover:bg-accent/40 hover:border-accent">
      <CardHeader className="pb-0">
        <div className="flex items-center justify-between">
          <CardDescription className="text-xs font-medium uppercase tracking-wider">
            {label}
          </CardDescription>
          <span className="text-muted-foreground">{icon}</span>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <div className="font-heading text-2xl font-semibold tabular-nums">
          {value}
        </div>
        <p className="text-xs text-muted-foreground">{helper}</p>
      </CardContent>
    </Card>
  );
}

export function MonthKpis({ summary }: MonthKpisProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <KpiCard
        label="Total Revenue"
        value={formatCompactCurrency(summary.totalRevenue)}
        helper={formatPreciseCurrency(summary.totalRevenue)}
        icon={<CircleDollarSign className="h-4 w-4" />}
      />
      <KpiCard
        label="Daily Average"
        value={formatCurrency(summary.dailyAverage)}
        helper={`across ${summary.daysCount} days`}
        icon={<CalendarDays className="h-4 w-4" />}
      />
      <KpiCard
        label="Peak Day"
        value={formatCurrency(summary.peakDay.revenue)}
        helper={`${formatDateShort(summary.peakDay.date)} · low ${formatCurrency(summary.lowestDay.revenue)} on ${formatDateShort(summary.lowestDay.date)}`}
        icon={<TrendingUp className="h-4 w-4" />}
      />
    </div>
  );
}
