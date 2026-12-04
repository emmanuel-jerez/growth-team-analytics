import clsx from "clsx";
import { ArrowDown, ArrowUp, ArrowUpDown, Plus } from "lucide-react";
import React from "react";
import { Link } from "react-router";

import { AdminStatusBadge } from "~/components/admin/AdminRouteHelpers/AdminRouteHelpers";
import { actorDisplayName } from "~/lib/admin/audit-identity";
import { formatPacificDateTime, titleCase } from "~/lib/admin/route-helpers";

import { urlMappingFiltersToSearchParams } from "../../../../../protected.url-mappings.filters";
import type {
  MappingRowProps,
  MappingSortDirection,
  MappingSortKey,
  MappingsTableProps,
  SortableMappingHeaderProps,
} from "./MappingsTable.types";

export function MappingsTable({
  mappings,
  selectedId,
  filters,
}: MappingsTableProps) {
  const [sortKey, setSortKey] = React.useState<MappingSortKey>("updatedAt");
  const [sortDirection, setSortDirection] =
    React.useState<MappingSortDirection>("descending");
  const sortedMappings = React.useMemo(
    () =>
      [...mappings].sort((left, right) =>
        compareMappings(left, right, sortKey, sortDirection),
      ),
    [mappings, sortDirection, sortKey],
  );
  const createParams = urlMappingFiltersToSearchParams(filters);
  createParams.set("mode", "create");
  createParams.delete("id");
  createParams.delete("draftUrl");

  const handleSort = (nextSortKey: MappingSortKey): void => {
    if (nextSortKey === sortKey) {
      setSortDirection((current) =>
        current === "ascending" ? "descending" : "ascending",
      );
      return;
    }

    setSortKey(nextSortKey);
    setSortDirection(
      nextSortKey === "updatedAt" || nextSortKey === "version"
        ? "descending"
        : "ascending",
    );
  };

  return (
    <section className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold">Mappings</h2>
          <Link
            to={{ search: `?${createParams.toString()}` }}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-sm font-medium hover:bg-muted"
          >
            <Plus className="size-4" />
            New
          </Link>
        </div>
        <span className="text-sm text-muted-foreground">
          {mappings.length} shown
        </span>
      </div>
      <div className="overflow-hidden rounded-md border md:overflow-x-auto">
        <table className="w-full table-fixed text-left text-sm md:min-w-[900px] md:table-auto">
          <thead className="border-b bg-muted/60 text-xs uppercase text-muted-foreground">
            <tr>
              <SortableMappingHeader
                label="URL"
                sortKey="url"
                activeSortKey={sortKey}
                direction={sortDirection}
                onSort={handleSort}
              />
              <SortableMappingHeader
                label="Bucket"
                sortKey="bucket"
                activeSortKey={sortKey}
                direction={sortDirection}
                onSort={handleSort}
                className="hidden md:table-cell"
              />
              <SortableMappingHeader
                label="Status"
                sortKey="status"
                activeSortKey={sortKey}
                direction={sortDirection}
                onSort={handleSort}
                className="hidden md:table-cell"
              />
              <SortableMappingHeader
                label="Updated"
                sortKey="updatedAt"
                activeSortKey={sortKey}
                direction={sortDirection}
                onSort={handleSort}
                className="hidden md:table-cell"
              />
              <SortableMappingHeader
                label="Version"
                sortKey="version"
                activeSortKey={sortKey}
                direction={sortDirection}
                onSort={handleSort}
                className="hidden md:table-cell"
              />
            </tr>
          </thead>
          <tbody>
            {sortedMappings.map((mapping) => (
              <MappingRow
                key={mapping.id}
                mapping={mapping}
                selectedId={selectedId}
                filters={filters}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SortableMappingHeader({
  label,
  sortKey,
  activeSortKey,
  direction,
  className,
  onSort,
}: SortableMappingHeaderProps) {
  const isActive = sortKey === activeSortKey;
  const handleClick = (): void => {
    onSort(sortKey);
  };

  return (
    <th
      aria-sort={isActive ? direction : "none"}
      className={clsx("px-3 py-2 font-medium", className)}
    >
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex w-full cursor-pointer items-center gap-1.5 text-left hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {label}
        <SortIndicator isActive={isActive} direction={direction} />
      </button>
    </th>
  );
}

function SortIndicator({
  isActive,
  direction,
}: {
  isActive: boolean;
  direction: MappingSortDirection;
}) {
  if (!isActive) {
    return <ArrowUpDown aria-hidden className="size-3.5 shrink-0 opacity-40" />;
  }
  if (direction === "ascending") {
    return <ArrowUp aria-hidden className="size-3.5 shrink-0" />;
  }
  return <ArrowDown aria-hidden className="size-3.5 shrink-0" />;
}

function compareMappings(
  left: MappingsTableProps["mappings"][number],
  right: MappingsTableProps["mappings"][number],
  sortKey: MappingSortKey,
  direction: MappingSortDirection,
): number {
  const comparison = compareMappingValues(left, right, sortKey);
  if (comparison !== 0) {
    return direction === "ascending" ? comparison : -comparison;
  }
  return left.id.localeCompare(right.id);
}

function compareMappingValues(
  left: MappingsTableProps["mappings"][number],
  right: MappingsTableProps["mappings"][number],
  sortKey: MappingSortKey,
): number {
  switch (sortKey) {
    case "url":
      return compareText(
        `${left.destinationUrl}\u0000${left.label}`,
        `${right.destinationUrl}\u0000${right.label}`,
      );
    case "bucket":
      return compareText(
        `${left.productSlug}\u0000${left.channelSlug}\u0000${left.countryCode}`,
        `${right.productSlug}\u0000${right.channelSlug}\u0000${right.countryCode}`,
      );
    case "status":
      return compareText(left.status, right.status);
    case "updatedAt":
      return left.updatedAt.getTime() - right.updatedAt.getTime();
    case "version":
      return left.version - right.version;
  }
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "base" });
}

function MappingRow({ mapping, selectedId, filters }: MappingRowProps) {
  const params = urlMappingFiltersToSearchParams(filters);
  params.set("id", mapping.id);
  params.delete("mode");
  params.delete("draftUrl");

  return (
    <tr
      className={clsx("transition-colors", {
        "bg-muted/70 hover:bg-muted/70": mapping.id === selectedId,
        "border-t hover:bg-muted/50": mapping.id !== selectedId,
      })}
    >
      <td className="min-w-0 max-w-[430px] px-3 py-3">
        <Link
          to={{ search: `?${params.toString()}` }}
          className="block max-w-full cursor-pointer truncate font-medium text-foreground hover:underline"
        >
          {mapping.label}
        </Link>
        <div className="mt-1 max-w-full truncate font-mono text-xs text-muted-foreground">
          {mapping.destinationUrl}
        </div>
      </td>
      <td className="hidden px-3 py-3 md:table-cell">
        <div className="font-medium">{mapping.productSlug}</div>
        <div className="text-xs text-muted-foreground">
          {mapping.channelSlug} / {mapping.countryCode}
        </div>
      </td>
      <td className="hidden px-3 py-3 md:table-cell">
        <AdminStatusBadge
          label={titleCase(mapping.status)}
          isActive={mapping.status === "active"}
        />
      </td>
      <td className="hidden px-3 py-3 text-muted-foreground md:table-cell">
        <div>{formatPacificDateTime(mapping.updatedAt)}</div>
        <div className="text-xs">
          {actorDisplayName({
            email: mapping.updatedByEmail,
            clerkUserId: mapping.updatedByClerkUserId,
          })}
        </div>
      </td>
      <td className="hidden px-3 py-3 font-mono text-xs md:table-cell">
        {mapping.version}
      </td>
    </tr>
  );
}
