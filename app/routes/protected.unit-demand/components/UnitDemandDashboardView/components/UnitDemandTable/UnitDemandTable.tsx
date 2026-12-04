import clsx from "clsx";
import { Save } from "lucide-react";
import { Form, useNavigation } from "react-router";

import type { UnitDemandDashboardRow } from "../../../../../protected.unit-demand.types";
import type { UnitDemandTableProps } from "./UnitDemandTable.types";

const UNIT_FORMATTER: Intl.NumberFormat = new Intl.NumberFormat("en-US");

export function UnitDemandTable({ canMutate, rows }: UnitDemandTableProps) {
  const navigation = useNavigation();
  const pendingRow = pendingForecastRow(navigation.formData);

  return (
    <section>
      <div className="overflow-auto rounded-md border border-border bg-card">
        <table className="w-full min-w-[980px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="bg-muted/60 text-xs text-muted-foreground">
              <th className="sticky left-0 z-20 border-b border-border bg-muted p-3 text-left font-medium">
                Date
              </th>
              <th className="border-b border-border p-3 text-left font-medium">
                Product
              </th>
              <th className="border-b border-border p-3 text-left font-medium">
                Channel
              </th>
              <th className="border-b border-border p-3 text-right font-medium">
                Forecasted
              </th>
              <th className="border-b border-border p-3 text-right font-medium">
                Actual
              </th>
              <th className="border-b border-border p-3 text-right font-medium">
                Variance
              </th>
              <th className="border-b border-border p-3 text-left font-medium">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <UnitDemandTableRow
                canMutate={canMutate}
                key={`${row.date}-${row.productSlug}`}
                isPending={isSameRow(pendingRow, row)}
                row={row}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function UnitDemandTableRow({
  canMutate,
  isPending,
  row,
}: {
  canMutate: boolean;
  isPending: boolean;
  row: UnitDemandDashboardRow;
}) {
  return (
    <tr className="group">
      <td className="sticky left-0 z-10 border-b border-border bg-card p-3 font-medium whitespace-nowrap transition-colors group-hover:bg-muted/50">
        <div>{row.dateLabel}</div>
        <div className="text-xs text-muted-foreground">
          {row.weekdayLabel} · {row.date}
        </div>
      </td>
      <td className="border-b border-border p-3 whitespace-nowrap">
        {row.productLabel}
      </td>
      <td className="border-b border-border p-3 whitespace-nowrap">
        {row.salesChannelLabel}
      </td>
      <td className="border-b border-border p-3 text-right tabular-nums">
        <ForecastCell canMutate={canMutate} isPending={isPending} row={row} />
      </td>
      <td className="border-b border-border p-3 text-right tabular-nums">
        {formatUnits(row.actualUnitsSold)}
      </td>
      <td
        className={clsx(
          "border-b border-border p-3 text-right tabular-nums",
          varianceToneClass(row.varianceUnits),
        )}
      >
        {formatVariance(row.varianceUnits)}
      </td>
      <td className="border-b border-border p-3">
        <StatusPill row={row} />
      </td>
    </tr>
  );
}

function ForecastCell({
  canMutate,
  isPending,
  row,
}: {
  canMutate: boolean;
  isPending: boolean;
  row: UnitDemandDashboardRow;
}) {
  if (canMutate) {
    return (
      <Form method="post" className="ml-auto flex justify-end gap-2">
        <input type="hidden" name="intent" value="upsert-forecast" />
        <input type="hidden" name="date" value={row.date} />
        <input type="hidden" name="productSlug" value={row.productSlug} />
        <input
          type="hidden"
          name="salesChannelSlug"
          value={row.salesChannelSlug}
        />
        <input
          aria-label={`${row.productLabel} forecast for ${row.date}`}
          className="h-8 w-24 rounded-md border border-input bg-background px-2 text-right text-sm tabular-nums"
          defaultValue={row.forecastedUnits ?? ""}
          min="0"
          name="forecastedUnits"
          step="1"
          type="number"
        />
        <button
          aria-label={`Save ${row.productLabel} forecast for ${row.date}`}
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-background text-foreground transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-60"
          disabled={isPending}
          title="Save forecast"
          type="submit"
        >
          <Save className="h-4 w-4" />
        </button>
      </Form>
    );
  }

  return (
    <span className="text-foreground">
      {row.forecastedUnits === null ? "—" : formatUnits(row.forecastedUnits)}
    </span>
  );
}

interface PendingForecastRow {
  date: string;
  productSlug: string;
  salesChannelSlug: string;
}

function pendingForecastRow(
  formData: FormData | undefined,
): PendingForecastRow | null {
  if (formData?.get("intent") !== "upsert-forecast") return null;

  const date = formData.get("date");
  const productSlug = formData.get("productSlug");
  const salesChannelSlug = formData.get("salesChannelSlug");
  if (
    typeof date !== "string" ||
    typeof productSlug !== "string" ||
    typeof salesChannelSlug !== "string"
  ) {
    return null;
  }
  return { date, productSlug, salesChannelSlug };
}

function isSameRow(
  pendingRow: PendingForecastRow | null,
  row: UnitDemandDashboardRow,
): boolean {
  return (
    pendingRow !== null &&
    pendingRow.date === row.date &&
    pendingRow.productSlug === row.productSlug &&
    pendingRow.salesChannelSlug === row.salesChannelSlug
  );
}

function StatusPill({ row }: { row: UnitDemandDashboardRow }) {
  const status = statusForRow(row);
  return (
    <span
      className={clsx(
        "inline-flex rounded-md border px-2 py-1 text-xs font-medium whitespace-nowrap",
        status.className,
      )}
    >
      {status.label}
    </span>
  );
}

function statusForRow(row: UnitDemandDashboardRow): {
  label: string;
  className: string;
} {
  if (!row.hasForecast) {
    return {
      label: "Missing forecast",
      className: "border-amber-300 bg-amber-50 text-amber-950",
    };
  }
  if (row.varianceUnits === null || row.varianceUnits === 0) {
    return {
      label: "On plan",
      className: "border-border bg-background text-muted-foreground",
    };
  }
  if (row.varianceUnits > 0) {
    return {
      label: "Above forecast",
      className: "border-emerald-300 bg-emerald-50 text-emerald-950",
    };
  }
  return {
    label: "Below forecast",
    className: "border-destructive/30 bg-destructive/10 text-destructive",
  };
}

function formatUnits(value: number): string {
  return UNIT_FORMATTER.format(value);
}

function formatVariance(value: number | null): string {
  if (value === null) return "—";
  if (value > 0) return `+${formatUnits(value)}`;
  return formatUnits(value);
}

function varianceToneClass(value: number | null): string {
  if (value === null || value === 0) return "text-foreground";
  if (value > 0) return "text-emerald-700";
  return "text-destructive";
}
