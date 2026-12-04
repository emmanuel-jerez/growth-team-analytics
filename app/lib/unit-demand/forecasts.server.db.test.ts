import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  dailyUnitDemandForecasts,
  products,
  salesChannels,
} from "../db/schema";
import { createDailyUnitDemandForecastDao } from "./forecasts.server";

const PRODUCT_SLUG = "db_test_unit_forecast_product";
const SALES_CHANNEL_SLUG = "db_test_unit_forecast_channel";
const ACTOR = {
  clerkUserId: "user_db_test",
  email: "db-test@example.com",
};

beforeEach(async () => {
  await db
    .insert(products)
    .values({ slug: PRODUCT_SLUG, displayName: "DB Test Forecast Product" })
    .onConflictDoNothing();
  await db
    .insert(salesChannels)
    .values({
      slug: SALES_CHANNEL_SLUG,
      displayName: "DB Test Forecast Channel",
    })
    .onConflictDoNothing();
});

afterEach(async () => {
  await db
    .delete(dailyUnitDemandForecasts)
    .where(eq(dailyUnitDemandForecasts.productSlug, PRODUCT_SLUG));
  await db.delete(products).where(eq(products.slug, PRODUCT_SLUG));
  await db
    .delete(salesChannels)
    .where(eq(salesChannels.slug, SALES_CHANNEL_SLUG));
});

describe("daily unit-demand forecast DAO", () => {
  it("upserts and lists forecast rows through the generated schema", async () => {
    const dao = createDailyUnitDemandForecastDao(db);

    const created = await dao.upsertForecast(
      {
        date: "2026-07-06",
        productSlug: PRODUCT_SLUG,
        salesChannelSlug: SALES_CHANNEL_SLUG,
        forecastedUnits: 50,
      },
      ACTOR,
    );
    const updated = await dao.upsertForecast(
      {
        date: "2026-07-06",
        productSlug: PRODUCT_SLUG,
        salesChannelSlug: SALES_CHANNEL_SLUG,
        forecastedUnits: 60,
      },
      ACTOR,
    );

    const listed = await dao.listForecasts({
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
      productSlugs: [PRODUCT_SLUG],
      salesChannelSlug: SALES_CHANNEL_SLUG,
    });

    expect(created.forecastedUnits).toBe(50);
    expect(updated.forecastedUnits).toBe(60);
    expect(updated.updatedByClerkUserId).toBe("user_db_test");
    expect(updated.updatedByEmail).toBe("db-test@example.com");
    expect(listed).toHaveLength(1);
    expect(listed[0]?.forecastedUnits).toBe(60);
  });

  it("upserts multiple forecast rows in one DAO call", async () => {
    const dao = createDailyUnitDemandForecastDao(db);

    const forecasts = await dao.upsertForecasts(
      [
        {
          date: "2026-07-06",
          productSlug: PRODUCT_SLUG,
          salesChannelSlug: SALES_CHANNEL_SLUG,
          forecastedUnits: 50,
        },
        {
          date: "2026-07-07",
          productSlug: PRODUCT_SLUG,
          salesChannelSlug: SALES_CHANNEL_SLUG,
          forecastedUnits: 55,
        },
      ],
      ACTOR,
    );

    const listed = await dao.listForecasts({
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
      productSlugs: [PRODUCT_SLUG],
      salesChannelSlug: SALES_CHANNEL_SLUG,
    });

    expect(forecasts.map((forecast) => forecast.forecastedUnits)).toEqual([
      50, 55,
    ]);
    expect(listed.map((forecast) => forecast.date)).toEqual([
      "2026-07-06",
      "2026-07-07",
    ]);
  });

  it("keeps negative forecast units out of the durable daily forecast table", async () => {
    await expect(
      db.insert(dailyUnitDemandForecasts).values({
        date: "2026-07-06",
        productSlug: PRODUCT_SLUG,
        salesChannelSlug: SALES_CHANNEL_SLUG,
        forecastedUnits: -1,
        updatedByClerkUserId: ACTOR.clerkUserId,
        updatedByEmail: ACTOR.email,
      }),
    ).rejects.toThrow();

    const rows = await db
      .select()
      .from(dailyUnitDemandForecasts)
      .where(
        and(
          eq(dailyUnitDemandForecasts.productSlug, PRODUCT_SLUG),
          eq(dailyUnitDemandForecasts.date, "2026-07-06"),
        ),
      );
    expect(rows).toEqual([]);
  });
});
