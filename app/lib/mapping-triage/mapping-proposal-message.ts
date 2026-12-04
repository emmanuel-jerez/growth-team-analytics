/**
 * What a proposal says, and what its follow-ups say.
 *
 * Pure — no database, no Slack, no model — so every sentence this system can
 * post is decided by testable code. The split of labour matches the alerting
 * layer's: one narrated lead sentence carries the MER framing, and everything
 * underneath it is assembled here from facts code established.
 *
 * The lead sentence is the first place the narration contract's coverage-condition
 * rules actually bite. A product-unmapped URL's spend is skipped *before* it
 * reaches `daily_ad_performance`, so it never enters the MER denominator and
 * reported MER reads better than reality. `resolveMerImpact` resolves that
 * direction from the condition, the contract rejects a sentence that states the
 * opposite, and a rejected sentence falls back to one code wrote. Nothing here
 * asks the model what unmapped spend does to MER.
 *
 * Nothing here is a write path. The proposal names a mapping and links to
 * the page where a scope-gated operator can create it; the assistant never
 * creates one.
 */

import type { NarrationFacts } from "../alert-delivery/narration-contract";
import type { IncidentRecoveryAssessment } from "../operational-alerts/incident-recovery";
import type {
  MappingProposalBatch,
  MappingProposalOutcome,
  MappingProposalReadWindow,
  MappingProposalRow,
} from "./mapping-triage.types";

/**
 * Production origin of the app, checked in as a literal for the same reason
 * `agent-definitions/delivery-config.ts` checks in the same value: a Slack
 * reader needs an absolute link, the hostname is public, and a value the
 * deployment would have to supply is a value a deep link can silently lose.
 */
export const MAPPING_PROPOSAL_APP_ORIGIN =
  "https://growth-team-amazon-meta-analytics.vercel.app";

const COVERAGE_REVIEW_PATH = "/admin/url-mappings/coverage-review";

/**
 * What a row whose dates have aged out of every scheduled window can honestly
 * claim. One sentence, stated once, so the drafted and abstained blocks cannot
 * drift on it and neither has to re-case it.
 */
const STALE_SPEND_NOTE =
  "These dates now fall outside every scheduled ingest window, so recovering that spend needs a manual backfill (docs/meta-url-matched-spend-runbook.md).";

/** `operational_incidents.classification` for a mapping proposal. */
export const MAPPING_PROPOSAL_CLASSIFICATION =
  "meta_url_spend_product_unmapped";

/**
 * Surfaces unmapped Meta spend degrades. Stated here rather than borrowed from
 * the ingest-failure blast-radius map: the surfaces overlap, but the reason they
 * are affected is a missing mapping rather than a missing run, and each map
 * should be readable on its own terms.
 */
export const MAPPING_PROPOSAL_AFFECTED_SURFACES: readonly string[] = [
  "MER denominator (mapped Meta/USA spend)",
  "Attribution dashboard spend",
  "Coverage review",
];

/**
 * Deep link to one coverage row's evidence page.
 *
 * Carries the read window explicitly rather than relying on the page's default
 * lookback, so the link still resolves to evidence when it is followed days
 * after the proposal was posted.
 *
 * `coverageRow` comes first on purpose. Slack requires `&` in message text to be
 * sent as `&amp;` and un-escapes it when rendering, so the link resolves — but if
 * a client ever took the entity literally, every parameter after the first would
 * be read under a mangled name. Putting the row key first means the worst case is
 * a link that falls back to the page's default lookback rather than one the page
 * cannot resolve at all.
 */
export function buildCoverageReviewDeepLink(input: {
  coverageRowKey: string;
  readWindow: MappingProposalReadWindow;
}): string {
  const params = new URLSearchParams({
    coverageRow: input.coverageRowKey,
    coverageFrom: input.readWindow.from,
    coverageTo: input.readWindow.to,
  });
  return `${MAPPING_PROPOSAL_APP_ORIGIN}${COVERAGE_REVIEW_PATH}?${params.toString()}`;
}

