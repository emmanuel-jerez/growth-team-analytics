import { describe, expect, it } from "vitest";

import type { DailyUnitDemandForecast } from "../db/db.types";
import {
  upsertDailyUnitDemandForecast,
  upsertDailyUnitDemandForecasts,
} from "./forecasts.server";
import type {
  DailyUnitDemandForecastDao,
  DailyUnitDemandForecastDraft,
  UnitDemandForecastActor,
} from "./forecasts.types";

const ACTOR: UnitDemandForecastActor = {
  clerkUserId: "user_ops",
  email: "ops@example.com",
};

describe("upsertDailyUnitDemandForecast", () => {
  it("validates daily forecast input and writes actor audit fields", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();

    const result = await upsertDailyUnitDemandForecast(dao, {
      draft: {
        date: " 2026-07-06 ",
        productSlug: " neck_cream ",
        salesChannelSlug: " amazon ",
        forecastedUnits: 120,
      },
      actor: ACTOR,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.forecast.date).toBe("2026-07-06");
    expect(result.forecast.productSlug).toBe("neck_cream");
    expect(result.forecast.salesChannelSlug).toBe("amazon");
    expect(result.forecast.forecastedUnits).toBe(120);
    expect(result.forecast.updatedByClerkUserId).toBe("user_ops");
    expect(result.forecast.updatedByEmail).toBe("ops@example.com");
  });

  it("rejects invalid daily dates, negative units, and missing lookups", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();
    dao.lookupsExist = false;

    const result = await upsertDailyUnitDemandForecast(dao, {
      draft: {
        date: "2026-13-01",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: -1,
      },
      actor: ACTOR,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Forecast date must be a valid ISO date.",
        "Forecasted units must be a non-negative integer no greater than 2147483647.",
      ],
    });
    expect(dao.writes).toBe(0);

    const lookupResult = await upsertDailyUnitDemandForecast(dao, {
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 100,
      },
      actor: ACTOR,
    });

    expect(lookupResult).toEqual({
      status: "invalid",
      errors: ["Product and sales channel must be seeded lookup rows."],
    });
  });

  it("rejects daily forecast dates outside the 2026 planning window", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();

    const result = await upsertDailyUnitDemandForecast(dao, {
      draft: {
        date: "2027-01-01",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 100,
      },
      actor: ACTOR,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: ["Forecast date must be between 2026-01-01 and 2026-12-31."],
    });
    expect(dao.writes).toBe(0);
  });

  it("rejects values outside the Postgres integer range before writing", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();

    const result = await upsertDailyUnitDemandForecast(dao, {
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 2_147_483_648,
      },
      actor: ACTOR,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Forecasted units must be a non-negative integer no greater than 2147483647.",
      ],
    });
    expect(dao.writes).toBe(0);
  });

  it("accepts another seeded product while keeping forecasts on Amazon", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();

    const productResult = await upsertDailyUnitDemandForecast(dao, {
      draft: {
        date: "2026-07-06",
        productSlug: "belly_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 100,
      },
      actor: ACTOR,
    });

    expect(productResult.status).toBe("success");

    const channelResult = await upsertDailyUnitDemandForecast(dao, {
      draft: {
        date: "2026-07-06",
        productSlug: "belly_cream",
        salesChannelSlug: "shopify",
        forecastedUnits: 100,
      },
      actor: ACTOR,
    });

    expect(channelResult).toEqual({
      status: "invalid",
      errors: ["Sales channel must be Amazon."],
    });
    expect(dao.writes).toBe(1);
  });

  it("rejects analytics segments at the mutation boundary", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();

    const result = await upsertDailyUnitDemandForecast(dao, {
      draft: {
        date: "2026-07-06",
        productSlug: "repeat_customers",
        salesChannelSlug: "amazon",
        forecastedUnits: 100,
      },
      actor: ACTOR,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: ["Product must be a sellable Unit Demand product."],
    });
    expect(dao.writes).toBe(0);
    expect(dao.lookupChecks).toBe(0);
  });
});

