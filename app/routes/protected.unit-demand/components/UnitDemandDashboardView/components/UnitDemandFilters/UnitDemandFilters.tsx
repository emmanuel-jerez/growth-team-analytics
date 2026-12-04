import { Search } from "lucide-react";
import { Form } from "react-router";

import { DateRangeFields } from "~/components/DateRangeFields/DateRangeFields";
import { Button } from "~/components/ui/button";
import type { UnitDemandFiltersProps } from "./UnitDemandFilters.types";

export function UnitDemandFilters({
  filters,
  months,
  products,
}: UnitDemandFiltersProps) {
  return (
    <UnitDemandFiltersForm
      key={`${filters.range}:${filters.month}:${filters.fromDate}:${filters.toDate}:${filters.product}`}
      filters={filters}
      months={months}
      products={products}
    />
  );
}

function UnitDemandFiltersForm({
  filters,
  months,
  products,
}: UnitDemandFiltersProps) {
  const defaultMonth = months[0]?.value ?? "";
  const initialMonth = hasMonthValue(months, filters.month)
    ? filters.month
    : defaultMonth;

  return (
    <Form
      method="get"
      aria-labelledby="unit-demand-view-heading"
      className="mb-6 flex flex-wrap items-end gap-3 rounded-md border border-border bg-card px-4 py-3"
    >
      <div className="basis-full">
        <h2 id="unit-demand-view-heading" className="text-sm font-semibold">
          View data
        </h2>
        <p className="text-xs text-muted-foreground">
          Choose which dates and products to show in the dashboard.
        </p>
      </div>
      <DateRangeFields
        monthOptions={months}
        initialState={{
          range: filters.range,
          month: initialMonth,
          from: filters.fromDate,
          to: filters.toDate,
        }}
        leadingRangeOptions={[{ value: "all", label: "All 2026" }]}
      />
      <label className="grid gap-1 text-sm font-medium">
        <span className="text-xs text-muted-foreground">Product</span>
        <select
          key={filters.product}
          name="product"
          defaultValue={filters.product}
          className="h-9 min-w-44 cursor-pointer rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="all">All products</option>
          {products.map((product) => (
            <option key={product.value} value={product.value}>
              {product.label}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" className="cursor-pointer">
        <Search data-icon="inline-start" />
        Update view
      </Button>
    </Form>
  );
}

function hasMonthValue(
  months: UnitDemandFiltersProps["months"],
  value: string,
): boolean {
  return months.some((option) => option.value === value);
}