/**
 * The facts the lead sentence is allowed to see.
 *
 * `coverageCondition` is the load-bearing field: it is what makes the contract
 * police the MER direction instead of leaving it to the model's judgement.
 */
export function buildMappingProposalNarrationFacts(
  batch: MappingProposalBatch,
): NarrationFacts {
  return {
    headline: buildProposalHeadline(batch),
    source: "meta_ads",
    window: { start: batch.window.start, end: batch.window.end },
    coverageCondition: "product_unmapped",
    affectedCount: batch.rows.length,
    amountAtStake: batch.totalSpend,
    affectedSurfaces: MAPPING_PROPOSAL_AFFECTED_SURFACES,
  };
}

function buildProposalHeadline(batch: MappingProposalBatch): string {
  const urlCount = batch.rows.length;
  const drafted = batch.rows.filter(
    (row): boolean => row.outcome.kind === "candidate",
  ).length;
  const subject = `Meta spend on ${String(urlCount)} destination ${pluralize(
    "URL",
    urlCount,
  )} has no product mapping`;
  if (drafted === 0) {
    return `${subject}, and no mapping could be drafted for review`;
  }
  if (drafted === urlCount) {
    return `${subject}; ${String(drafted)} drafted ${pluralize(
      "mapping",
      drafted,
    )} ${drafted === 1 ? "is" : "are"} ready for review`;
  }
  return `${subject}; ${String(drafted)} of ${String(urlCount)} have a drafted mapping ready for review`;
}

/**
 * The message body under the lead sentence: one block per coverage row with the
 * spend at stake, the drafted mapping or the reason there is none, and the deep
 * link into that row's evidence.
 */
export function buildMappingProposalDetail(
  batch: MappingProposalBatch,
): string {
  const blocks = batch.rows.map((row): string =>
    buildRowBlock(row, batch.readWindow),
  );
  return [
    ...blocks,
    "Approving a mapping means creating it in URL Mappings, which stays limited to admin and marketer accounts. Nothing here changes a mapping.",
  ].join("\n\n");
}

/** The whole posted message: narrated lead sentence, then the code-built body. */
export function buildMappingProposalMessage(input: {
  narration: string;
  batch: MappingProposalBatch;
}): string {
  return `${input.narration.trim()}\n\n${buildMappingProposalDetail(input.batch)}`;
}

function buildRowBlock(
  row: MappingProposalRow,
  readWindow: MappingProposalReadWindow,
): string {
  const lines: string[] = [
    `${row.normalizedDestinationUrl} — ${formatUsd(row.adSpend)} across ${String(
      row.adCount,
    )} ${pluralize("ad", row.adCount)}, ${describeDates(row.firstDate, row.lastDate)}.`,
    describeOutcome(row.outcome, row.isRestatable),
    `Evidence: ${buildCoverageReviewDeepLink({
      coverageRowKey: row.coverageRowKey,
      readWindow,
    })}`,
  ];
  return lines.join("\n");
}

function describeOutcome(
  outcome: MappingProposalOutcome,
  isRestatable: boolean,
): string {
  if (outcome.kind === "abstained") {
    const reason =
      outcome.reason === "no_mapped_url_prefix"
        ? "No mapping drafted: no already-mapped destination URL is a prefix of this one, so the product cannot be derived from the URL."
        : "No mapping drafted: several already-mapped destination URLs are prefixes of this one and they disagree about the product.";
    return isRestatable ? reason : `${reason} ${STALE_SPEND_NOTE}`;
  }
  const { candidate } = outcome;
  const bucket = `${candidate.channelSlug} / ${candidate.countryCode} / ${candidate.productSlug}`;
  // What approving it buys depends on whether a scheduled run will restate these
  // dates at all. Promising a recapture for spend no run will touch again would
  // be the one thing a proposal must not do.
  const consequence = !isRestatable
    ? `Approving this covers the URL from here on, but not this spend. ${STALE_SPEND_NOTE}`
    : candidate.adGroupCorroborated
      ? "An ad-group mapping for the same product covers that URL too, so approving this restores both the MER denominator and the Attribution ad-group join."
      : "No ad-group mapping covers that URL, so approving this restores the MER denominator but leaves the URL product-mapped only until an ad-group mapping follows.";
  return `Drafted mapping: ${bucket} (${candidate.confidence} confidence), because the mapped URL ${candidate.derivedFromUrl} is a prefix of it. ${consequence}`;
}

