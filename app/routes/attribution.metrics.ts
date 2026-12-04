/**
 * Visible names for the current read-time spend reconciliation. Keep every
 * dashboard surface on these terms: the denominator is mapped Meta/USA spend
 * while the numerator is whole-account USA Amazon revenue from the same
 * resolved dates. The separate raw revenue total remains whole-range.
 *
 * The scope phrase is interpolated from `SPEND_RECONCILIATION_SCOPE` rather
 * than written out, so widening the scope rewords the dashboard the same way it
 * rewords the agent surfaces. `attribution.metrics.test.ts` pins the rest of
 * each string, which is prose a human maintains.
 */

import { SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL } from "~/lib/attribution/daily-spend-reconciliation";

export const META_USA_AD_SPEND_LABEL = `Mapped ${SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL} ad spend`;
export const META_USA_EFFICIENCY_LABEL = `Amazon revenue ÷ mapped ${SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL} spend`;
export const META_USA_SPEND_SCOPE_NOTICE = `Spend figures currently cover mapped ${SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL} only and can be a floor while facts remain unmapped or are still landing. Amazon revenue covers the full selected range; efficiency pairs whole-account USA Amazon revenue with mapped ${SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL} spend only on dates with resolved spend, so it is not cross-channel MER until TikTok spend coverage is available.`;
