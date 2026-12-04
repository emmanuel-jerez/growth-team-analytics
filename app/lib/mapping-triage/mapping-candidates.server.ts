/**
 * Which unmapped destination URLs are worth proposing, and what to propose for
 * them.
 *
 * Pure apart from reusing the ingest's own URL normalizer, which is what makes
 * this `.server.ts`: comparing a coverage row's URL against a mapping's URL has
 * to normalize both the way the matcher does, or a proposal could suggest a
 * mapping the next ingest run would not use.
 *
 * ## Where a candidate comes from
 *
 * From the destination URL, and only from it. The obvious alternative — reading
 * the product out of the campaign name — was ruled out against live data rather
 * than on taste: every Meta campaign name currently carrying Amazon-click spend
 * is of the shape `BOF - NeckC - Amazon - USA - CBO - NECK PIXEL EVENT`, which
 * is not the documented "FB Report Campaign Name" form and which
 * `parseMetaReportName` therefore drops by design (see
 * `docs/campaign-naming-grammar.md` §"Edge cases", item 3). A drafting rule
 * built on that parser would abstain on every real row.
 *
 * What does work is that destination URLs are systematic. `…/nc10` is mapped to
 * `meta / USA / neck_cream`, and a new creative pointing at `…/nc10-reset` is
 * the same bucket with a suffix. So a candidate is derived when an
 * already-mapped URL is a **prefix of the unmapped one at a non-alphanumeric
 * boundary** — which is precisely the rule that lets `…/nc10` suggest
 * `…/nc10-reset` while refusing to let it suggest `…/nc100`, the non-match the
 * URL-matched spend runbook calls out explicitly.
 *
 * ## What it refuses to do
 *
 * The matcher itself is exact-match and stays exact-match; nothing here widens
 * it. A proposal is a draft for a human to approve through the existing
 * scope-gated mutation, so the rules are tuned to abstain rather than to reach:
 * two mapped prefixes that disagree abstain, a bare-host mapping is ignored
 * rather than allowed to claim every URL under it, and a URL that has since been
 * mapped is dropped before it can be proposed again.
 */

