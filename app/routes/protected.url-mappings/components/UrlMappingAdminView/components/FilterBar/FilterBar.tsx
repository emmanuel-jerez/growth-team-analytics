import { Search, SlidersHorizontal } from "lucide-react";
import { Form } from "react-router";

import {
  AdminOptionSelect,
  AdminSelect,
} from "~/components/admin/AdminRouteHelpers/AdminRouteHelpers";
import { Button } from "~/components/ui/button";
import { titleCase } from "~/lib/admin/route-helpers";

import { URL_MAPPING_FILTER_STATUSES } from "../../../../../protected.url-mappings.filters";
import type { FilterBarProps } from "./FilterBar.types";

export function FilterBar({ filters, options }: FilterBarProps) {
  return (
    <Form
      method="get"
      className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(320px,420px)_repeat(4,minmax(140px,1fr))_auto]"
    >
      <label className="relative block self-end md:col-span-2 xl:col-span-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          name="q"
          defaultValue={filters.search}
          className="h-10 w-full rounded-md border bg-background pl-9 pr-3 text-sm"
          placeholder="Search URL, label, notes, or updater"
        />
      </label>
      <AdminSelect name="status" defaultValue={filters.status} label="Status">
        {URL_MAPPING_FILTER_STATUSES.map((status) => (
          <option key={status} value={status}>
            {titleCase(status)}
          </option>
        ))}
      </AdminSelect>
      <AdminOptionSelect
        name="channel"
        defaultValue={filters.channel}
        label="Channel filter"
        options={options.channels}
      />
      <AdminOptionSelect
        name="country"
        defaultValue={filters.country}
        label="Country filter"
        options={options.countries}
      />
      <AdminOptionSelect
        name="product"
        defaultValue={filters.product}
        label="Product filter"
        options={options.products}
      />
      <Button
        type="submit"
        className="h-10 cursor-pointer self-end md:col-span-2 xl:col-span-1"
      >
        <SlidersHorizontal />
        Filter
      </Button>
    </Form>
  );
}
