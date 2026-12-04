import { formatCompactCurrency } from "~/lib/formatting/metrics";
import {
  DASHBOARD_VISIBLE_PLATFORMS,
  isDashboardPlatformVisible,
} from "~/lib/attribution/attribution-funnel";
import type { AttributionPlatform } from "~/lib/ingest/attribution-campaign-parser.types";
import type { AttributionTrendPoint } from "../../../attribution.types";
import {
  META_USA_AD_SPEND_LABEL,
  META_USA_EFFICIENCY_LABEL,
} from "../../../attribution.metrics";
import type {
  AttributionTrendMetric,
  AttributionTrendMetricGroup,
} from "./AttributionTrendChart.types";

const PLATFORM_ATTRIBUTION_REVENUE_METRIC_IDS: ReadonlyArray<
  "metaAttributionRevenue" | "tiktokAttributionRevenue"
> = ["metaAttributionRevenue", "tiktokAttributionRevenue"];

export const ATTRIBUTION_TREND_METRICS: ReadonlyArray<AttributionTrendMetric> =
  [
    {
      id: "amazonRevenue",
      label: "Amazon revenue",
      color: "#0f766e",
      valueForPoint: (point) => point.totalAmazonRevenue,
    },
    {
      id: "adSpend",
      label: META_USA_AD_SPEND_LABEL,
      color: "#7c3aed",
      valueForPoint: (point) => point.totalAdSpend,
    },
    {
      id: "attributionRevenue",
      label: "Attribution revenue (BRB)",
      color: "#c2410c",
      valueForPoint: (point) => point.attributionRevenueWithBrb,
    },
    {
      id: "metaAttributionRevenue",
      label: "Meta Attribution revenue (BRB)",
      color: "#2563eb",
      valueForPoint: (point) => point.metaAttributionRevenueWithBrb,
    },
    {
      id: "tiktokAttributionRevenue",
      label: "TikTok Attribution revenue (BRB)",
      color: "#db2777",
      valueForPoint: (point) => point.tiktokAttributionRevenueWithBrb,
    },
    {
      id: "mer",
      label: META_USA_EFFICIENCY_LABEL,
      color: "#047857",
      valueForPoint: (point) => point.mer,
    },
    {
      id: "attributionRoas",
      // Meta-scoped: the numerator is narrowed to the platforms the resolved
      // spend denominator covers, so this is not the quotient of the
      // cross-channel "Attribution revenue (BRB)" series plotted beside it.
      label: "Meta Attribution ROAS (BRB)",
      color: "#b45309",
      valueForPoint: (point) => point.attributionRoas,
    },
  ];

export const ATTRIBUTION_TREND_METRIC_GROUPS: ReadonlyArray<AttributionTrendMetricGroup> =
  [
    {
      id: "money",
      title: "Revenue and spend",
      description:
        "Compare recorded Amazon revenue, mapped Meta/USA ad spend, and BRB-inclusive Attribution revenue.",
      ariaLabel: "Daily revenue, spend, and Attribution trend",
      metricIds: [
        "amazonRevenue",
        "adSpend",
        "attributionRevenue",
        "metaAttributionRevenue",
        "tiktokAttributionRevenue",
      ],
      formatValue: formatCompactCurrency,
    },
    {
      id: "efficiency",
      title: "Efficiency",
      description:
        "Compare Amazon revenue ÷ mapped Meta/USA spend with BRB-inclusive Meta Attribution ROAS.",
      ariaLabel: "Daily scoped efficiency and Attribution ROAS trend",
      metricIds: ["mer", "attributionRoas"],
      formatValue: formatRatio,
    },
  ];

export function availableAttributionTrendMetrics(
  points: ReadonlyArray<AttributionTrendPoint>,
  visiblePlatforms: ReadonlyArray<AttributionPlatform> = DASHBOARD_VISIBLE_PLATFORMS,
): ReadonlyArray<AttributionTrendMetric> {
  return ATTRIBUTION_TREND_METRICS.filter(
    (metric) =>
      isDashboardVisibleMetric(metric, visiblePlatforms) &&
      points.some((point) => metric.valueForPoint(point) !== null) &&
      !isRedundantAttributionRevenueMetric(metric.id, points, visiblePlatforms),
  );
}

function isDashboardVisibleMetric(
  metric: AttributionTrendMetric,
  visiblePlatforms: ReadonlyArray<AttributionPlatform>,
): boolean {
  return (
    metric.id !== "tiktokAttributionRevenue" ||
    isDashboardPlatformVisible("TIKTOK", visiblePlatforms)
  );
}

function isRedundantAttributionRevenueMetric(
  metricId: AttributionTrendMetric["id"],
  points: ReadonlyArray<AttributionTrendPoint>,
  visiblePlatforms: ReadonlyArray<AttributionPlatform>,
): boolean {
  if (metricId !== "attributionRevenue") return false;

  return PLATFORM_ATTRIBUTION_REVENUE_METRIC_IDS.some((platformMetricId) => {
    const platformMetric: AttributionTrendMetric | undefined =
      ATTRIBUTION_TREND_METRICS.find(
        (metric) => metric.id === platformMetricId,
      );
    return (
      platformMetric !== undefined &&
      isDashboardVisibleMetric(platformMetric, visiblePlatforms) &&
      totalMatchesPlatformRevenue(points, platformMetricId)
    );
  });
}

function totalMatchesPlatformRevenue(
  points: ReadonlyArray<AttributionTrendPoint>,
  platformMetricId: "metaAttributionRevenue" | "tiktokAttributionRevenue",
): boolean {
  const platformMetric: AttributionTrendMetric | undefined =
    ATTRIBUTION_TREND_METRICS.find((metric) => metric.id === platformMetricId);
  if (platformMetric === undefined) return false;

  let hasReportedRevenue = false;
  for (const point of points) {
    const total: number | null = point.attributionRevenueWithBrb;
    const platform: number | null = platformMetric.valueForPoint(point);
    if (total === null && platform === null) continue;
    if (total === null || platform === null || total !== platform) return false;
    hasReportedRevenue = true;
  }

  return hasReportedRevenue;
}

function formatRatio(value: number): string {
  return value.toFixed(2);
}
