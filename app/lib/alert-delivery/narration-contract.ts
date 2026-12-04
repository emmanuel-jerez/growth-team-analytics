/**
 * The narration contract: what the model is told, and what it is not allowed to
 * come back with.
 *
 * Pure by design — no SDK import, no network, no database — so the invariants
 * below are unit-testable without mocking a client. `narration.server.ts` is
 * the thin part that actually makes the call.
 *
 * Two rules govern everything here, and both come from the repository's data
 * model rather than from prompt taste:
 *
 * 1. **Code decides the facts; the model only writes the sentence.** Whether a
 *    coverage gap moves MER, and in which direction, is resolved by
 *    `resolveMerImpact` from the condition code assigned — never inferred by
 *    the model, and never restated by it in the other direction. Anything that
 *    has to classify identically every time is deterministic code.
 * 2. **Nothing free-form from upstream reaches the prompt.** The facts block is
 *    assembled from a closed set of code-assigned fields, so there is no path
 *    for `ingest_runs.error_message`, an upstream payload, or a stack trace to
 *    be narrated (see `docs/claude-tag.md`).
 *
 * The MER asymmetry the prompt encodes is a real property of the Meta URL-spend
 * transform, not a convention. In
 * `app/lib/ingest/meta-url-matched-spend-transform.server.ts`, an ad whose
 * destination URL matches no product mapping (or matches several) is skipped
 * before `addToAggregate`, so its spend never reaches `daily_ad_performance`.
 * An ad that matched a product but no ad-group bucket is skipped *after*
 * `addToAggregate`, so its spend is already counted. Since MER is Amazon
 * revenue over mapped Meta/USA spend, the first case shrinks the denominator
 * and inflates the ratio, while the second leaves the ratio alone and costs us
 * the Attribution ad-group join instead.
 */

/**
 * Which coverage condition code detected. These mirror the branches of the
 * URL-spend transform and the codes in
 * `app/lib/meta-url-coverage/coverage-alerts.ts`.
 */
export type MetaSpendCoverageCondition =
  | "product_unmapped"
  | "product_mapping_ambiguous"
  | "ad_group_unmapped"
  | "ad_group_mapping_ambiguous";

/**
 * What the condition does to reported MER.
 *
 * `overstated` — the spend was dropped before it reached
 * `daily_ad_performance`, so it is missing from the MER denominator and the
 * reported ratio reads better than reality.
 *
 * `unaffected` — the spend is in the denominator already; the gap is the
 * Attribution ad-group join, so per-ad-group ROAS is what degrades.
 */
export type MerImpact = "overstated" | "unaffected";

export function resolveMerImpact(
  condition: MetaSpendCoverageCondition,
): MerImpact {
  switch (condition) {
    case "product_unmapped":
    case "product_mapping_ambiguous":
      return "overstated";
    case "ad_group_unmapped":
    case "ad_group_mapping_ambiguous":
      return "unaffected";
  }
}

/**
 * The facts a narration is allowed to see. Every field is code-assigned, and
 * there is deliberately no free-text field.
 */
export interface NarrationFacts {
  /** Code-assigned headline, e.g. "Meta URL spend ingest failed". */
  headline: string;
  /** Which ingest source, matching `ingest_runs.source`. */
  source: string;
  /** Affected dates as `YYYY-MM-DD`, when the incident covers a window. */
  window?: { start: string; end: string };
  /** Present only for Meta coverage incidents. */
  coverageCondition?: MetaSpendCoverageCondition;
  /** How many rows, ads, or facts are affected. */
  affectedCount?: number;
  /** Dollars at stake, when code computed a figure. */
  amountAtStake?: number;
  /** Named surfaces affected, for blast radius. */
  affectedSurfaces?: readonly string[];
  /** Code-assigned failure category slug. Never upstream error text. */
  failureCategory?: string;
}

export const NARRATION_MAX_LENGTH = 600;

const MER_SCOPE_LABEL = "mapped Meta/USA ad spend";

