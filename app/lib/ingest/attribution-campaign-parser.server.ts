/**
 * Pure parser for Amazon Attribution `campaignId` strings.
 *
 * Grammar (from the spike findings, decisions Q2/Q4/Q5):
 *
 *   PRODUCT_PLATFORM_[VARIANT_]COUNTRY_DATE
 *
 *   PRODUCT  — uppercase token (e.g. `BELLYCREAM`, `SCULPTINGDUO`)
 *   PLATFORM — `META` or `TIKTOK`
 *   VARIANT  — optional, one or more underscore-joined tokens
 *              (e.g. `INSTANT_EXPERIENCE`); the empty-variant case
 *              `NECKCREAM__META_USA_20260415` is tolerated
 *   COUNTRY  — exactly `USA` (Q5: USA-only ingest)
 *   DATE     — `YYYYMMDD`, must be a real calendar date
 *
 * Drop vs. throw:
 *
 *   - Names that don't match the grammar shape (`EYEGEL_PR_USA_…`,
 *     unstructured email/SMS/influencer/Linkpop/BrandRamp/… IDs) return
 *     `null` and are silently dropped at ingest. This covers Q2 (PR
 *     exclusion) and Q4 (unstructured exclusion). It does not exclude
 *     influencer traffic as a category: current Amazon ADVT influencer
 *     campaigns use structured campaign names with `INFLUENCER`-token
 *     ad-group names, and parse like any other structured campaign.
 *   - Names that match the grammar but carry an unknown `PRODUCT`
 *     token throw `CampaignNameParseError`. This is the
 *     "marketing launched a new SKU and forgot to tell engineering"
 *     case — the loud failure is what surfaces it instead of letting
 *     attributed revenue silently misroute. New SKUs land in
 *     `app/lib/db/seed.ts` and `PRODUCT_SLUG_BY_TOKEN` together.
 */

import type {
  AttributionChannelSlug,
  AttributionCountry,
  AttributionPlatform,
  ParsedAttributionCampaign,
} from "./attribution-campaign-parser.types";
import { productSlugForAttributionProductToken } from "./attribution-campaign-product-tokens";

const COUNTRY: AttributionCountry = "USA";
const DATE_RE: RegExp = /^(\d{4})(\d{2})(\d{2})$/;

const CHANNEL_SLUG_BY_PLATFORM: Readonly<
  Record<AttributionPlatform, AttributionChannelSlug>
> = {
  META: "meta",
  TIKTOK: "tiktok",
};

export class CampaignNameParseError extends Error {
  public readonly campaignName: string;
  public readonly reason: string;

  constructor(campaignName: string, reason: string) {
    super(
      `Cannot parse Amazon Attribution campaign name "${campaignName}": ${reason}`,
    );
    this.name = "CampaignNameParseError";
    this.campaignName = campaignName;
    this.reason = reason;
  }
}

export function isRetiredAttributionCampaignName(raw: string): boolean {
  return (
    raw.startsWith("BODYCONFBUNDLE_") || raw.startsWith("BODYCONFBUNDLE__")
  );
}

function isAttributionPlatform(value: string): value is AttributionPlatform {
  return value === "META" || value === "TIKTOK";
}

function toIsoDate(raw: string): string | null {
  const match: RegExpMatchArray | null = raw.match(DATE_RE);
  if (match === null) return null;
  const yyyy: string | undefined = match[1];
  const mm: string | undefined = match[2];
  const dd: string | undefined = match[3];
  if (yyyy === undefined || mm === undefined || dd === undefined) return null;

  const iso: string = `${yyyy}-${mm}-${dd}`;
  const parsed: Date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  // Reject month/day overflow that the Date constructor silently
  // normalizes (e.g. `20260230` would otherwise become `2026-03-02`).
  const reformatted: string = parsed.toISOString().slice(0, 10);
  if (reformatted !== iso) return null;

  return iso;
}

export function parseAttributionCampaignName(
  raw: string,
): ParsedAttributionCampaign | null {
  if (typeof raw !== "string" || raw.length === 0) return null;

  const segments: string[] = raw.split("_");
  // Need at least PRODUCT, PLATFORM, COUNTRY, DATE.
  if (segments.length < 4) return null;

  const dateRaw: string | undefined = segments[segments.length - 1];
  const country: string | undefined = segments[segments.length - 2];
  if (dateRaw === undefined || country === undefined) return null;
  if (country !== COUNTRY) return null;

  const date: string | null = toIsoDate(dateRaw);
  if (date === null) return null;

  const productToken: string | undefined = segments[0];
  if (productToken === undefined || productToken.length === 0) return null;

  // Platform is the first non-empty segment after the product slot.
  // Skipping empties tolerates the `NECKCREAM__META_USA_…` case.
  let platformIndex: number = -1;
  for (let i: number = 1; i < segments.length - 2; i++) {
    const seg: string | undefined = segments[i];
    if (seg !== undefined && seg.length > 0) {
      platformIndex = i;
      break;
    }
  }
  if (platformIndex === -1) return null;

  const platformToken: string | undefined = segments[platformIndex];
  if (platformToken === undefined) return null;
  if (!isAttributionPlatform(platformToken)) return null;

  const variantSegments: string[] = [];
  for (let i: number = platformIndex + 1; i < segments.length - 2; i++) {
    const seg: string | undefined = segments[i];
    if (seg !== undefined && seg.length > 0) variantSegments.push(seg);
  }
  const variant: string | null =
    variantSegments.length > 0 ? variantSegments.join("_") : null;

  // Grammar shape is fully validated at this point. From here, an
  // unknown token is a "marketing shipped a new SKU" event and must
  // throw rather than silently drop.
  const productSlug: string | null =
    productSlugForAttributionProductToken(productToken);
  if (productSlug === null) {
    throw new CampaignNameParseError(
      raw,
      `unknown product token "${productToken}" — add it to PRODUCT_SLUG_BY_TOKEN and seed.ts`,
    );
  }

  const channelSlug: AttributionChannelSlug =
    CHANNEL_SLUG_BY_PLATFORM[platformToken];

  return {
    productToken,
    productSlug,
    platform: platformToken,
    variant,
    channelSlug,
    country: COUNTRY,
    date,
  };
}
