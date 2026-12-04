import { getAuth } from "@clerk/react-router/server";
import { asc, desc, eq, sql, type SQL } from "drizzle-orm";

import { toCodeOption, toSlugOption } from "~/lib/admin/route-helpers";
import { isAdminSchemaReadinessError } from "~/lib/admin/route-helpers";
import { db } from "~/lib/db";
import type { DestinationUrlMapping } from "~/lib/db/db.types";
import {
  channels,
  countries,
  destinationUrlMappingSnapshots,
  destinationUrlMappings,
  products,
} from "~/lib/db/schema";
import {
  decodeMetaUrlCoverageFilters,
  emptyMetaUrlCoverageReview,
} from "~/lib/meta-url-coverage/coverage-review";
import { loadMetaUrlCoverageReview } from "~/lib/meta-url-coverage/coverage-review.server";
import { resolveUrlMappingMutationAccess } from "~/lib/url-mappings/mutation-access.server";
import {
  timeServerStep,
  type ServerTimingEntry,
} from "~/lib/routing/server-timing.server";

import type { Route } from "./+types/protected.url-mappings";
import { URL_MAPPING_SCHEMA_WARNING } from "./protected.url-mappings.constants";
import { decodeUrlMappingFilters } from "./protected.url-mappings.filters";
import type {
  UrlMappingAdminLoaderData,
  UrlMappingFilters,
} from "./protected.url-mappings.types";

interface LoadUrlMappingAdminDataOptions {
  timings: ServerTimingEntry[];
}

export async function loadUrlMappingAdminData(
  args: Route.LoaderArgs,
  { timings }: LoadUrlMappingAdminDataOptions,
): Promise<UrlMappingAdminLoaderData> {
  const authPromise = timeServerStep(
    timings,
    "url-map-auth",
    "URL mapping auth",
    getAuth(args),
  );
  const url = new URL(args.request.url);
  const filters = decodeUrlMappingFilters(url.searchParams);
  const coverageFilters = decodeMetaUrlCoverageFilters(url.searchParams);

  let mappingRows: DestinationUrlMapping[];
  let channelRows: { slug: string; displayName: string }[];
  let countryRows: { code: string; displayName: string }[];
  let productRows: { slug: string; displayName: string }[];
  let selectedMappingSnapshots: UrlMappingAdminLoaderData["snapshots"] | null;
  let coverageReview: UrlMappingAdminLoaderData["coverageReview"];
  let auth: Awaited<ReturnType<typeof getAuth>>;

  try {
    [
      auth,
      mappingRows,
      channelRows,
      countryRows,
      productRows,
      selectedMappingSnapshots,
      coverageReview,
    ] = await Promise.all([
      authPromise,
      timeServerStep(
        timings,
        "url-map-mappings",
        "URL mapping list",
        loadUrlMappingRows(filters),
      ),
      timeServerStep(
        timings,
        "url-map-channels",
        "URL mapping channel options",
        db.select().from(channels).orderBy(asc(channels.displayName)),
      ),
      timeServerStep(
        timings,
        "url-map-countries",
        "URL mapping country options",
        db.select().from(countries).orderBy(asc(countries.displayName)),
      ),
      timeServerStep(
        timings,
        "url-map-products",
        "URL mapping product options",
        db.select().from(products).orderBy(asc(products.displayName)),
      ),
      filters.mode === "list" && filters.selectedId !== null
        ? timeServerStep(
            timings,
            "url-map-selected-snapshots",
            "Selected URL mapping snapshots",
            loadUrlMappingSnapshots(filters.selectedId),
          )
        : Promise.resolve(null),
      filters.view === "coverage"
        ? timeServerStep(
            timings,
            "url-map-coverage-review",
            "URL mapping coverage review",
            loadMetaUrlCoverageReview(coverageFilters),
          )
        : Promise.resolve(emptyMetaUrlCoverageReview(coverageFilters)),
    ]);
  } catch (error: unknown) {
    if (!isUrlMappingSchemaReadinessError(error)) throw error;
    return emptyUrlMappingLoaderData(
      filters,
      coverageFilters,
      URL_MAPPING_SCHEMA_WARNING,
    );
  }

  let selectedMapping =
    filters.mode === "create"
      ? null
      : findSelectedMapping(mappingRows, filters.selectedId);
  try {
    if (
      filters.mode === "list" &&
      filters.selectedId !== null &&
      selectedMapping === null
    ) {
      selectedMapping = await timeServerStep(
        timings,
        "url-map-selected-mapping",
        "Selected URL mapping direct lookup",
        loadUrlMappingById(filters.selectedId),
      );
      mappingRows = includeSelectedMappingRow(mappingRows, selectedMapping);
    }
  } catch (error: unknown) {
    if (!isUrlMappingSchemaReadinessError(error)) throw error;
    return emptyUrlMappingLoaderData(
      filters,
      coverageFilters,
      URL_MAPPING_SCHEMA_WARNING,
    );
  }
  let snapshots: UrlMappingAdminLoaderData["snapshots"];
  try {
    if (selectedMapping === null) {
      snapshots = [];
    } else if (
      filters.selectedId === selectedMapping.id &&
      selectedMappingSnapshots !== null
    ) {
      snapshots = selectedMappingSnapshots;
    } else {
      snapshots = await timeServerStep(
        timings,
        "url-map-selected-snapshots-fallback",
        "Fallback URL mapping snapshots",
        loadUrlMappingSnapshots(selectedMapping.id),
      );
    }
  } catch (error: unknown) {
    if (!isUrlMappingSchemaReadinessError(error)) throw error;
    return emptyUrlMappingLoaderData(
      filters,
      coverageFilters,
      URL_MAPPING_SCHEMA_WARNING,
    );
  }

  return {
    mappings: mappingRows,
    selectedMapping,
    snapshots,
    channels: channelRows.map(toSlugOption),
    countries: countryRows.map(toCodeOption),
    products: productRows.map(toSlugOption),
    filters,
    coverageReview,
    canMutate: resolveUrlMappingMutationAccess(auth).canMutate,
    schemaWarning: null,
  };
}

