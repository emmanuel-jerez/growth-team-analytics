import { ArrowDown, ArrowUp, Search } from "lucide-react";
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
import type { AttributionProductsProductRow } from "~/lib/attribution-products/attribution-products.types";
import {
  formatAttributionProductsCurrency,
  formatAttributionProductsInteger,
} from "../AttributionProducts.formatting";
import type {
  AttributionProductsSortDirection,
  AttributionProductsSortKey,
  AttributionProductsTableProps,
} from "./AttributionProductsTable.types";

interface SortableHeaderProps {
  label: string;
  sortKey: AttributionProductsSortKey;
  activeSortKey: AttributionProductsSortKey;
  direction: AttributionProductsSortDirection;
  className?: string;
  onSort: (sortKey: AttributionProductsSortKey) => void;
}

export function AttributionProductsTable({
  rows,
}: AttributionProductsTableProps) {
  const [search, setSearch] = React.useState("");
  const [sortKey, setSortKey] =
    React.useState<AttributionProductsSortKey>("totalProductSales");
  const [direction, setDirection] =
    React.useState<AttributionProductsSortDirection>("descending");
  const normalizedSearch: string = search.trim().toLocaleLowerCase();

  const visibleRows: ReadonlyArray<AttributionProductsProductRow> =
    React.useMemo(() => {
      const filtered: ReadonlyArray<AttributionProductsProductRow> =
        normalizedSearch === ""
          ? rows
          : rows.filter((row) =>
              [row.productName, row.productAsin, ...row.productSlugs].some(
                (value) => value.toLocaleLowerCase().includes(normalizedSearch),
              ),
            );
      return [...filtered].sort((left, right) =>
        compareRows(left, right, sortKey, direction),
      );
    }, [direction, normalizedSearch, rows, sortKey]);

  const handleSearch = (event: React.ChangeEvent<HTMLInputElement>): void => {
    setSearch(event.currentTarget.value);
  };

  const handleSort = (nextSortKey: AttributionProductsSortKey): void => {
    if (nextSortKey === sortKey) {
      setDirection((current) =>
        current === "ascending" ? "descending" : "ascending",
      );
      return;
    }
    setSortKey(nextSortKey);
    setDirection(
      nextSortKey === "productName" || nextSortKey === "productAsin"
        ? "ascending"
        : "descending",
    );
  };

  return (
    <section
      aria-labelledby="attribution-products-table-heading"
      className="mt-8"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2
            id="attribution-products-table-heading"
            className="font-heading text-lg font-semibold tracking-tight"
          >
            Attributed products
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Product rows stay at Amazon&apos;s external ASIN identity even when
            several rows map to the same internal product.
          </p>
        </div>
        <label className="relative block w-full sm:max-w-xs">
          <span className="sr-only">Search attributed products</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={search}
            onChange={handleSearch}
            placeholder="Search title, ASIN, or product"
            className="h-9 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm"
          />
        </label>
      </div>

      {visibleRows.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          No attributed products match this search.
        </p>
      ) : (
        <div className="mt-4 max-h-[38rem] overflow-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHeader
                  label="Product"
                  sortKey="productName"
                  activeSortKey={sortKey}
                  direction={direction}
                  onSort={handleSort}
                  className="sticky top-0 z-10 min-w-72 bg-card"
                />
                <SortableHeader
                  label="SKU / ASIN"
                  sortKey="productAsin"
                  activeSortKey={sortKey}
                  direction={direction}
                  onSort={handleSort}
                  className="sticky top-0 z-10 bg-card"
                />
                <SortableHeader
                  label="DPV"
                  sortKey="detailPageViews"
                  activeSortKey={sortKey}
                  direction={direction}
                  onSort={handleSort}
                  className="sticky top-0 z-10 bg-card text-right"
                />
                <SortableHeader
                  label="ATC"
                  sortKey="addToCarts"
                  activeSortKey={sortKey}
                  direction={direction}
                  onSort={handleSort}
                  className="sticky top-0 z-10 bg-card text-right"
                />
                <SortableHeader
                  label="Purchases"
                  sortKey="purchases"
                  activeSortKey={sortKey}
                  direction={direction}
                  onSort={handleSort}
                  className="sticky top-0 z-10 bg-card text-right"
                />
                <SortableHeader
                  label="Total product sales"
                  sortKey="totalProductSales"
                  activeSortKey={sortKey}
                  direction={direction}
                  onSort={handleSort}
                  className="sticky top-0 z-10 bg-card text-right"
                />
                <SortableHeader
                  label="Units sold"
                  sortKey="unitsSold"
                  activeSortKey={sortKey}
                  direction={direction}
                  onSort={handleSort}
                  className="sticky top-0 z-10 bg-card text-right"
                />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.map((row) => (
                <ProductRow key={row.productAsin} row={row} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function SortableHeader({
  label,
  sortKey,
  activeSortKey,
  direction,
  className,
  onSort,
}: SortableHeaderProps) {
  const isActive: boolean = sortKey === activeSortKey;
  const handleClick = (): void => {
    onSort(sortKey);
  };

  return (
    <TableHead aria-sort={isActive ? direction : "none"} className={className}>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex w-full cursor-pointer items-center justify-between gap-2 text-left hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {label}
        {isActive && direction === "ascending" ? (
          <ArrowUp className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <ArrowDown className="size-3.5 shrink-0 opacity-40" aria-hidden />
        )}
      </button>
    </TableHead>
  );
}

function ProductRow({ row }: { row: AttributionProductsProductRow }) {
  return (
    <TableRow>
      <TableCell className="max-w-xl whitespace-normal">
        <p className="font-medium">{row.productName}</p>
        {row.productSlugs.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {row.productSlugs.map((productSlug) => (
              <Badge key={productSlug} variant="outline" className="font-mono">
                {productSlug}
              </Badge>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">
            Unmapped internal product
          </p>
        )}
      </TableCell>
      <TableCell className="font-mono text-xs">{row.productAsin}</TableCell>
      <MetricCell
        value={formatAttributionProductsInteger(row.detailPageViews)}
      />
      <MetricCell value={formatAttributionProductsInteger(row.addToCarts)} />
      <MetricCell value={formatAttributionProductsInteger(row.purchases)} />
      <MetricCell
        value={formatAttributionProductsCurrency(row.totalProductSales)}
      />
      <MetricCell value={formatAttributionProductsInteger(row.unitsSold)} />
    </TableRow>
  );
}

function MetricCell({ value }: { value: string }) {
  return (
    <TableCell className="text-right font-medium tabular-nums">
      {value}
    </TableCell>
  );
}

function compareRows(
  left: AttributionProductsProductRow,
  right: AttributionProductsProductRow,
  sortKey: AttributionProductsSortKey,
  direction: AttributionProductsSortDirection,
): number {
  const leftValue: string | number | null = left[sortKey];
  const rightValue: string | number | null = right[sortKey];
  if (leftValue === null || rightValue === null) {
    if (leftValue === rightValue) {
      return left.productAsin.localeCompare(right.productAsin);
    }
    return leftValue === null ? 1 : -1;
  }
  const comparison: number =
    typeof leftValue === "string" && typeof rightValue === "string"
      ? leftValue.localeCompare(rightValue)
      : Number(leftValue) - Number(rightValue);
  if (comparison !== 0) {
    return direction === "ascending" ? comparison : -comparison;
  }
  return left.productAsin.localeCompare(right.productAsin);
}