/**
 * The reply posted into a proposal's thread once its mapping exists and a run
 * has restated the dates.
 *
 * Recapture is observed, never predicted: the mapping is in place and this
 * run demonstrably wrote the dates, or the reply says which dates it did not.
 * "Recaptured" is never claimed for a date no scheduled run reached.
 */
export function buildMappingRecaptureObservation(input: {
  runWindow: { since: string; until: string };
  assessment: Exclude<IncidentRecoveryAssessment, { outcome: "not_yet" }>;
  mappedUrlCount: number;
}): string {
  const { runWindow, assessment, mappedUrlCount } = input;
  const applied = `${String(mappedUrlCount)} proposed destination ${pluralize(
    "URL",
    mappedUrlCount,
  )} now ${mappedUrlCount === 1 ? "has" : "have"} a product mapping, and the Meta URL-matched spend ingest succeeded, restating ${runWindow.since} to ${runWindow.until}.`;

  if (assessment.outcome === "recovered") {
    if (assessment.restated === null) return `Recaptured: ${applied}`;
    return `Recaptured: ${applied} That covers ${describeRange(
      assessment.restated,
    )}, the dates this proposal recorded as unmapped, so their spend is now in the MER denominator.`;
  }

  if (assessment.restated === null) {
    return `Mapping applied, spend not recaptured: ${applied} Its window has already moved past ${describeRange(
      assessment.residual,
    )}, the dates this proposal recorded as unmapped, so no scheduled run will restate them. Recovering that spend needs a manual backfill; see docs/meta-url-matched-spend-runbook.md.`;
  }

  return `Mapping applied, spend partly recaptured: ${applied} That covers ${describeRange(
    assessment.restated,
  )}, but ${describeRange(
    assessment.residual,
  )} now falls outside every scheduled window and needs a manual backfill before that spend reaches the MER denominator.`;
}

/**
 * The reply posted when a proposal's dates have aged out of every scheduled
 * window and its URLs are still unmapped.
 *
 * A proposal has to be able to settle without being acted on. An unsettled
 * proposal suppresses any later proposal about the same URLs, so one nobody
 * answered would mute those URLs permanently — and the dates it was raised about
 * stop being recoverable long before that.
 */
export function buildMappingProposalStaleObservation(input: {
  unmappedUrlCount: number;
  window: { start: string; end: string };
}): string {
  const { unmappedUrlCount, window } = input;
  return `Closing this proposal unanswered: ${String(
    unmappedUrlCount,
  )} destination ${pluralize("URL", unmappedUrlCount)} still ${
    unmappedUrlCount === 1 ? "has" : "have"
  } no product mapping, and ${describeRange(
    window,
  )} now falls outside every scheduled ingest window, so that spend can only be recovered by a manual backfill. If these URLs are still spending, the next scheduled run will raise a fresh proposal for the dates that are still in range.`;
}

function describeRange(range: { start: string; end: string }): string {
  if (range.start === range.end) return range.start;
  return `${range.start} to ${range.end}`;
}

function describeDates(firstDate: string, lastDate: string): string {
  if (firstDate === lastDate) return `on ${firstDate}`;
  return `${firstDate} to ${lastDate}`;
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function pluralize(noun: string, count: number): string {
  return count === 1 ? noun : `${noun}s`;
}