function urlMappingFilterSql(filters: UrlMappingFilters): SQL {
  const clauses = [sql`true`];
  if (filters.status !== "all") {
    clauses.push(sql`${destinationUrlMappings.status} = ${filters.status}`);
  }
  if (filters.channel.length > 0) {
    clauses.push(
      sql`${destinationUrlMappings.channelSlug} = ${filters.channel}`,
    );
  }
  if (filters.country.length > 0) {
    clauses.push(
      sql`${destinationUrlMappings.countryCode} = ${filters.country}`,
    );
  }
  if (filters.product.length > 0) {
    clauses.push(
      sql`${destinationUrlMappings.productSlug} = ${filters.product}`,
    );
  }
  if (filters.search.length > 0) {
    const search = `%${filters.search.toLowerCase()}%`;
    clauses.push(sql`(
      lower(${destinationUrlMappings.destinationUrl}) like ${search}
      or lower(${destinationUrlMappings.label}) like ${search}
      or lower(coalesce(${destinationUrlMappings.notes}, '')) like ${search}
      or lower(coalesce(${destinationUrlMappings.updatedByEmail}, '')) like ${search}
    )`);
  }
  return sql.join(clauses, sql` and `);
}

async function loadUrlMappingRows(
  filters: UrlMappingFilters,
): Promise<DestinationUrlMapping[]> {
  return await db
    .select()
    .from(destinationUrlMappings)
    .where(urlMappingFilterSql(filters))
    .orderBy(desc(destinationUrlMappings.updatedAt))
    .limit(200);
}

async function loadUrlMappingById(
  mappingId: string,
): Promise<DestinationUrlMapping | null> {
  const rows = await db
    .select()
    .from(destinationUrlMappings)
    .where(eq(destinationUrlMappings.id, mappingId))
    .limit(1);
  return rows[0] ?? null;
}

async function loadUrlMappingSnapshots(
  mappingId: string,
): Promise<UrlMappingAdminLoaderData["snapshots"]> {
  return await db
    .select()
    .from(destinationUrlMappingSnapshots)
    .where(eq(destinationUrlMappingSnapshots.mappingId, mappingId))
    .orderBy(desc(destinationUrlMappingSnapshots.createdAt))
    .limit(8);
}

export function findSelectedMapping(
  mappings: DestinationUrlMapping[],
  selectedId: string | null,
): DestinationUrlMapping | null {
  if (selectedId === null) return mappings[0] ?? null;
  return mappings.find((mapping) => mapping.id === selectedId) ?? null;
}

export function includeSelectedMappingRow(
  mappings: DestinationUrlMapping[],
  selectedMapping: DestinationUrlMapping | null,
): DestinationUrlMapping[] {
  if (selectedMapping === null) return mappings;
  if (mappings.some((mapping) => mapping.id === selectedMapping.id)) {
    return mappings;
  }
  return [selectedMapping, ...mappings];
}

function emptyUrlMappingLoaderData(
  filters: UrlMappingFilters,
  coverageFilters: ReturnType<typeof decodeMetaUrlCoverageFilters>,
  schemaWarning: string,
): UrlMappingAdminLoaderData {
  return {
    mappings: [],
    selectedMapping: null,
    snapshots: [],
    channels: [],
    countries: [],
    products: [],
    filters,
    coverageReview: emptyMetaUrlCoverageReview(coverageFilters),
    canMutate: false,
    schemaWarning,
  };
}

export function isUrlMappingSchemaReadinessError(error: unknown): boolean {
  return isAdminSchemaReadinessError(error, [
    'column "status"',
    'column "updated_at"',
    "destination_url_mapping_snapshots",
    "meta_url_spend_coverage_diagnostics",
    "meta_url_mapping_exceptions",
    'column "normalized_destination_url"',
  ]);
}
