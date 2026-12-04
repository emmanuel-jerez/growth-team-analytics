import { ClipboardList } from "lucide-react";
import React from "react";
import { Form, useNavigation } from "react-router";

import {
  DateRangeFields,
  dateRangeStateForWindow,
} from "~/components/DateRangeFields/DateRangeFields";
import type { DateRangeFieldsState } from "~/components/DateRangeFields/DateRangeFields.types";
import { Button } from "~/components/ui/button";
import type { UnitDemandBulkEditorProps } from "./UnitDemandBulkEditor.types";

export function UnitDemandBulkEditor({
  canMutate,
  filters,
  months,
  products,
  salesChannel,
}: UnitDemandBulkEditorProps) {
  const navigation = useNavigation();
  const initialProduct =
    filters.product === "all" ? (products[0]?.value ?? "") : filters.product;
  const initialDateRange = dateRangeStateForWindow(
    months,
    filters.fromDate,
    filters.toDate,
  );
  const [fromDate, setFromDate] = React.useState(initialDateRange.from);
  const [toDate, setToDate] = React.useState(initialDateRange.to);
  const [productSlug, setProductSlug] = React.useState(initialProduct);
  const [forecastedUnits, setForecastedUnits] = React.useState("");
  const filterSignature = bulkEditorFilterSignature(filters);
  const [syncedSignature, setSyncedSignature] = React.useState(filterSignature);

  // The editor seeds itself from the active filters, so a same-route filter
  // change has to reset the controls rather than keep the previous selection.
  if (syncedSignature !== filterSignature) {
    setSyncedSignature(filterSignature);
    setFromDate(initialDateRange.from);
    setToDate(initialDateRange.to);
    setProductSlug(initialProduct);
    setForecastedUnits("");
  }

  const isPending =
    navigation.state !== "idle" &&
    navigation.formData?.get("intent") === "bulk-upsert-forecast";
  const dateCount = inclusiveDateCount(fromDate, toDate);
  const selectedProduct =
    products.find((product) => product.value === productSlug) ?? null;
  const isReady =
    dateCount !== null &&
    selectedProduct !== null &&
    isNonNegativeInteger(forecastedUnits);

  const handleDateRangeChange = (state: DateRangeFieldsState): void => {
    setFromDate(state.from);
    setToDate(state.to);
  };

  if (!canMutate) return null;

  return (
    <Form
      key={filterSignature}
      method="post"
      aria-labelledby="bulk-forecast-update-heading"
      className="mb-6 flex flex-wrap items-end gap-3 rounded-md border border-primary/30 bg-primary/5 px-4 py-3"
    >
      <input type="hidden" name="intent" value="bulk-upsert-forecast" />
      <input type="hidden" name="salesChannelSlug" value={salesChannel.slug} />
      <div className="basis-full">
        <h2 id="bulk-forecast-update-heading" className="text-sm font-semibold">
          Bulk forecast update
        </h2>
        <p className="text-xs text-muted-foreground">
          Set one forecast value for every selected day.
        </p>
      </div>
      <DateRangeFields
        monthOptions={months}
        initialState={initialDateRange}
        names={{
          range: "dateRange",
          month: "dateRangeMonth",
          from: "fromDate",
          to: "toDate",
        }}
        onStateChange={handleDateRangeChange}
      />
      <label className="grid gap-1 text-sm font-medium">
        <span className="text-xs text-muted-foreground">Product</span>
        <select
          name="productSlug"
          value={productSlug}
          className="h-9 min-w-44 cursor-pointer rounded-md border border-input bg-background px-3 text-sm"
          required
          onChange={(event: React.ChangeEvent<HTMLSelectElement>): void => {
            setProductSlug(event.currentTarget.value);
          }}
        >
          {products.map((product) => (
            <option key={product.value} value={product.value}>
              {product.label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-medium">
        <span className="text-xs text-muted-foreground">Forecast</span>
        <input
          type="number"
          name="forecastedUnits"
          min="0"
          step="1"
          value={forecastedUnits}
          className="h-9 w-32 rounded-md border border-input bg-background px-3 text-right text-sm tabular-nums"
          required
          onChange={(event: React.ChangeEvent<HTMLInputElement>): void => {
            setForecastedUnits(event.currentTarget.value);
          }}
        />
      </label>
      <Button
        type="submit"
        className="cursor-pointer"
        disabled={!isReady || isPending}
      >
        <ClipboardList data-icon="inline-start" />
        {isPending ? "Saving forecast" : "Apply forecast"}
      </Button>
      <BulkForecastEffectSummary
        dateCount={dateCount}
        productLabel={selectedProduct?.label ?? null}
        isReady={isReady}
      />
    </Form>
  );
}

function BulkForecastEffectSummary({
  dateCount,
  productLabel,
  isReady,
}: {
  dateCount: number | null;
  productLabel: string | null;
  isReady: boolean;
}) {
  if (!isReady || dateCount === null || productLabel === null) {
    return (
      <p className="basis-full text-xs text-muted-foreground" role="status">
        Enter a valid date range, product, and non-negative whole-number
        forecast to preview the effect.
      </p>
    );
  }

  return (
    <p className="basis-full text-xs font-medium text-foreground" role="status">
      Effect: update {dateCount} {dateCount === 1 ? "day" : "days"} for{" "}
      {productLabel}.
    </p>
  );
}

function bulkEditorFilterSignature(
  filters: UnitDemandBulkEditorProps["filters"],
): string {
  return `${filters.fromDate}:${filters.toDate}:${filters.product}`;
}

function inclusiveDateCount(fromDate: string, toDate: string): number | null {
  if (!isPlanningDate(fromDate) || !isPlanningDate(toDate)) return null;
  if (fromDate > toDate) return null;

  const fromTime = new Date(`${fromDate}T00:00:00.000Z`).getTime();
  const toTime = new Date(`${toDate}T00:00:00.000Z`).getTime();
  return Math.floor((toTime - fromTime) / 86_400_000) + 1;
}

function isPlanningDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (value < "2026-01-01" || value > "2026-12-31") return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function isNonNegativeInteger(value: string): boolean {
  if (value.trim().length === 0) return false;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0;
}
