import {
  formatCompactCurrency,
  formatNullableInteger,
  formatPreciseCurrency,
} from "~/lib/formatting/metrics";
import type { FunnelAdGroupRow } from "~/lib/attribution/attribution-funnel.types";
import type {
  AdGroupTrendMetric,
  AdGroupTrendMetricGroup,
} from "./AdGroupTrendChart.types";

export const AD_GROUP_TREND_METRICS: ReadonlyArray<AdGroupTrendMetric> = [
  {
    id: "spend",
    label: "Ad spend",
    color: "#7c3aed",
    valueForRow: (row) => row.adSpend,
    isAvailableForRow: (row) => row.adSpend !== null,
  },
  {
    id: "revenue",
    label: "Attribution revenue (BRB)",
    color: "#c2410c",
    valueForRow: (row) => row.revenueWithBrb,
    isAvailableForRow: hasAttributionData,
  },
  {
    id: "roas",
    label: "ROAS",
    color: "#047857",
    valueForRow: (row) => row.roas,
    isAvailableForRow: (row) => hasAttributionData(row) && row.roas !== null,
  },
  {
    id: "epv",
    label: "EPV",
    color: "#b45309",
    valueForRow: (row) => row.epv,
    isAvailableForRow: (row) => hasAttributionData(row) && row.epv !== null,
  },
  {
    id: "clickThroughs",
    label: "Attribution clicks",
    color: "#2563eb",
    valueForRow: (row) => row.clickThroughs,
    isAvailableForRow: hasAttributionData,
  },
  {
    id: "detailPageViews",
    label: "Detail page views",
    color: "#0891b2",
    valueForRow: (row) => row.detailPageViews,
    isAvailableForRow: hasAttributionData,
  },
  {
    id: "addToCarts",
    label: "Add to carts",
    color: "#db2777",
    valueForRow: (row) => row.addToCarts,
    isAvailableForRow: hasAttributionData,
  },
  {
    id: "purchases",
    label: "Purchases",
    color: "#9333ea",
    valueForRow: (row) => row.purchases,
    isAvailableForRow: hasAttributionData,
  },
  {
    id: "unitsSold",
    label: "Units sold",
    color: "#4f46e5",
    valueForRow: (row) => row.unitsSold,
    isAvailableForRow: hasAttributionData,
  },
  {
    id: "impressions",
    label: "Impressions",
    color: "#4b5563",
    valueForRow: (row) => row.impressions,
    isAvailableForRow: (row) => row.impressions !== null,
  },
  {
    id: "adClicks",
    label: "Platform ad clicks",
    color: "#0f766e",
    valueForRow: (row) => row.adClicks,
    isAvailableForRow: (row) => row.adClicks !== null,
  },
];

function hasAttributionData(row: FunnelAdGroupRow): boolean {
  return row.hasAttributionData ?? true;
}

export const AD_GROUP_TREND_METRIC_GROUPS: ReadonlyArray<AdGroupTrendMetricGroup> =
  [
    {
      id: "money",
      title: "Spend and revenue",
      description:
        "Compare daily ad spend with BRB-inclusive Attribution revenue.",
      ariaLabel: "Daily ad group spend and Attribution revenue trend",
      metricIds: ["spend", "revenue"],
      formatValue: formatCompactCurrency,
    },
    {
      id: "efficiency",
      title: "ROAS",
      description:
        "Daily BRB-inclusive Attribution revenue divided by same-day ad spend.",
      ariaLabel: "Daily ad group ROAS trend",
      metricIds: ["roas"],
      formatValue: formatRatio,
    },
    {
      id: "epv",
      title: "Earnings per visitor",
      description: "Daily BRB-inclusive revenue per Attribution click.",
      ariaLabel: "Daily ad group earnings per visitor trend",
      metricIds: ["epv"],
      formatValue: formatPreciseCurrency,
    },
    {
      id: "attribution-funnel",
      title: "Attribution funnel",
      description: "Compare daily Attribution funnel counts.",
      ariaLabel: "Daily ad group Attribution funnel trend",
      metricIds: [
        "clickThroughs",
        "detailPageViews",
        "addToCarts",
        "purchases",
        "unitsSold",
      ],
      formatValue: formatCount,
    },
    {
      id: "ad-delivery",
      title: "Ad delivery",
      description: "Compare daily platform-reported delivery counts.",
      ariaLabel: "Daily ad group delivery trend",
      metricIds: ["impressions", "adClicks"],
      formatValue: formatCount,
    },
  ];

function formatCount(value: number): string {
  return formatNullableInteger(value);
}

function formatRatio(value: number): string {
  return value.toFixed(2);
}