/**
 * Phrases that contradict an `overstated` MER impact. Spend dropped before it
 * reached the aggregate is missing from the denominator, so it makes MER read
 * better than reality: narrating it as leaving MER unaffected is wrong, and
 * the understated direction is simply backwards. Only the product-stage
 * conditions land here — see `resolveMerImpact` above and
 * `FORBIDDEN_WHEN_UNAFFECTED` below for the ad-group stage, where MER really
 * is untouched.
 */
const FORBIDDEN_WHEN_OVERSTATED: readonly string[] = [
  "mer is unaffected",
  "mer unaffected",
  "mer is not affected",
  "does not affect mer",
  "doesn't affect mer",
  "no effect on mer",
  "no impact on mer",
  "mer is unchanged",
  "mer remains unchanged",
  "leaves mer unchanged",
  "understates mer",
  "mer is understated",
  "mer is too low",
];

/** Phrases that contradict an `unaffected` MER impact. */
const FORBIDDEN_WHEN_UNAFFECTED: readonly string[] = [
  "overstates mer",
  "mer is overstated",
  "inflates mer",
  "mer is inflated",
  "mer is too high",
];

/**
 * Shapes that mean upstream text leaked into the narration despite the facts
 * block having nowhere to carry it. Cheap to check, and the failure it catches
 * is an automatic review rejection.
 */
const FORBIDDEN_ALWAYS: readonly RegExp[] = [
  /\bstack trace\b/i,
  /\btraceback\b/i,
  /\bunhandled\b/i,
  /\bat [\w$.]+ \([^)]*:\d+:\d+\)/,
  // Not `\b(?:Error|Exception):` — there is no word boundary inside
  // "TypeError", so the anchored form silently misses every built-in subclass,
  // which is most of what actually leaks.
  /[A-Za-z]*(?:Error|Exception):\s/,
];

/** Headlines are labels, not paragraphs. */
const HEADLINE_MAX_LENGTH = 160;

/** What a headline is replaced with when it fails the always-forbidden checks. */
const GENERIC_HEADLINE = "Operational alert";

/**
 * Makes a code-assigned label safe to put in a prompt and in a posted sentence.
 *
 * `headline` and `source` are the only free-text fields the facts carry, and
 * unlike `failureCategory` they are prose, so they cannot be slug-constrained.
 * That leaves two ways for them to cause harm: multi-line text, which would let
 * a caller forge extra lines in the `key: value` facts block; and a caller
 * setting `headline: String(error)`, which would put upstream error text into
 * the fallback sentence — the path every alert takes while no API key is
 * configured.
 *
 * Collapsing whitespace closes the first. Falling back to a generic label when
 * the text still trips the always-forbidden patterns closes the second, and it
 * degrades rather than throws: losing a headline is much better than losing the
 * alert it belongs to.
 */
export function sanitizeNarrationLabel(value: string): string {
  const collapsed = value.replace(/\s+/gu, " ").trim();
  const bounded =
    collapsed.length > HEADLINE_MAX_LENGTH
      ? `${collapsed.slice(0, HEADLINE_MAX_LENGTH - 1)}…`
      : collapsed;
  if (bounded === "") return GENERIC_HEADLINE;
  return FORBIDDEN_ALWAYS.some((pattern) => pattern.test(bounded))
    ? GENERIC_HEADLINE
    : bounded;
}

/**
 * Builds the system prompt. Stable across calls — it carries no timestamps, ids,
 * or per-incident values, so it stays a cacheable prefix and the per-incident
 * facts ride in the user turn instead.
 */
