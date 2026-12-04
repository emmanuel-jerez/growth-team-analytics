import { addAdGroupMetrics, emptyAdGroupMetrics } from "./attribution-funnel";
import type {
  FunnelAdGroupMetrics,
  FunnelAdGroupRow,
  FunnelTemperatureBucket,
  FunnelTemperatureBucketId,
} from "./attribution-funnel.types";

const TOP_FUNNEL_BUCKET: FunnelTemperatureBucket = {
  id: "top",
  label: "Top Funnel",
  ...emptyAdGroupMetrics(),
};
const BOTTOM_FUNNEL_BUCKET: FunnelTemperatureBucket = {
  id: "bottom",
  label: "Bottom Funnel",
  ...emptyAdGroupMetrics(),
};
const INFLUENCER_BUCKET: FunnelTemperatureBucket = {
  id: "influencer",
  label: "Influencer",
  ...emptyAdGroupMetrics(),
};

export function classifyFunnelTemperature(
  normalizedAdGroupLabel: string,
): FunnelTemperatureBucketId {
  const normalizedLabel: string = normalizedAdGroupLabel.trim().toUpperCase();
  if (hasInfluencerToken(normalizedLabel)) return "influencer";
  return normalizedLabel.startsWith("BOF") ? "bottom" : "top";
}

// Ad-group labels are underscore-delimited (`TOF_..._INFLUENCER`) and `_` is
// a regex word character, so a /\bINFLUENCER\b/ check would never match at
// `_INFLUENCER`. Splitting on underscores and spaces keeps the whole-word
// requirement without that boundary trap.
function hasInfluencerToken(normalizedLabel: string): boolean {
  return normalizedLabel.split(/[_\s]+/).includes("INFLUENCER");
}

export function emptyFunnelTemperatureBreakdown(): ReadonlyArray<FunnelTemperatureBucket> {
  return [
    cloneTemperatureBucket(TOP_FUNNEL_BUCKET),
    cloneTemperatureBucket(BOTTOM_FUNNEL_BUCKET),
    cloneTemperatureBucket(INFLUENCER_BUCKET),
  ];
}

export function buildFunnelTemperatureBreakdown(
  rowsByTable: Map<string, ReadonlyArray<FunnelAdGroupRow>>,
): ReadonlyArray<FunnelTemperatureBucket> {
  const byBucket: Map<FunnelTemperatureBucketId, FunnelTemperatureBucket> =
    new Map(
      emptyFunnelTemperatureBreakdown().map(
        (
          bucket: FunnelTemperatureBucket,
        ): [FunnelTemperatureBucketId, FunnelTemperatureBucket] => [
          bucket.id,
          bucket,
        ],
      ),
    );
  const spendKeys: Set<string> = new Set<string>();

  for (const rows of rowsByTable.values()) {
    for (const row of rows) {
      const bucketId: FunnelTemperatureBucketId = classifyFunnelTemperature(
        row.adGroupName,
      );
      const bucket: FunnelTemperatureBucket | undefined =
        byBucket.get(bucketId);
      if (bucket === undefined) continue;

      const spendKey: string = `${row.date}\0${row.canonicalAdGroupKey}`;
      const shouldAddSpend: boolean = !spendKeys.has(spendKey);
      spendKeys.add(spendKey);

      addAdGroupMetrics(bucket, {
        clickThroughs: row.clickThroughs,
        detailPageViews: row.detailPageViews,
        addToCarts: row.addToCarts,
        purchases: row.purchases,
        unitsSold: row.unitsSold,
        revenueWithBrb: row.revenueWithBrb,
        adSpend: shouldAddSpend ? row.adSpend : null,
        impressions: shouldAddSpend ? row.impressions : null,
        adClicks: shouldAddSpend ? row.adClicks : null,
      });
    }
  }

  return emptyFunnelTemperatureBreakdown().map(
    (emptyBucket: FunnelTemperatureBucket): FunnelTemperatureBucket => {
      const bucket: FunnelTemperatureBucket | undefined = byBucket.get(
        emptyBucket.id,
      );
      return bucket ?? emptyBucket;
    },
  );
}

function cloneTemperatureBucket(
  bucket: FunnelTemperatureBucket,
): FunnelTemperatureBucket {
  const metrics: FunnelAdGroupMetrics = emptyAdGroupMetrics();
  addAdGroupMetrics(metrics, {
    clickThroughs: bucket.clickThroughs,
    detailPageViews: bucket.detailPageViews,
    addToCarts: bucket.addToCarts,
    purchases: bucket.purchases,
    unitsSold: bucket.unitsSold,
    revenueWithBrb: bucket.revenueWithBrb,
    adSpend: bucket.adSpend,
    impressions: bucket.impressions,
    adClicks: bucket.adClicks,
  });

  return {
    id: bucket.id,
    label: bucket.label,
    ...metrics,
  };
}
