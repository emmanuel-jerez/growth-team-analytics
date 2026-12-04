# Campaign Naming Grammar

> Parsing contract for campaign and ad-group name strings. The canonical
> lookups live in [`app/lib/db/seed.ts`](../app/lib/db/seed.ts); this doc is
> the spec the parser implements against.

This document is the authoritative spec for any code that parses campaign
or ad-group names (Meta Ads ingest, TikTok Ads ingest, Amazon Attribution
ingest, legacy-sheet importers).

---

## TL;DR

Two name strings, two grammars:

- **Amazon Attribution form (canonical, underscore-separated):**
  `[PRODUCT]_[PLATFORM]_[COUNTRY]_[YYYYMMDD]`
  e.g. `NECKCREAM_META_USA_20260203`
- **Meta UI form ("FB Report Campaign Name", dash-separated, human):**
  `[Product] - [Stage] - [Language] - [Channel] - [Country][ Influencer campaign]?`
  e.g. `Neck Cream - TOF - English - Meta - USA`

Both must round-trip to the same tuple:
`(product_slug, channel_slug, country_code, funnel_stage, language, launched_on?, is_influencer)`.

---

## Level 1 — Campaign name (Amazon Attribution form)

### Format

```
[PRODUCT]_[PLATFORM]_[COUNTRY]_[YYYYMMDD]
```

- All tokens are upper-case.
- `_` is the separator. **Tokens themselves may contain `_`** (see PLATFORM
  below) — do not split blindly on the first three underscores.
- The final `YYYYMMDD` token is recommended but historically optional. Treat
  it as optional during parsing.

### PRODUCT

| Campaign-name token | DB `products.slug`  |
| ------------------- | ------------------- |
| `NECKCREAM`         | `neck_cream`        |
| `BELLYCREAM`        | `belly_cream`       |
| `ARMCREAM`          | `arm_cream`         |
| `EYEGEL`            | `eye_gel`           |
| `NECK2PACK`         | `neck_2_pack`       |
| `SCULPTINGDUO`      | `sculpting_duo`     |
| `BUTTCREAM`         | `butt_cream`        |
| `ANTIWRINKLECREAM`  | `antiwrinkle_cream` |
| `REPEAT CUSTOMERS`  | `repeat_customers`  |

Normalization rule: `slug = lower(token).replace(/(\d+)/, "_$1_").replace(/^_|_$/g, "").replace(/__/g, "_")`
**but** prefer an explicit lookup table over a regex — new SKUs are added by
hand to [`seed.ts`](../app/lib/db/seed.ts) and the parser should mirror that
list, not guess.

If a token isn't in the lookup table, the parser must **fail loudly**. Silent
fallback would cause unattributable revenue to flow into the wrong product.

### PLATFORM (channel)

| Campaign-name token(s)      | DB `channels.slug` |
| --------------------------- | ------------------ |
| `META`                      | `meta`             |
| `TIKTOK`                    | `tiktok`           |
| `TIKTOK_INSTANT_EXPERIENCE` | `tiktok`           |

The naming-convention spec lists `META`, `GOOGLE`, `PINTEREST`, `TIKTOK`,
`EMAIL`, `ORGANIC`. Live campaigns also use the multi-token
`TIKTOK_INSTANT_EXPERIENCE`. Any new platform requires (a) a row in `channels`
and (b) an entry in this table.

**Multi-token platform parsing:** match against the full set of known platform
tokens longest-first, not by splitting on `_`. Pseudocode:

```ts
const PLATFORM_TOKENS = [
  "TIKTOK_INSTANT_EXPERIENCE",
  "META",
  "TIKTOK",
  "GOOGLE",
  "PINTEREST",
  "EMAIL",
  "ORGANIC",
] as const;
```

After PRODUCT is consumed, scan from the start of the remainder for the
longest matching platform token.

### COUNTRY

| Campaign-name token | DB `countries.code` |
| ------------------- | ------------------- |
| `USA`               | `USA`               |
| `CANADA`            | `CAN`               |
| `CA`                | `CAN`               |