describe("upsertDailyUnitDemandForecasts", () => {
  it("validates all drafts before running the bulk write", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();

    const result = await upsertDailyUnitDemandForecasts(dao, {
      drafts: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 120,
        },
        {
          date: "2027-01-01",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 120,
        },
      ],
      actor: ACTOR,
    });

    expect(result).toEqual({
      status: "invalid",
      errors: ["Forecast date must be between 2026-01-01 and 2026-12-31."],
    });
    expect(dao.bulkWrites).toBe(0);
    expect(dao.writes).toBe(0);
  });

  it("writes valid drafts as one bulk operation", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();

    const result = await upsertDailyUnitDemandForecasts(dao, {
      drafts: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 120,
        },
        {
          date: "2026-07-07",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 121,
        },
      ],
      actor: ACTOR,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.forecasts.map((forecast) => forecast.date)).toEqual([
      "2026-07-06",
      "2026-07-07",
    ]);
    expect(dao.bulkWrites).toBe(1);
    expect(dao.writes).toBe(0);
    expect(dao.lookupChecks).toBe(1);
  });

  it("labels every invalid CSV row and keeps the bulk write atomic", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();
    dao.lookupsExist = false;

    const result = await upsertDailyUnitDemandForecasts(dao, {
      drafts: [
        {
          date: "2025-12-12",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 120,
        },
        {
          date: "2026-07-07",
          productSlug: "unknown_sku",
          salesChannelSlug: "amazon",
          forecastedUnits: 80,
        },
      ],
      actor: ACTOR,
      rowLabels: ["CSV row 2", "CSV row 3"],
    });

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "CSV row 2: Forecast date must be between 2026-01-01 and 2026-12-31.",
        "CSV row 3: Product and sales channel must be seeded lookup rows.",
      ],
    });
    expect(dao.bulkWrites).toBe(0);
  });

  it("rejects analytics segments from bulk and CSV-style writes", async () => {
    const dao = new FakeDailyUnitDemandForecastDao();

    const result = await upsertDailyUnitDemandForecasts(dao, {
      drafts: [
        {
          date: "2026-07-06",
          productSlug: "repeat_customers",
          salesChannelSlug: "amazon",
          forecastedUnits: 120,
        },
      ],
      actor: ACTOR,
      rowLabels: ["CSV row 2"],
    });

    expect(result).toEqual({
      status: "invalid",
      errors: ["CSV row 2: Product must be a sellable Unit Demand product."],
    });
    expect(dao.bulkWrites).toBe(0);
    expect(dao.lookupChecks).toBe(0);
  });
});

class FakeDailyUnitDemandForecastDao implements DailyUnitDemandForecastDao {
  lookupsExist = true;
  writes = 0;
  bulkWrites = 0;
  lookupChecks = 0;
  private forecasts: Map<string, DailyUnitDemandForecast> = new Map();

  async upsertForecast(
    draft: DailyUnitDemandForecastDraft,
    actor: UnitDemandForecastActor,
  ): Promise<DailyUnitDemandForecast> {
    this.writes += 1;
    const forecast: DailyUnitDemandForecast = {
      ...draft,
      updatedAt: new Date("2026-07-01T00:00:00.000Z"),
      updatedByClerkUserId: actor.clerkUserId,
      updatedByEmail: actor.email,
    };
    this.forecasts.set(dailyForecastKey(draft), forecast);
    return forecast;
  }

  async upsertForecasts(
    drafts: readonly DailyUnitDemandForecastDraft[],
    actor: UnitDemandForecastActor,
  ): Promise<DailyUnitDemandForecast[]> {
    this.bulkWrites += 1;
    return Promise.all(
      drafts.map((draft) => this.persistForecast(draft, actor)),
    );
  }

  async hasLookups(): Promise<boolean> {
    this.lookupChecks += 1;
    return this.lookupsExist;
  }

  async listForecasts(): Promise<DailyUnitDemandForecast[]> {
    return [...this.forecasts.values()];
  }

  private async persistForecast(
    draft: DailyUnitDemandForecastDraft,
    actor: UnitDemandForecastActor,
  ): Promise<DailyUnitDemandForecast> {
    const forecast: DailyUnitDemandForecast = {
      ...draft,
      updatedAt: new Date("2026-07-01T00:00:00.000Z"),
      updatedByClerkUserId: actor.clerkUserId,
      updatedByEmail: actor.email,
    };
    this.forecasts.set(dailyForecastKey(draft), forecast);
    return forecast;
  }
}

function dailyForecastKey(input: DailyUnitDemandForecastDraft): string {
  return `${input.date}|${input.productSlug}|${input.salesChannelSlug}`;
}