export function buildNarrationSystemPrompt(): string {
  return [
    "You write one short operational alert sentence for a Slack channel used by a growth analytics team.",
    "",
    "You are given facts that code has already established. Your only job is to phrase them.",
    "Do not compute, infer, re-derive, or second-guess any figure, and do not add a fact you were not given.",
    "",
    "Hard rules:",
    "",
    `1. Reported efficiency is MER, and its denominator is ${MER_SCOPE_LABEL} only. Never call it unqualified cross-channel MER.`,
    "2. When the facts say the MER impact is 'overstated', say plainly that the affected spend is missing from the MER denominator and that reported MER therefore reads better than reality. Never describe it as unaffected, unchanged, or understated.",
    "3. When the facts say the MER impact is 'unaffected', the spend is already counted in the MER denominator. Say that MER itself is not moved, and that what breaks is the Amazon Attribution ad-group join, so per-ad-group ROAS is unreliable. Never say MER is overstated or inflated.",
    "4. Never invent, guess at, quote, or speculate about an underlying error message, exception, payload, or stack trace. You have not been shown one and must not imply you have.",
    "5. Name the affected dates and surfaces only as given.",
    "",
    `Answer with the sentence itself and nothing else: no preamble, no bullet points, no markdown headings, no sign-off. Stay under ${String(NARRATION_MAX_LENGTH)} characters.`,
  ].join("\n");
}

/**
 * Serializes the facts into the user turn as explicit `key: value` lines rather
 * than prose, so there is no sentence for the model to pattern-match and
 * embellish.
 */
export function buildNarrationFactsBlock(facts: NarrationFacts): string {
  const lines: string[] = [
    `headline: ${sanitizeNarrationLabel(facts.headline)}`,
    `ingest source: ${sanitizeNarrationLabel(facts.source)}`,
  ];

  if (facts.window !== undefined) {
    lines.push(`affected dates: ${facts.window.start} to ${facts.window.end}`);
  } else {
    lines.push("affected dates: none (this incident covers no date range)");
  }

  if (facts.coverageCondition !== undefined) {
    const impact = resolveMerImpact(facts.coverageCondition);
    lines.push(`coverage condition: ${facts.coverageCondition}`);
    lines.push(`MER impact: ${impact}`);
    lines.push(`MER denominator scope: ${MER_SCOPE_LABEL}`);
  }

  if (facts.affectedCount !== undefined) {
    lines.push(`affected count: ${String(facts.affectedCount)}`);
  }
  if (facts.amountAtStake !== undefined) {
    lines.push(`spend at stake (USD): ${facts.amountAtStake.toFixed(2)}`);
  }
  if (
    facts.affectedSurfaces !== undefined &&
    facts.affectedSurfaces.length > 0
  ) {
    lines.push(
      `affected surfaces: ${sanitizeLabelList(facts.affectedSurfaces)}`,
    );
  }
  if (facts.failureCategory !== undefined) {
    lines.push(
      `failure category: ${sanitizeNarrationLabel(facts.failureCategory)}`,
    );
  }

  return lines.join("\n");
}

function sanitizeLabelList(values: readonly string[]): string {
  return values.map((value) => sanitizeNarrationLabel(value)).join(", ");
}

/**
 * The sentence to post when the model cannot be used or came back with
 * something the contract rejects.
 *
 * Narration is presentation; the facts are the alert. A model outage, a refusal,
 * or a contract violation must never be the reason an operator is not told about
 * MER-critical spend, so this exists to make the alert path independent of the
 * model. It is assembled entirely from the same code-assigned facts, and its
 * own output satisfies `findNarrationViolations` for every coverage condition.
 */
export function buildFallbackNarration(facts: NarrationFacts): string {
  // Two things can make this sentence violate the contract, and each gets the
  // remedy that actually addresses it. Applying one remedy to both — dropping
  // the headline because the sentence ran long — costs the operator the most
  // specific line in the alert and fixes nothing.

  // A headline is the one part supplied as prose that the caller could point in
  // the opposite direction to the code-resolved MER impact. `affectedSurfaces`
  // is prose too, but it holds page names, not claims about MER.
  // `sanitizeNarrationLabel` cannot catch this on its own because it does not
  // know the condition.
  const headline = contradictsMerImpact(facts)
    ? GENERIC_HEADLINE
    : sanitizeNarrationLabel(facts.headline);

  const full = assembleFallbackNarration(facts, headline, true);
  if (full.length <= NARRATION_MAX_LENGTH) return full;

  // Length is the other one, and the fix is to say less rather than to say it
  // anonymously. The tail — affected surfaces and the failure category — is the
  // padding that grows with the incident; everything before it, including the
  // MER clause, is what the operator actually needs.
  const trimmed = assembleFallbackNarration(facts, headline, false);
  return trimmed.length <= NARRATION_MAX_LENGTH
    ? trimmed
    : `${trimmed.slice(0, NARRATION_MAX_LENGTH - 1)}…`;
}