> **Gotcha:** Live Meta campaigns use `CANADA` (e.g.
> `NECKCREAM_META_CANADA_20260203`); the "FB Report Campaign Name" abbreviates
> to `CA`; the DB stores `CAN`. The parser must normalize all three to `CAN`.

New countries: add a row to `countries` in [`seed.ts`](../app/lib/db/seed.ts)
and an entry to this table.

### YYYYMMDD

- Optional.
- If present: parse to a date; store as `launched_on`.
- If the parsed date is in the future relative to ingest time, the parser
  should warn but not fail (campaigns are sometimes named ahead of launch).

---

## Level 2 — Ad group name

### Format

```
[FUNNEL_STAGE]_[LANGUAGE]_[ANGLE]
```

- Underscore-separated.
- `[ANGLE]` may contain spaces (`TOF_ENGLISH_7 REASONS WHY`). Parse as
  "first two underscore-delimited tokens, rest is angle".

### FUNNEL_STAGE

`TOF` · `BOF` · `PROSPECT` · `RETARGET` · `LEADGEN` · `UGC`

Both axes (TOF/BOF for funnel position, PROSPECT/RETARGET/LEADGEN/UGC for
intent) are valid; treat as a free enum, not two separate fields.

### LANGUAGE

`ENGLISH` · `SPANISH` (currently). Add new languages as they appear; not
modeled in the DB schema yet — when needed, this becomes a column on the
ad-group fact table (Phase 2+).

### ANGLE

Free text. Examples: `7 REASONS WHY`, `MATURING SKIN`, `TECH NECK ADVT`,
`TESTIMONIAL`, `SEASONAL`, `ADVERTORIAL`. Treat as opaque label; don't try
to derive structure from it.

### Tracking suffixes

Amazon Attribution ad-group rows can append operational tracking IDs to the
angle as a final underscore segment, for example `BOF_ENGLISH_CSC_NCBE1002`
or `BOF_ENGLISH_CSC_1002`. Ingest stores the raw API name for audit, but the
logical ad-group identity strips those trailing suffixes and keys rows by
campaign context plus the normalized base label, for example
`NECKCREAM_META_USA_20260203|BOF_ENGLISH_CSC`.

---

## Meta UI form — "FB Report Campaign Name"

The Meta interface and reports use a different, dash-separated form:

```
[Product] - [Stage] - [Language] - [Channel] - [Country][ Influencer campaign]?
```

Examples:

- `Neck Cream - TOF - English - Meta - USA`
- `Neck Cream - BOF - Spanish - Meta - USA`
- `Neck Cream - TOF - English - Meta - USA Influencer campaign`
- `Belly Cream - TOF - English - Meta - USA`
- `Arm Cream - TOF - Spanish - Meta - USA`

### Parsing rules

1. Split on `-` (space-dash-space). The last segment may end with
   ` Influencer campaign` — strip and set `is_influencer = true`.
2. Map case-insensitively to slugs/codes:
   - `"Neck Cream"` → `neck_cream`, `"Belly Cream"` → `belly_cream`,
     `"Arm Cream"` → `arm_cream`, `"Eye Gel"` → `eye_gel`,
     `"Anti-Wrinkle Cream"` → `antiwrinkle_cream`,
     `"Confidence Kit"` → `confidence_kit`,
     `"Repeat Customers"` → `repeat_customers`, etc.
   - `"Meta"` → `meta`, `"Tiktok"` → `tiktok`.
   - `"USA"` → `USA`, `"CA"` → `CAN`, `"Canada"` → `CAN`.
3. The Meta UI form has **no launch date.** That field comes from the Amazon
   Attribution form when the two are joined.

### Joining the two forms

The natural join key is the tuple
`(product_slug, channel_slug, country_code, funnel_stage, language)` —
optionally `is_influencer`. This is what stitches Meta-side spend reports
(human form) to Amazon Attribution-side click/order data (underscore form).

---

## Edge cases and reconciliation rules

1. **Spec / live mismatch on token order.** The naming-convention doc notes
   one example shows `META_NECKCREAM_20240201` (platform-before-product).
   **The Level 1 format `[PRODUCT]_[PLATFORM]_[COUNTRY]_[YYYYMMDD]` is the
   authoritative order.** Reject names that don't conform.
