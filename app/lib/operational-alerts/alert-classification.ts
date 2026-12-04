/**
 * What code says about a failure before any model sees it.
 *
 * Pure by design — no database, no network, no SDK — so every claim an alert
 * makes is a value in this file rather than something a model inferred at
 * posting time: code owns the facts, the severity, and the blast radius, and
 * the model only narrates them. Two things live here:
 *
 * 1. **The blast-radius map.** One entry per scheduled source, naming the
 *    surfaces its failure degrades and whether those surfaces are the
 *    MER/spend/revenue numbers. The MER-critical split is deliberately the same
 *    split the data-health watchdog applies in
 *    `agent-definitions/data-health-watchdog.ts`, because both speak to the
 *    same channel about the same ingest: the watchdog posts a daily verdict,
 *    an alert fires on the event, and a reader must not have to reconcile two
 *    different opinions about whether today's revenue numbers are safe.
 * 2. **The failure category.** A closed whitelist of the repository's own error
 *    class names mapped to short slugs. It reads `error.name`, never
 *    `error.message`, so no raw upstream text, payload, or stack trace has a
 *    path into a Slack message — an unrecognized name resolves to
 *    `unclassified_failure` rather than passing anything through.
 *
 * Headlines are code-assigned too, including the "does not affect MER" clause
 * every non-MER source carries. An operator woken by an alert should learn the
 * blast radius from the first line, not from the model's mood.
 */

/** The scheduled ingest sources that raise an alert when their cron fails. */
export type AlertingIngestSource =
  | "amazon_spapi"
  | "amazon_attribution"
  | "amazon_attribution_products"
  | "meta_ads"
  | "intelligems"
  | "northbeam";

/**
 * `operational_incidents.source` for Meta system-user token incidents.
 *
 * Deliberately not `meta_ads`: the token check is its own scheduled poll with
 * its own success signal, and giving it its own source keeps a Meta ingest
 * recovery from silently closing a token incident it never proved anything
 * about. It is not an `ingest_runs.source` and never will be — nothing writes
 * facts under it.
 */
export const META_TOKEN_INCIDENT_SOURCE = "meta_token";

export interface AlertProfile {
  /** How the source is named in an alert sentence. */
  label: string;
  /**
   * Whether a failure puts the MER, spend, and revenue numbers at risk. Mirrors
   * the watchdog's MER-critical / non-MER split.
   */
  merCritical: boolean;
  /** `operational_incidents.classification`. Code-assigned slug. */
  classification: string;
  /** The alert's first line, before narration rephrases it. */
  headline: string;
  /** Named surfaces the failure degrades, for blast radius. */
  affectedSurfaces: readonly string[];
}

/**
 * Blast radius per scheduled source.
 *
 * The surfaces are page and metric names the growth team already uses, not
 * table or module names: they are read by whoever is on the other end of the
 * Slack channel. Where a failure touches MER, the surface names the side of the
 * ratio that goes missing rather than asserting which way the number moves —
 * a date with no rows at all reads as missing on the dashboard, and asserting a
 * direction nobody computed is the mis-narration to avoid. Where a MER
 * direction is genuinely known it is resolved in code, by `resolveMerImpact`
 * in `app/lib/alert-delivery/narration-contract.ts`, and it depends on which
 * mapping stage dropped the spend rather than on the mere fact that some went
 * missing. An ingest failure is not that case: nothing was mapped, so nothing
 * here may claim a direction.
 */
export const INGEST_ALERT_PROFILES: Readonly<
  Record<AlertingIngestSource, AlertProfile>
> = {
  amazon_spapi: {
    label: "Amazon revenue ingest",
    merCritical: true,
    classification: "amazon_spapi_ingest_failed",
    headline: "Amazon revenue ingest failed",
    affectedSurfaces: [
      "Amazon Revenue Dashboard",
      "MER numerator (total Amazon revenue)",
      "Unit Demand Dashboard",
    ],
  },
  amazon_attribution: {
    label: "Amazon Attribution ingest",
    merCritical: true,
    classification: "amazon_attribution_ingest_failed",
    headline: "Amazon Attribution ingest failed",
    affectedSurfaces: [
      "Attribution dashboard",
      "Per-ad-group ROAS",
      "Brand Referral Bonus revenue",
    ],
  },
  meta_ads: {
    label: "Meta URL-matched spend ingest",
    merCritical: true,
    classification: "meta_url_spend_ingest_failed",
    headline: "Meta URL-matched spend ingest failed",
    affectedSurfaces: [
      "Attribution dashboard spend",
      "MER denominator (mapped Meta/USA spend)",
      "Coverage review",
    ],
  },
  amazon_attribution_products: {
    label: "Amazon Attribution PRODUCTS ingest",
    merCritical: false,
    classification: "amazon_attribution_products_ingest_failed",
    headline:
      "Amazon Attribution PRODUCTS ingest failed; MER, spend, and revenue numbers are unaffected",
    affectedSurfaces: ["Attribution Products report"],
  },
  intelligems: {
    // "did not complete" rather than "sync failed": the same scheduled job also
    // runs the automatic split-test reconciliation afterwards, and either step
    // failing lands here. Naming only the sync would state something false on
    // the run where the sync succeeded.
    label: "scheduled Intelligems job",
    merCritical: false,
    classification: "intelligems_sync_failed",
    headline:
      "The scheduled Intelligems job did not complete; MER, spend, and revenue numbers are unaffected",
    affectedSurfaces: [
      "Intelligems URL Tests",
      "Automatic split-test reconciliation",
    ],
  },
  northbeam: {
    // The narrowest blast radius of any source here, and deliberately stated
    // that way: no page, KPI, or agent tool reads the Northbeam table yet, so a
    // failed night costs a day of ad-level attribution history and nothing a
    // reader is looking at. Widen this the moment something consumes it.
    label: "Northbeam ingest",
    merCritical: false,
    classification: "northbeam_ingest_failed",
    headline:
      "The Northbeam ingest failed; MER, spend, and revenue numbers are unaffected",
    affectedSurfaces: ["Northbeam ad-level attribution data"],
  },
};