/**
 * Whether the caller's headline states the opposite of the MER direction code
 * resolved for this incident.
 */
function contradictsMerImpact(facts: NarrationFacts): boolean {
  if (facts.coverageCondition === undefined) return false;
  const forbidden =
    resolveMerImpact(facts.coverageCondition) === "overstated"
      ? FORBIDDEN_WHEN_OVERSTATED
      : FORBIDDEN_WHEN_UNAFFECTED;
  const headline = sanitizeNarrationLabel(facts.headline).toLowerCase();
  return forbidden.some((phrase) => headline.includes(phrase));
}

function assembleFallbackNarration(
  facts: NarrationFacts,
  headline: string,
  includeTail: boolean,
): string {
  const parts: string[] = [
    /[.!?]$/u.test(headline) ? headline : `${headline}.`,
  ];

  parts.push(`Source: ${sanitizeNarrationLabel(facts.source)}.`);

  if (facts.window !== undefined) {
    parts.push(`Affected dates: ${facts.window.start} to ${facts.window.end}.`);
  }
  if (facts.affectedCount !== undefined) {
    parts.push(`Affected records: ${String(facts.affectedCount)}.`);
  }
  if (facts.amountAtStake !== undefined) {
    parts.push(`Spend at stake: $${facts.amountAtStake.toFixed(2)}.`);
  }

  if (facts.coverageCondition !== undefined) {
    parts.push(
      resolveMerImpact(facts.coverageCondition) === "overstated"
        ? `This spend is missing from the MER denominator (${MER_SCOPE_LABEL}), so reported MER currently reads better than reality.`
        : `This spend is already counted in the MER denominator (${MER_SCOPE_LABEL}), so reported MER does not move; the Amazon Attribution ad-group join is what breaks, making per-ad-group ROAS unreliable.`,
    );
  }

  if (includeTail) {
    if (
      facts.affectedSurfaces !== undefined &&
      facts.affectedSurfaces.length > 0
    ) {
      parts.push(
        `Affected surfaces: ${sanitizeLabelList(facts.affectedSurfaces)}.`,
      );
    }
    if (facts.failureCategory !== undefined) {
      parts.push(`Category: ${sanitizeNarrationLabel(facts.failureCategory)}.`);
    }
  }

  return parts.join(" ");
}

/**
 * Checks a candidate narration against the contract. An empty array means the
 * sentence is safe to post; otherwise the caller must fall back to the
 * code-assembled facts rather than posting prose that misstates MER.
 */
export function findNarrationViolations(
  narration: string,
  facts: NarrationFacts,
): readonly string[] {
  const violations: string[] = [];
  const trimmed = narration.trim();

  if (trimmed === "") {
    violations.push("The narration is empty.");
    return violations;
  }

  if (trimmed.length > NARRATION_MAX_LENGTH) {
    violations.push(
      `The narration is ${String(trimmed.length)} characters, over the ${String(
        NARRATION_MAX_LENGTH,
      )}-character limit.`,
    );
  }

  const lowered = trimmed.toLowerCase();

  for (const pattern of FORBIDDEN_ALWAYS) {
    if (pattern.test(trimmed)) {
      violations.push(
        "The narration looks like it contains upstream error text or a stack trace, which must never reach a Slack consumer.",
      );
      break;
    }
  }

  if (facts.coverageCondition !== undefined) {
    const impact = resolveMerImpact(facts.coverageCondition);
    const forbidden =
      impact === "overstated"
        ? FORBIDDEN_WHEN_OVERSTATED
        : FORBIDDEN_WHEN_UNAFFECTED;
    for (const phrase of forbidden) {
      if (lowered.includes(phrase)) {
        violations.push(
          `The narration says "${phrase}", which contradicts the code-assigned MER impact "${impact}".`,
        );
        break;
      }
    }
  }

  return violations;
}