2. **TikTok Instant Experience produces Attribution data; in-feed TikTok
   does not.** Campaigns named `…_TIKTOK_INSTANT_EXPERIENCE_…` route
   through a TikTok-hosted landing page with an Attribution-tagged Amazon
   link and produce click-level rows in the Attribution feed (channel
   slug `tiktok`). Standard in-feed TikTok campaigns (named `…_TIKTOK_…`)
   go app-to-Amazon directly with no tag and reconcile via MER only —
   they never appear in the Attribution API response. Joiners on the
   Attribution side should expect `tiktok` rows; MER-side logic should
   not assume zero TikTok Attribution revenue.
3. **Influencer traffic appears in two shapes; only one is unstructured.**
   Current Amazon ADVT influencer campaigns have their own Amazon
   Attribution links: the Attribution campaign name follows the structured
   grammar (`NECKCREAM_META_USA_20260203`) while the ad-group name carries a
   whole-word `INFLUENCER` token
   (`TOF_ENGLISH_5 REASONS WHY_INFLUENCER_NCTE1023`). These parse and
   ingest like any other structured campaign, and their URL-matched spend
   rolls into the regular `meta / USA / <product>` bucket under a dedicated
   influencer canonical ad-group key. The Meta UI form still marks
   influencer rows with the suffix `Influencer campaign`
   (`is_influencer = true`), and unstructured influencer campaign names
   (whitelisted creator pages, `TOF - NeckC - INFLUENCER - Amazon - USA -
CBO`-style CBO names) still drop at parse — but do not treat influencer
   traffic as excluded from Attribution reporting by design.
4. **Unknown product / platform / country tokens must fail the parse,**
   not fall through to a default. Misattributed revenue is worse than a
   loud parse error.
   Retired campaign names with a deliberately removed product, such as
   `BODYCONFBUNDLE_META_USA_20260203` and
   `BODYCONFBUNDLE__META_USA_20260415`, are the exception: ingest drops
   them via an explicit retired-campaign allowlist instead of re-adding
   the product.
5. **`product_slug` may legitimately be `NULL` in `channel_targets`** (a
   fallback target for the channel × country). This is the only place
   `NULL` carries meaning; everywhere else, `NULL` from the parser is a bug.
6. **Whitespace in angle tokens.** `TOF_ENGLISH_7 REASONS WHY` is valid.
   Don't trim or collapse spaces inside the angle segment.

---

## Reference parser shape (for ingest implementations)

```ts
// app/lib/ingest/parse-campaign-name.ts (Phase 2)
export interface ParsedCampaignName {
  productSlug: string;
  channelSlug: string;
  countryCode: string;
  launchedOn: Date | null;
}

export interface ParsedAdGroupName {
  funnelStage: string;
  language: string;
  angle: string | null;
}

export function parseCampaignName(name: string): ParsedCampaignName;
export function parseAdGroupName(name: string): ParsedAdGroupName;

// Meta UI variant — used by the Meta ingest only.
export interface ParsedMetaReportName {
  productSlug: string;
  funnelStage: string;
  language: string;
  channelSlug: "meta";
  countryCode: string;
  isInfluencer: boolean;
}
export function parseMetaReportName(name: string): ParsedMetaReportName;
```

All three should throw a typed `CampaignNameParseError` on unknown tokens
(no silent normalization). The throw is what surfaces "the marketing team
launched a new SKU and forgot to tell engineering" as a visible ingest
failure rather than a silent attribution drift.

---

## Maintenance

When the marketing team adds a new product, channel, country, platform, or
language:

1. Add a row to [`seed.ts`](../app/lib/db/seed.ts) and run `pnpm db:seed`.
2. Update the lookup tables in **this** file (PRODUCT / PLATFORM / COUNTRY)
   and the parser's normalization maps.
3. Re-run ingest tests against representative live name strings.

Step 2 is the one that's easy to forget; the parser's "fail loudly on
unknown tokens" rule is what catches the omission — an unknown token throws
in production rather than silently misattributing revenue.