import { normalizeDestinationUrl } from "../ingest/meta-creative-url.server";
import type {
  DestinationUrlMapping,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import type { MetaUrlCoverageReviewRow } from "../meta-url-coverage/meta-url-coverage.types";
import type {
  MappingCandidate,
  MappingProposalBatch,
  MappingProposalOutcome,
  MappingProposalReadWindow,
  MappingProposalRow,
} from "./mapping-triage.types";

/**
 * The unmapped spend on one destination URL that makes it worth interrupting
 * someone about, in dollars over the read window.
 *
 * Calibrated against the live account rather than picked round: two weeks of
 * Meta URL-matched spend runs to roughly a quarter of a million dollars across
 * about twenty destination URLs, and the residue that sits unmapped on a
 * healthy day is tens of dollars — a stray ad, not a missing mapping. The one
 * real gap in that window was a new creative URL carrying about $2,500. A
 * hundred dollars is comfortably above the noise and far below anything worth
 * missing; a URL under it distorts the MER denominator by less than a twentieth
 * of a percent and is still visible on the coverage page.
 */
export const MAPPING_PROPOSAL_SPEND_THRESHOLD_USD = 100;

/**
 * How many rows one proposal may name.
 *
 * Bounded because the proposal is a Slack message with a per-row deep link, and
 * `chat.postMessage` truncates a section block at 3000 characters — a proposal
 * that lost its last link to truncation would be worse than one that named
 * fewer URLs. Rows left out are not dropped: they are not covered by an
 * unsettled proposal, so the next run proposes them.
 */
export const MAPPING_PROPOSAL_MAX_ROWS = 3;

/**
 * Days of coverage a proposal reads, inclusive of both ends.
 *
 * Deliberately the coverage-review page's own default lookback rather than the
 * ingest's seven-day restatement window, so a proposal's spend total and the
 * evidence page its link opens describe the same fourteen days. Reading wider
 * than the run window also catches a URL whose spend only crosses the threshold
 * once more than a week of it is counted.
 *
 * Spend in the older half of that window is proposed too, once: it is missing
 * from the MER denominator whether or not a scheduled run will restate it. What
 * changes is what the proposal claims — see `restatedFrom` and
 * `reportedThrough`.
 */
export const MAPPING_PROPOSAL_LOOKBACK_DAYS = 14;

interface ProductMappingBucket {
  normalizedUrl: string;
  channelSlug: string;
  countryCode: string;
  productSlug: string;
}

export interface DraftMappingProposalsInput {
  /** Coverage rows for the read window, at `status: "all"`. */
  coverageRows: readonly MetaUrlCoverageReviewRow[];
  readWindow: MappingProposalReadWindow;
  /**
   * The first date the run that just finished restated — the ingest window's
   * `since`.
   *
   * Not a filter. A row whose spend all predates it is still worth one proposal:
   * the money is still missing from the MER denominator, and mapping the URL
   * still covers it if the creative resumes. It changes what the proposal *says*
   * — see `MappingProposalRow.isRestatable` — because approving a mapping cannot
   * recapture spend no scheduled run will restate, and a proposal that implied
   * otherwise would be lying.
   *
   * The comparison against it is strict, and that is not an off-by-one. The
   * scheduled window slides a day per run, so this date is the last one the run
   * that just finished covered and the first one every future run has already
   * moved past — the same boundary `assessIncidentRecovery` calls
   * `backfill_required`. A row ending on it is already unrecoverable by mapping.
   */
  restatedFrom: string;
  /**
   * The last date already reported for each coverage row key, from every
   * proposal that named it — including proposals that have since closed.
   *
   * This is what makes a proposal happen once. Suppressing only while a proposal
   * is unsettled is not enough, because closing one frees its URLs again: a row
   * whose spend has stopped would be closed and re-proposed on every run. A row
   * comes back only when it has unmapped spend on a date no earlier proposal
   * about it has already reported.
   */
  reportedThrough?: ReadonlyMap<string, string>;
  mappings: readonly DestinationUrlMapping[];
  adGroupMappings: readonly MetaAdGroupUrlMapping[];
  /** Keys an unsettled proposal already named; never proposed twice. */
  excludedKeys?: ReadonlySet<string>;
  spendThreshold?: number;
  maxRows?: number;
}

/**
 * The read window a run's coverage read should cover: `MAPPING_PROPOSAL_LOOKBACK_DAYS`
 * ending on the last date the run restated.
 */
export function buildMappingProposalReadWindow(
  runWindowUntil: string,
): MappingProposalReadWindow {
  return {
    from: addIsoDays(runWindowUntil, -(MAPPING_PROPOSAL_LOOKBACK_DAYS - 1)),
    to: runWindowUntil,
  };
}

/**
 * Drafts one batch, or `null` when there is nothing to propose — which is the
 * ordinary case and the reason a healthy day is silent.
 */
export function draftMappingProposals(
  input: DraftMappingProposalsInput,
): MappingProposalBatch | null {
  const productBuckets = buildProductBuckets(input.mappings);
  const adGroupProductsByUrl = buildAdGroupProductIndex(input.adGroupMappings);
  const threshold =
    input.spendThreshold ?? MAPPING_PROPOSAL_SPEND_THRESHOLD_USD;
  const maxRows = input.maxRows ?? MAPPING_PROPOSAL_MAX_ROWS;
  const excludedKeys = input.excludedKeys ?? new Set<string>();

  const reportedThrough = input.reportedThrough ?? new Map<string, string>();

  const eligible = input.coverageRows
    .filter((row): boolean =>
      isEligible(row, {
        threshold,
        excludedKeys,
        productBuckets,
        reportedThrough,
      }),
    )
    .sort((left, right): number => right.adSpend - left.adSpend)
    .slice(0, maxRows);

  const rows: MappingProposalRow[] = [];
  for (const row of eligible) {
    const normalizedDestinationUrl = row.normalizedDestinationUrl;
    // Narrowed by `isEligible`; repeated for the type rather than asserted.
    if (normalizedDestinationUrl === null) continue;
    rows.push({
      coverageRowKey: row.key,
      normalizedDestinationUrl,
      adSpend: row.adSpend,
      firstDate: row.firstDate,
      lastDate: row.lastDate,
      adCount: row.adCount,
      isRestatable: row.lastDate > input.restatedFrom,
      outcome: deriveOutcome(
        normalizedDestinationUrl,
        productBuckets,
        adGroupProductsByUrl,
      ),
    });
  }

  if (rows.length === 0) return null;

  return {
    rows,
    window: {
      start: rows.reduce(
        (earliest, row) =>
          row.firstDate < earliest ? row.firstDate : earliest,
        rows[0]?.firstDate ?? input.readWindow.from,
      ),
      end: rows.reduce(
        (latest, row) => (row.lastDate > latest ? row.lastDate : latest),
        rows[0]?.lastDate ?? input.readWindow.to,
      ),
    },
    readWindow: input.readWindow,
    totalSpend: rows.reduce((total, row) => total + row.adSpend, 0),
  };
}

/**
 * Splits a proposal's coverage rows into the ones that now have an active
 * product mapping and the ones that do not.
 *
 * This is the settlement signal. The only approval path is creating the mapping
 * through the existing scope-gated admin mutation, so the mapping existing is
 * the observable fact that the proposal was accepted — and its absence is why a
 * proposal keeps waiting. Exact-match, because that is how the matcher resolves
 * a product: the prefix rule above drafts candidates and never decides matches.
 */
export function partitionCoverageRowsByMapping(
  coverageRowKeys: readonly string[],
  mappings: readonly DestinationUrlMapping[],
): { mapped: readonly string[]; unmapped: readonly string[] } {
  const mappedUrls = new Set(
    buildProductBuckets(mappings).map((bucket): string => bucket.normalizedUrl),
  );
  const mapped: string[] = [];
  const unmapped: string[] = [];
  for (const key of coverageRowKeys) {
    const normalized = normalizeDestinationUrl(key);
    if (normalized !== null && mappedUrls.has(normalized)) {
      mapped.push(key);
      continue;
    }
    unmapped.push(key);
  }
  return { mapped, unmapped };
}

function isEligible(
  row: MetaUrlCoverageReviewRow,
  context: {
    threshold: number;
    excludedKeys: ReadonlySet<string>;
    productBuckets: readonly ProductMappingBucket[];
    reportedThrough: ReadonlyMap<string, string>;
  },
): boolean {
  // Only the product-unmapped condition. `needs_review` rows mix ambiguity,
  // stale keys and PR/influencer traffic, and `product_mapped_only` rows are
  // already in the MER denominator — each is a different condition with a
  // different MER direction, and one message can only carry one honestly.
  if (row.status !== "unmapped") return false;
  // A row with no normalized URL cannot be mapped by URL at all, so there is
  // nothing to propose and nothing an operator could approve.
  if (row.normalizedDestinationUrl === null) return false;
  if (row.adSpend < context.threshold) return false;
  if (context.excludedKeys.has(row.key)) return false;
  // Already reported, and nothing has happened since that a proposal has not
  // already said: an earlier proposal named this row through a date no earlier
  // than its latest unmapped spend. Said once is the whole rule — repeating it
  // is what would turn the channel into noise, and closing that earlier proposal
  // does not make the URL new again.
  const reportedThrough = context.reportedThrough.get(row.key);
  if (reportedThrough !== undefined && row.lastDate <= reportedThrough) {
    return false;
  }
  // The row's status is historical: it aggregates every date in the window, so
  // a URL somebody mapped last week still reads `unmapped` for the days before
  // they did. Proposing it again would ask for work already done.
  const normalized = normalizeDestinationUrl(row.normalizedDestinationUrl);
  if (normalized === null) return false;
  return !context.productBuckets.some(
    (bucket): boolean => bucket.normalizedUrl === normalized,
  );
}

function deriveOutcome(
  normalizedDestinationUrl: string,
  productBuckets: readonly ProductMappingBucket[],
  adGroupProductsByUrl: ReadonlyMap<string, ReadonlySet<string>>,
): MappingProposalOutcome {
  const normalized = normalizeDestinationUrl(normalizedDestinationUrl);
  if (normalized === null) {
    return { kind: "abstained", reason: "no_mapped_url_prefix" };
  }

  const prefixes = productBuckets
    .filter((bucket): boolean =>
      isBoundaryPrefix(bucket.normalizedUrl, normalized),
    )
    // Longest first: the most specific mapped URL is the best evidence.
    .sort(
      (left, right): number =>
        right.normalizedUrl.length - left.normalizedUrl.length,
    );

  const best = prefixes[0];
  if (best === undefined) {
    return { kind: "abstained", reason: "no_mapped_url_prefix" };
  }

  const tuples = new Set(
    prefixes.map(
      (bucket): string =>
        `${bucket.channelSlug}\0${bucket.countryCode}\0${bucket.productSlug}`,
    ),
  );
  if (tuples.size > 1) {
    return { kind: "abstained", reason: "conflicting_mapped_urls" };
  }

  const adGroupCorroborated = hasAdGroupCorroboration({
    normalized,
    productSlug: best.productSlug,
    adGroupProductsByUrl,
  });
  const candidate: MappingCandidate = {
    channelSlug: best.channelSlug,
    countryCode: best.countryCode,
    productSlug: best.productSlug,
    derivedFromUrl: best.normalizedUrl,
    adGroupCorroborated,
    confidence: adGroupCorroborated ? "high" : "medium",
  };
  return { kind: "candidate", candidate };
}

function hasAdGroupCorroboration(input: {
  normalized: string;
  productSlug: string;
  adGroupProductsByUrl: ReadonlyMap<string, ReadonlySet<string>>;
}): boolean {
  for (const [url, products] of input.adGroupProductsByUrl) {
    if (!isBoundaryPrefix(url, input.normalized)) continue;
    if (products.has(input.productSlug)) return true;
  }
  return false;
}

/**
 * Whether `prefix` is a prefix of `url` that ends at a boundary rather than
 * mid-token.
 *
 * The boundary test is the whole point. Both strings are normalized, so they
 * share `https://host` and differ only from the path onwards; requiring the next
 * character to be non-alphanumeric is what keeps `…/nc10` from claiming
 * `…/nc100` while still letting it claim `…/nc10-reset`. A mapping with no path
 * of its own is skipped: it would otherwise be a prefix of every URL on the
 * host and hand its product to all of them.
 */
function isBoundaryPrefix(prefix: string, url: string): boolean {
  if (!hasPathSegment(prefix)) return false;
  if (prefix.length >= url.length) return false;
  if (!url.startsWith(prefix)) return false;
  const boundary = url.charAt(prefix.length);
  return !/[a-z0-9]/.test(boundary);
}

function hasPathSegment(normalizedUrl: string): boolean {
  try {
    const pathname = new URL(normalizedUrl).pathname;
    return pathname !== "" && pathname !== "/";
  } catch {
    return false;
  }
}

function buildProductBuckets(
  mappings: readonly DestinationUrlMapping[],
): ProductMappingBucket[] {
  const buckets: ProductMappingBucket[] = [];
  for (const mapping of mappings) {
    const normalizedUrl = normalizeDestinationUrl(mapping.destinationUrl);
    if (normalizedUrl === null) continue;
    buckets.push({
      normalizedUrl,
      channelSlug: mapping.channelSlug,
      countryCode: mapping.countryCode,
      productSlug: mapping.productSlug,
    });
  }
  return buckets;
}

function buildAdGroupProductIndex(
  mappings: readonly MetaAdGroupUrlMapping[],
): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const mapping of mappings) {
    const normalizedUrl = normalizeDestinationUrl(mapping.destinationUrl);
    if (normalizedUrl === null) continue;
    const products = index.get(normalizedUrl) ?? new Set<string>();
    products.add(mapping.productSlug);
    index.set(normalizedUrl, products);
  }
  return index;
}

function addIsoDays(iso: string, days: number): string {
  const parsedMs = Date.parse(`${iso}T00:00:00.000Z`);
  return new Date(parsedMs + days * 86_400_000).toISOString().slice(0, 10);
}
