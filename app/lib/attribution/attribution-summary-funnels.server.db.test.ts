import { describe, expect, it } from "vitest";

import { FUNNEL_TABLES } from "./attribution-funnel";
import { fetchFunnelAdGroups } from "./attribution-funnel-adgroups.server";
import {
  fetchAdPerformanceByProduct,
  fetchFunnelByProduct,
} from "./attribution-funnel.server";
import { fetchAttributionSummaryFunnelData } from "./attribution-summary-funnels.server";

const META_TABLES = FUNNEL_TABLES.filter(
  (table): boolean => table.platform === "META",
);
const META_PRODUCT_SLUGS = productSlugsForPlatform("META");
const TIKTOK_PRODUCT_SLUGS = productSlugsForPlatform("TIKTOK");

describe("fetchAttributionSummaryFunnelData database equivalence", () => {
  it.each([
    ["month", "2026-06-01", "2026-06-30"],
    ["custom", "2026-01-01", "2026-07-10"],
  ])(
    "matches the previous query results for a representative %s range",
    async (_range, since, until) => {
      const [optimized, metaFunnel, tiktokFunnel, metaAdPerformance, adGroups] =
        await Promise.all([
          fetchAttributionSummaryFunnelData({
            since,
            until,
            productSlugsByPlatform: {
              META: META_PRODUCT_SLUGS,
              TIKTOK: TIKTOK_PRODUCT_SLUGS,
            },
            temperatureTables: META_TABLES,
          }),
          fetchFunnelByProduct(since, until, "META", META_PRODUCT_SLUGS),
          fetchFunnelByProduct(since, until, "TIKTOK", TIKTOK_PRODUCT_SLUGS),
          fetchAdPerformanceByProduct(
            since,
            until,
            "meta",
            "USA",
            META_PRODUCT_SLUGS,
          ),
          fetchFunnelAdGroups(since, until, META_TABLES),
        ]);

      expect(optimized.funnelByPlatform.META).toEqual(metaFunnel);
      expect(optimized.funnelByPlatform.TIKTOK).toEqual(tiktokFunnel);
      expect(optimized.metaAdPerformance).toEqual(metaAdPerformance);
      expect(optimized.temperatureAdGroups).toEqual(adGroups);
    },
  );
});

function productSlugsForPlatform(
  platform: "META" | "TIKTOK",
): ReadonlyArray<string> {
  return [
    ...new Set(
      FUNNEL_TABLES.filter(
        (table): boolean => table.platform === platform,
      ).flatMap((table): ReadonlyArray<string> => table.productSlugs),
    ),
  ];
}
