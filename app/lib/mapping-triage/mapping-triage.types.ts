/**
 * Vocabulary for the mapping triage assistant.
 *
 * A sibling `.types.ts` so the drafting rules, the message builder, the
 * orchestration, and their tests share one description of a proposal without
 * importing each other's implementation.
 */

import type { OperationalIncidentWindow } from "../operational-incidents/operational-incidents.types";

/**
 * How much corroboration a drafted mapping has.
 *
 * `high` — an already-mapped destination URL is a prefix of this one *and* an
 * ad-group URL mapping for the same product covers that prefix. Approving the
 * proposal would restore both the MER denominator and the Amazon Attribution
 * ad-group join.
 *
 * `medium` — only the product mapping corroborates. The spend would land in the
 * MER denominator, but nothing yet joins it to Attribution revenue per ad
 * group, so the URL would move from unmapped to product-mapped-only.
 */
export type MappingCandidateConfidence = "high" | "medium";

/**
 * Why no mapping was drafted. Abstention is the fail-closed default: the
 * assistant proposes only what it can derive, and says plainly when it cannot:
 * ambiguity means abstain, not guess.
 */
export type MappingProposalAbstention =
  /** No already-mapped destination URL is a prefix of this one. */
  | "no_mapped_url_prefix"
  /** Several are, and they disagree about the product. */
  | "conflicting_mapped_urls";

export interface MappingCandidate {
  channelSlug: string;
  countryCode: string;
  productSlug: string;
  /** The already-mapped destination URL the candidate was derived from. */
  derivedFromUrl: string;
  /** Whether an ad-group URL mapping for the same product covers that prefix. */
  adGroupCorroborated: boolean;
  confidence: MappingCandidateConfidence;
}

export type MappingProposalOutcome =
  | { kind: "candidate"; candidate: MappingCandidate }
  | { kind: "abstained"; reason: MappingProposalAbstention };

export interface MappingProposalRow {
  /** The `coverageRow` key the coverage-review page deep-links by. */
  coverageRowKey: string;
  normalizedDestinationUrl: string;
  /** Unmapped spend on this URL across the read window, in dollars. */
  adSpend: number;
  firstDate: string;
  lastDate: string;
  adCount: number;
  /**
   * Whether a scheduled run will still restate any of these dates.
   *
   * `false` means approving the mapping cannot bring this spend back — only a
   * manual backfill can — so the proposal has to say so instead of promising a
   * recapture it cannot deliver.
   */
  isRestatable: boolean;
  outcome: MappingProposalOutcome;
}

/** The date range a coverage read covered, as the review filters express it. */
export interface MappingProposalReadWindow {
  from: string;
  to: string;
}

export interface MappingProposalBatch {
  rows: readonly MappingProposalRow[];
  /** The dates the unmapped spend actually falls on, for the ledger window. */
  window: OperationalIncidentWindow;
  /** The coverage read this batch came from, for the deep links. */
  readWindow: MappingProposalReadWindow;
  /** Total unmapped spend across the batch's rows, in dollars. */
  totalSpend: number;
}