/**
 * The Meta system-user token check.
 *
 * MER-critical for a reason worth stating plainly: the token is non-expiring
 * and manually managed, so nothing announces its death. The 14:00 UTC
 * Meta spend ingest is what discovers it, one whole day of spend late. This
 * poll exists to find it first.
 */
export const META_TOKEN_ALERT_PROFILE: AlertProfile = {
  label: "Meta system-user token check",
  merCritical: true,
  classification: "meta_token_check_failed",
  headline: "Meta system-user token check failed",
  affectedSurfaces: [
    "Meta URL-matched spend ingest",
    "MER denominator (mapped Meta/USA spend)",
  ],
};

/**
 * The same check, when Meta itself said the token is no longer valid. Separated
 * from the generic failure because the two need different human responses: one
 * is "rotate the token by hand", the other is "find out why the check could not
 * run".
 */
export const META_TOKEN_ROTATION_ALERT_PROFILE: AlertProfile = {
  ...META_TOKEN_ALERT_PROFILE,
  classification: "meta_token_manual_rotation_required",
  headline:
    "Meta system-user token is no longer valid and needs a manual rotation",
};

/** Posted into an open token incident's thread when the poll fails again. */
export const META_TOKEN_REPEAT_OBSERVATION =
  "The Meta system-user token check failed again. This incident is still open.";

/** Posted into a token incident's thread once the poll passes. */
export const META_TOKEN_RECOVERY_OBSERVATION =
  "Recovered: the Meta system-user token check passed again, so the scheduled Meta spend ingest can authenticate.";

/** What a failure resolves to when its shape is not one this map knows. */
export const UNCLASSIFIED_FAILURE_CATEGORY = "unclassified_failure";

/**
 * Error class names this repository throws, mapped to code-assigned slugs.
 *
 * A whitelist rather than a transform: `error.name` is settable to anything, so
 * deriving a slug from it would reopen the leak the closed evidence shape
 * exists to close. An unknown name is dropped, never passed through.
 */
const FAILURE_CATEGORY_BY_ERROR_NAME: Readonly<Record<string, string>> = {
  AmazonLwaTokenError: "upstream_auth_rejected",
  AttributionLwaTokenError: "upstream_auth_rejected",
  LwaTokenError: "upstream_auth_rejected",
  MetaTokenManualRotationRequiredError: "upstream_auth_rejected",
  AmazonHttpError: "upstream_api_error",
  AttributionApiError: "upstream_api_error",
  DataKioskError: "upstream_api_error",
  IntelligemsApiError: "upstream_api_error",
  MetaApiError: "upstream_api_error",
  NorthbeamApiError: "upstream_api_error",
  NorthbeamExportFailedError: "upstream_api_error",
  SpApiError: "upstream_api_error",
  CampaignNameParseError: "campaign_name_unparsed",
  // Not an upstream failure: the job ran out of its own scheduled budget. Only
  // reachable from a cron invocation, which is the only caller that imposes a
  // deadline, and it wants a different human response — look at how long the
  // export took, not at whether the vendor is down.
  NorthbeamDeadlineError: "run_deadline_exceeded",
};

/**
 * Resolves a failure category from the error's shape alone.
 *
 * Every ingest wraps its cause in a `*IngestError` carrying the run id, so the
 * interesting class is one level down; the wrapper's own name says only which
 * ingest failed, which the source already says. Walks a bounded number of
 * `cause` links so a deeply nested chain cannot spin.
 */
export function resolveFailureCategory(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!(current instanceof Error)) break;
    const category = FAILURE_CATEGORY_BY_ERROR_NAME[current.name];
    if (category !== undefined) return category;
    current = current.cause;
  }
  return UNCLASSIFIED_FAILURE_CATEGORY;
}

/**
 * Reads the `ingestRunId` every ingest error carries.
 *
 * Structural rather than an `instanceof` chain over five error classes: they
 * are identical in shape, they live in five modules the alerting layer has no
 * other reason to import, and a sixth ingest should not have to remember to
 * update this file.
 */
export function extractIngestRunId(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  if (!("ingestRunId" in error)) return null;
  const value: unknown = error.ingestRunId;
  return typeof value === "string" && value !== "" ? value : null;
}
