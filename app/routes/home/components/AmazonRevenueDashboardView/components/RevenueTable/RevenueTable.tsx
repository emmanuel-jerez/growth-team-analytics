import clsx from "clsx";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import React from "react";

import { Badge } from "~/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { sortAmazonRevenueRows } from "../../../../../home.model";
import type { RevenueSortDirection } from "../../../../../home.types";
import {
  formatCurrency,
  formatDateShort,
} from "../../AmazonRevenueDashboardView.formatting";
import type {
  PendingBadgeProps,
  RevenueTableProps,
  SortIndicatorProps,
} from "./RevenueTable.types";

const PENDING_TOOLTIP =
  "Amazon may restate this number for up to 72h after the day closes.";

const SORT_CYCLE: Record<RevenueSortDirection, RevenueSortDirection> = {
  none: "asc",
  asc: "desc",
  desc: "none",
};

function PendingBadge({ isVisible }: PendingBadgeProps) {
  if (!isVisible) return null;
  return (
    <Badge
      variant="outline"
      title={PENDING_TOOLTIP}
      className="ml-2 gap-1 border-amber-500/40 px-1.5 py-0 text-[10px] font-medium text-amber-600 dark:text-amber-400"
    >
      <span
        aria-hidden="true"
        className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500"
      />
      Pending
    </Badge>
  );
}

function SortIndicator({ direction }: SortIndicatorProps) {
  if (direction === "asc") return <ArrowUp className="h-3.5 w-3.5" />;
  if (direction === "desc") return <ArrowDown className="h-3.5 w-3.5" />;
  return <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />;
}

export function RevenueTable({ rows, summary }: RevenueTableProps) {
  const [sortDirection, setSortDirection] =
    React.useState<RevenueSortDirection>("none");

  function handleSortToggle(): void {
    setSortDirection((prev) => SORT_CYCLE[prev]);
  }

  const sortedRows = React.useMemo(
    () => sortAmazonRevenueRows(rows, sortDirection),
    [rows, sortDirection],
  );

  return (
    <div className="max-h-[calc(100vh-22rem)] w-full overflow-auto rounded-md border">
      <Table className="text-sm">
        <TableHeader>
          <TableRow>
            <TableHead className="sticky top-0 z-10 bg-card whitespace-nowrap">
              Date
            </TableHead>
            <TableHead className="sticky top-0 z-10 bg-card whitespace-nowrap">
              Day
            </TableHead>
            <TableHead className="sticky top-0 z-10 bg-card whitespace-nowrap text-right">
              <button
                type="button"
                onPointerDown={handleSortToggle}
                className="inline-flex cursor-pointer items-center gap-1 text-inherit hover:text-foreground"
              >
                Total Revenue
                <SortIndicator direction={sortDirection} />
              </button>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedRows.map((row) => (
            <TableRow
              key={row.date}
              className="cursor-default transition-colors hover:bg-accent/50"
            >
              <TableCell className="whitespace-nowrap font-mono text-xs">
                <span className="inline-flex items-center">
                  {formatDateShort(row.date)}
                  <PendingBadge isVisible={row.isPending} />
                </span>
              </TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">
                {row.dayOfWeek}
              </TableCell>
              <TableCell
                className={clsx(
                  "whitespace-nowrap text-right font-medium tabular-nums",
                  {
                    "text-amber-600 dark:text-amber-400": row.isPending,
                  },
                )}
                title={row.isPending ? PENDING_TOOLTIP : undefined}
              >
                {formatCurrency(row.totalRevenue)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableHeader>
          <TableRow>
            <TableHead
              colSpan={2}
              className="sticky bottom-0 z-10 bg-muted whitespace-nowrap text-xs uppercase tracking-wider after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:h-px after:bg-border after:content-['']"
            >
              Total
            </TableHead>
            <TableHead className="sticky bottom-0 z-10 bg-muted whitespace-nowrap text-right font-semibold tabular-nums text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:h-px after:bg-border after:content-['']">
              {formatCurrency(summary.totalRevenue)}
            </TableHead>
          </TableRow>
        </TableHeader>
      </Table>
    </div>
  );
}
