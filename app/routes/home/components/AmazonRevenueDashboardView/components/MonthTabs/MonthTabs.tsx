import { Badge } from "~/components/ui/badge";
import { TabsList, TabsTrigger } from "~/components/ui/tabs";
import type { MonthBadgeProps, MonthTabsProps } from "./MonthTabs.types";

function MonthBadge({ daysCount, isVisible = true }: MonthBadgeProps) {
  if (!isVisible) return null;
  if (daysCount === 0) return null;

  return (
    <Badge
      variant="secondary"
      className="ml-1.5 px-1.5 py-0 text-[10px] leading-4"
    >
      {daysCount}d
    </Badge>
  );
}

export function MonthTabs({ monthGroups }: MonthTabsProps) {
  return (
    <div className="mb-6 flex flex-col gap-3">
      {monthGroups.map((group) => (
        <div
          key={group.year}
          className="flex flex-wrap items-center gap-x-3 gap-y-2"
        >
          <div className="w-12 shrink-0 text-sm font-semibold text-muted-foreground">
            {group.year}
          </div>
          <TabsList
            variant="line"
            className="flex-wrap group-data-horizontal/tabs:h-auto"
          >
            {group.months.map((monthData) => (
              <TabsTrigger
                key={monthData.month.key}
                value={monthData.month.key}
                className="flex-none cursor-pointer"
              >
                {monthData.month.label}
                <MonthBadge daysCount={monthData.summary.daysCount} />
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      ))}
    </div>
  );
}
