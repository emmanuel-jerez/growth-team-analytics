import * as readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { db, type AnyDriverDatabase } from "./client";
import {
  channels,
  channelTargets,
  countries,
  destinationUrlMappings,
  metaAdGroupUrlMappings,
  productExternalIds,
  products,
  salesChannels,
} from "./schema";
import type { NewChannel, NewChannelTarget, NewCountry } from "./db.types";
import { assertProdSafety } from "../ingest/prod-safety.server";
import { DESTINATION_URL_MAPPING_ROWS } from "./seed-data";
import { META_AD_GROUP_URL_MAPPING_ROWS } from "./meta-ad-group-url-mapping-seeds";
import { PRODUCT_EXTERNAL_ID_ROWS, PRODUCT_ROWS } from "./product-seeds";
import { SALES_CHANNEL_ROWS } from "./sales-channel-seeds";

/**
 * Seed lookup tables. Idempotent: re-running only inserts new rows because
 * each table uses its slug/code as the primary key with onConflictDoNothing.
 *
 * Slugs reflect what is currently tracked in the legacy sheet. Add new rows
 * here (and re-run `pnpm db:seed`) when new products / channels / markets
 * come online.
 */

const CHANNEL_ROWS: NewChannel[] = [
  { slug: "meta", displayName: "Meta" },
  { slug: "tiktok", displayName: "TikTok" },
];

const COUNTRY_ROWS: NewCountry[] = [
  { code: "USA", displayName: "United States" },
  { code: "CAN", displayName: "Canada" },
];

/**
 * Initial ROAS targets. `effective_from` is set to a far-past sentinel so any
 * historical lookup picks up these rows. The unique index uses NULLS NOT
 * DISTINCT, so duplicate seeding is safe via the natural-key conflict target.
 */
const CHANNEL_TARGET_ROWS: NewChannelTarget[] = [
  {
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    effectiveFrom: "2020-01-01",
    roasTarget: "0.7500",
  },
  {
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "belly_cream",
    effectiveFrom: "2020-01-01",
    roasTarget: "0.7500",
  },
  {
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "arm_cream",
    effectiveFrom: "2020-01-01",
    roasTarget: "0.7500",
  },
  {
    channelSlug: "meta",
    countryCode: "CAN",
    productSlug: "neck_cream",
    effectiveFrom: "2020-01-01",
    roasTarget: "0.7500",
  },
  {
    channelSlug: "tiktok",
    countryCode: "USA",
    productSlug: "neck_cream",
    effectiveFrom: "2020-01-01",
    roasTarget: "0.7500",
  },
  {
    channelSlug: "tiktok",
    countryCode: "CAN",
    productSlug: "neck_cream",
    effectiveFrom: "2020-01-01",
    roasTarget: "0.7500",
  },
  {
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "eye_gel",
    effectiveFrom: "2020-01-01",
    roasTarget: "0.7500",
  },
  {
    channelSlug: "tiktok",
    countryCode: "USA",
    productSlug: "eye_gel",
    effectiveFrom: "2020-01-01",
    roasTarget: "0.7500",
  },
];

/**
 * Insert any missing canonical seed rows without updating or deleting existing
 * data. Callers must complete the appropriate environment safety gate before
 * invoking this function against production.
 *
 * `database` defaults to the application's Neon client, which is what the CLI
 * above and the Vercel production deploy both use. It is a parameter so
 * `scripts/validate-seed.ts` can point these exact statements at the throwaway
 * Postgres container in CI, where the Neon HTTP driver cannot connect.
 */
export async function seedDatabase(
  database: AnyDriverDatabase = db,
): Promise<void> {
  await database.insert(products).values(PRODUCT_ROWS).onConflictDoNothing();
  await database
    .insert(productExternalIds)
    .values(PRODUCT_EXTERNAL_ID_ROWS)
    .onConflictDoNothing();
  await database.insert(channels).values(CHANNEL_ROWS).onConflictDoNothing();
  await database
    .insert(salesChannels)
    .values(SALES_CHANNEL_ROWS)
    .onConflictDoNothing();
  await database.insert(countries).values(COUNTRY_ROWS).onConflictDoNothing();
  await database
    .insert(destinationUrlMappings)
    .values(DESTINATION_URL_MAPPING_ROWS)
    .onConflictDoNothing({
      target: destinationUrlMappings.destinationUrl,
    });
  await database
    .insert(metaAdGroupUrlMappings)
    .values(META_AD_GROUP_URL_MAPPING_ROWS)
    .onConflictDoNothing({
      target: [
        metaAdGroupUrlMappings.channelSlug,
        metaAdGroupUrlMappings.destinationUrl,
        metaAdGroupUrlMappings.effectiveFrom,
      ],
    });
  await database
    .insert(channelTargets)
    .values(CHANNEL_TARGET_ROWS)
    .onConflictDoNothing({
      target: [
        channelTargets.channelSlug,
        channelTargets.countryCode,
        channelTargets.productSlug,
        channelTargets.effectiveFrom,
      ],
    });
  console.log(
    `Seeded ${PRODUCT_ROWS.length} products, ${PRODUCT_EXTERNAL_ID_ROWS.length} product external IDs, ${CHANNEL_ROWS.length} channels, ${SALES_CHANNEL_ROWS.length} sales channels, ${COUNTRY_ROWS.length} countries, ${DESTINATION_URL_MAPPING_ROWS.length} destination URL mappings, ${META_AD_GROUP_URL_MAPPING_ROWS.length} Meta ad-group URL mappings, ${CHANNEL_TARGET_ROWS.length} channel targets.`,
  );
}

async function seedFromCli(): Promise<void> {
  const rl: readline.Interface = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const today: string = new Date().toISOString().slice(0, 10);
    await assertProdSafety({
      databaseUrl: process.env["DATABASE_URL"] ?? "",
      target: process.env["INGEST_TARGET"] ?? "dev",
      unattended: process.env["INGEST_PROD_UNATTENDED"] === "1",
      window: { since: today, until: today },
      isTty: Boolean(process.stdin.isTTY),
      prompt: (question: string) => rl.question(question),
    });
  } finally {
    rl.close();
  }

  await seedDatabase();
}

const entryArg: string | undefined = process.argv[1];
const isDirectCliEntry: boolean =
  entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href;

if (isDirectCliEntry) {
  seedFromCli().catch((error: unknown) => {
    console.error("Seed failed:", error);
    process.exit(1);
  });
}
