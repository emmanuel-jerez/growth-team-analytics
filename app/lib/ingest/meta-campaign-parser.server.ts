/**
 * Pure parser for Meta's "FB Report Campaign Name" form.
 *
 * Grammar (from `docs/campaign-naming-grammar.md` §"Meta UI form"):
 *
 *   [Product] - [Stage] - [Language] - [Channel] - [Country][ Influencer campaign]?
 *
 *   Product — case-insensitive display name (e.g. `"Neck Cream"`,
 *             `"Sculpting Duo"`).
 *   Stage   — funnel-stage token (TOF/BOF/PROSPECT/...); free enum.
 *   Language — `English` / `Spanish` / ...; free enum.
 *   Channel — must case-insensitively equal `"Meta"` — anything else means
 *             the name belongs to a different parser.
 *   Country — `USA` / `CA` / `Canada`.
 *   Optional ` Influencer campaign` suffix on the country segment flags
 *   influencer rows.
 *
 * Drop vs. throw mirrors the Attribution parser:
 *
 *   - Names that don't match the shape (wrong segment count, wrong channel
 *     token, blank fields) return `null` and are silently dropped at
 *     ingest — Meta accounts mix in organic / off-spec entries that we do
 *     not want to attribute.
 *   - Names that match the shape but carry an unknown product or country
 *     token throw `CampaignNameParseError`. The loud failure surfaces the
 *     "marketing launched a new SKU and forgot to tell engineering" case
 *     instead of letting spend silently misroute. New SKUs land in
 *     `app/lib/db/seed.ts` and `PRODUCT_SLUG_BY_DISPLAY` together.
 */

import { CampaignNameParseError } from "./attribution-campaign-parser.server";
import type {
  MetaChannelSlug,
  MetaCountryCode,
  ParsedMetaReportName,
} from "./meta-campaign-parser.types";

const SEGMENT_SEPARATOR: string = " - ";
const INFLUENCER_SUFFIX: string = " Influencer campaign";
const META_CHANNEL_TOKEN: string = "meta";

/**
 * Mirrors `PRODUCT_ROWS` in `app/lib/db/seed.ts`, keyed by lower-case
 * display name. When marketing adds a new SKU, add it both there and here
 * — the parser throws on any well-shaped name with a display absent from
 * this map.
 */
const PRODUCT_SLUG_BY_DISPLAY: Readonly<Record<string, string>> = {
  "neck cream": "neck_cream",
  "belly cream": "belly_cream",
  "arm cream": "arm_cream",
  "eye gel": "eye_gel",
  "neck 2 pack": "neck_2_pack",
  "sculpting duo": "sculpting_duo",
  "butt cream": "butt_cream",
  "anti-wrinkle cream": "antiwrinkle_cream",
  "confidence kit": "confidence_kit",
  "repeat customers": "repeat_customers",
};

/**
 * Country tokens accepted in the Meta UI form. Per the grammar doc, both
 * `CA` (FB report abbreviation) and `Canada` (full word) normalize to
 * `CAN` to match `countries.code`.
 */
const COUNTRY_CODE_BY_TOKEN: Readonly<Record<string, MetaCountryCode>> = {
  usa: "USA",
  ca: "CAN",
  canada: "CAN",
};

export { CampaignNameParseError };

export function parseMetaReportName(raw: string): ParsedMetaReportName | null {
  if (typeof raw !== "string") return null;
  const trimmed: string = raw.trim();
  if (trimmed.length === 0) return null;

  // Strip the optional ` Influencer campaign` tail before splitting, so
  // it doesn't get glued into the country segment.
  let body: string = trimmed;
  let isInfluencer: boolean = false;
  if (body.toLowerCase().endsWith(INFLUENCER_SUFFIX.toLowerCase())) {
    body = body.slice(0, body.length - INFLUENCER_SUFFIX.length).trimEnd();
    isInfluencer = true;
  }

  const segments: string[] = body.split(SEGMENT_SEPARATOR);
  if (segments.length !== 5) return null;

  const productSegment: string | undefined = segments[0];
  const stageSegment: string | undefined = segments[1];
  const languageSegment: string | undefined = segments[2];
  const channelSegment: string | undefined = segments[3];
  const countrySegment: string | undefined = segments[4];
  if (
    productSegment === undefined ||
    stageSegment === undefined ||
    languageSegment === undefined ||
    channelSegment === undefined ||
    countrySegment === undefined
  ) {
    return null;
  }

  const productDisplay: string = productSegment.trim();
  const stage: string = stageSegment.trim();
  const language: string = languageSegment.trim();
  const channel: string = channelSegment.trim();
  const country: string = countrySegment.trim();
  if (
    productDisplay.length === 0 ||
    stage.length === 0 ||
    language.length === 0 ||
    channel.length === 0 ||
    country.length === 0
  ) {
    return null;
  }

  // Channel must be Meta. Anything else is a different parser's problem
  // (TikTok, Google, ...) and is silently dropped here.
  if (channel.toLowerCase() !== META_CHANNEL_TOKEN) return null;

  // Shape is fully validated. From here, unknown product / country
  // tokens are loud failures.
  const productSlug: string | undefined =
    PRODUCT_SLUG_BY_DISPLAY[productDisplay.toLowerCase()];
  if (productSlug === undefined) {
    throw new CampaignNameParseError(
      raw,
      `unknown product display "${productDisplay}" — add it to PRODUCT_SLUG_BY_DISPLAY and seed.ts`,
    );
  }

  const countryCode: MetaCountryCode | undefined =
    COUNTRY_CODE_BY_TOKEN[country.toLowerCase()];
  if (countryCode === undefined) {
    throw new CampaignNameParseError(
      raw,
      `unknown country token "${country}" — add it to COUNTRY_CODE_BY_TOKEN and seed.ts`,
    );
  }

  const channelSlug: MetaChannelSlug = "meta";

  return {
    productDisplay,
    productSlug,
    funnelStage: stage.toUpperCase(),
    language: language.toUpperCase(),
    channelSlug,
    countryCode,
    isInfluencer,
  };
}
