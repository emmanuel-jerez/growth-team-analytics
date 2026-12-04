# Amazon ADVT Reference

> Reference for the Google Sheet tab that maps Amazon-directed advertorial and
> offer-page campaigns to campaign names, tracking IDs, and destination links.

Source sheet (private operational source material):
[`Advertorial Index - CRO`](https://docs.google.com/spreadsheets/d/1ORXLZJPql-my3rtWdS4g1JQGF4KTwyS7omrohpxjzFk/edit?usp=sharing),
tab: `Amazon ADVT`.

For Meta ad-group spend, the source-controlled app mapping lives in
[`app/lib/db/meta-ad-group-url-mapping-seeds.ts`](../app/lib/db/meta-ad-group-url-mapping-seeds.ts).
Use that file as the canonical reference for mappings already verified and
seeded into the app; use the sheet only as private source material for future
audits or mapping updates.

Pair this with [`docs/campaign-naming-grammar.md`](./campaign-naming-grammar.md)
when writing or reviewing campaign-name parsing, Amazon Attribution ingest, or
legacy-sheet import logic.

---

## What This Tab Is

`Amazon ADVT` is a legacy campaign-link registry maintained by marketing/CRO.
It is not an analytics fact table. It answers questions like:

- Which advertorial or offer page belongs to this Amazon-directed ad variant?
- Which internal tracking ID identifies this funnel row?
- Which URL Genius, Amazon Attribution, lifecycle, or destination link should
  the ad use?
- Which canonical campaign-name string should downstream reporting associate
  with the row?

The tab is useful as a crosswalk between creative/funnel naming and the
attribution concepts modeled in this app:

- product, e.g. Neck Cream, Belly Cream, Arm Cream, Eye Gel;
- channel, e.g. Meta, TikTok, TikTok Instant Experience, Applovin/Axon,
  Snapchat;
- market, e.g. USA and Canada;
- funnel stage, e.g. TOF and BOF;
- language, e.g. English and Spanish;
- launch/campaign tokens, e.g. `NECKCREAM_META_USA_20260203`.

## Main Columns

| Column                                                                                  | Meaning                                                                                                       |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `Title of ad group on Amazon META - Neck Cream Amazon Funnel`                           | Human ad-group or row label. Often embeds funnel stage, language, creative angle, and ID.                     |
| `Unique URL ID [Product initials]+[T=tof, M=mof, B=bof]+[Language Initial]+[Unique ID]` | Internal row/link ID such as `NCTE1001`, `BCBE2001`, or `ACTE3002`.                                           |
| `Unique ID #`                                                                           | Numeric portion of the internal ID, when present.                                                             |
| `Advertorial Link`                                                                      | Landing page or offer-page URL, usually under `amazon.beautyco.example`, `deals.beautyco.example`, or a related property. |
| `(New)Ad Naming convention`                                                             | Newer human-readable ad naming convention for campaign operations.                                            |
| `Listicle / Offer page name`                                                            | Short business name for the advertorial or offer page.                                                        |
| `ORIGINAL Old Ad name`                                                                  | Historical name retained for continuity.                                                                      |
| `Mixpanel Board`                                                                        | Marker for whether a Mixpanel board exists or is expected.                                                    |
| `URL Genius`                                                                            | URL Genius link or direct Amazon deep link used for routing.                                                  |
| `Amazon Attribution Links`                                                              | Canonical Amazon Attribution campaign-name string when present.                                               |
| `Lifecyle Funnel Link`                                                                  | Lifecycle campaign-name or journey reference when present.                                                    |
| `URL Genius - Journey/Flow`                                                             | URL Genius journey/flow link.                                                                                 |
| `Destination Name`                                                                      | Final Amazon product page or destination URL/name when captured.                                              |

## Current Sections

The tab groups rows by product and channel/funnel family. Relevant sections
include:

- Neck Cream Amazon Funnel - US
- Applovin / Axon - Neck Cream
- Snapchat - Neck Cream
- Neck Cream Amazon Funnel CA
- Arm Cream Amazon - US
- Belly Cream Amazon - US
- META - EYE GEL
- BODY CONFIDENCE
- TIKTOK INSTANT EXPERIENCE - EYE GEL
- Neck Cream - TIKTOK
- Neck Cream - TikTok Instant Experiences
- Arm Cream - TikTok Instant Experiences
- Belly Cream - TikTok Instant Experiences
- PR ARTICLES - LINKS FOR VICTORIA

Representative campaign-name strings from the tab:

- `NECKCREAM_META_USA_20260203`
- `NECKCREAM_META_CANADA_20260203`
- `BELLYCREAM_META_USA_20260203`
- `ARMCREAM_META_USA_20260203`
- `NECKCREAM_TIKTOK_USA_20260226`
- `NECKCREAM_TIKTOK_INSTANT_EXPERIENCE_USA_20260220`
- `ARMCREAM_TIKTOK_INSTANT_EXPERIENCE_USA_20260304`
- `BELLYCREAM_TIKTOK_INSTANT_EXPERIENCE_USA_20260304`

## Data Quality Notes

Treat this tab as operational source material, not as a clean import source.
Known rough edges include:

- rows marked `INACTIVE`;
- values such as `NA`, blank cells, and prose notes like "same as above";
- URL Genius links mixed with direct Amazon URLs;
- missing `Unique URL ID` values on newer or non-standard rows;
- missing direct `Amazon Attribution Links` on many rows;
- TikTok Instant Experience rows that use direct deep links rather than the
  same URL pattern as Meta rows;
- section headers stored as ordinary sheet rows.

Any importer or parser should explicitly decide how to handle inactive rows,
blank IDs, URL Genius indirection, and lifecycle/destination fallbacks before
using this tab to hydrate application data.

## How This Relates to the App

This app reconciles ad spend, Amazon revenue, and Amazon Attribution signals.
The `Amazon ADVT` tab is relevant because it connects campaign operations to
the naming and attribution tokens that appear downstream in reporting.

Use this tab as a reference when:

- validating campaign-name grammar examples;
- mapping external campaign names to `product_slug`, `channel_slug`, and
  `country_code`;
- designing legacy-sheet importers or backfills;
- explaining why TikTok Instant Experience has Attribution-backed signal while
  ordinary TikTok in-feed flows may not;
- auditing whether marketing links align with the campaign names expected by
  ingest code.

Do not treat the tab as the canonical product/channel/country lookup. The app's
canonical lookup values live in [`app/lib/db/seed.ts`](../app/lib/db/seed.ts).

## Attribution Tag Crosswalk Authority

The `Amazon ADVT` tab is not authoritative for translating an Amazon
Attribution `maas` tag to an exact reporting identity. Use Amazon
**Measurement & reporting → Amazon Attribution → Attribution tags** as the
identity source and retain the full generated tag, exact campaign name, and
exact ad-group name from the same Amazon record.

For the July 2026 Eye Gel audit, the sheet's current URL Genius assignments
conflicted with all three Amazon tag records, and the relevant `Amazon
Attribution Links` cells were blank. Those conflicts are exception evidence;
they must not be resolved by inferring identity from titles, URL slugs, unique
IDs, or naming similarity.

Refresh procedure:

1. In the correct US advertiser account, open Amazon Attribution's tag
   registry, set the window to `Lifetime`, and download all tags.
2. Resolve each currently live Intelligems member through its URL Genius
   destination and extract only the exact `maas` query value.
3. Join on the entire `maas` value and require one exact Amazon campaign and
   ad-group identity.
4. Record source provenance, verification time, source update time when Amazon
   provides one, status when Amazon provides one, and effective dates.
5. Flag missing tags, duplicate identities, inactive records, and sheet
   disagreements. A later export that omits a previously verified tag does not
   erase its historical mapping.

When a later record supplies a transition time, the importer may use that time
to close a previously open or importer-inferred interval. It must never shorten
a finite effective end supplied by Amazon; an overlapping transition is a
source conflict that requires correction or a typed block.

Amazon did not expose record-level update timestamps or formal campaign/ad-group
status in the verified July records. Store those fields as unknown rather than
deriving status from name prefixes.
