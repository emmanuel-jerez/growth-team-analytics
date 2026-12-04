import { RouterContextProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  DailyUnitDemandForecastDraft,
  UnitDemandActualRow,
} from "~/lib/unit-demand/forecasts.types";
import {
  loadUnitDemandDashboardData,
  type UnitDemandActualQuery,
  type UnitDemandDashboardLoaderDependencies,
  type UnitDemandForecastQuery,
  type UnitDemandLookupQuery,
} from "./protected.unit-demand.loader.server";

vi.mock("@clerk/react-router/server", () => ({
  getAuth: vi.fn(),
}));

vi.mock("~/lib/db", () => ({
  db: {},
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("loadUnitDemandDashboardData", () => {
  it("loads daily forecasts and actual ordered units for the selected scope", async () => {
    const forecastQueries: UnitDemandForecastQuery[] = [];
    const actualQueries: UnitDemandActualQuery[] = [];
    const lookupQueries: UnitDemandLookupQuery[] = [];
    const dependencies: UnitDemandDashboardLoaderDependencies = {
      async loadAuth() {
        return signedInUnitDemandAuth();
      },
      async hasRequiredLookups(query) {
        lookupQueries.push(query);
        return true;
      },
      async listForecasts(query) {
        forecastQueries.push(query);
        return [
          {
            date: "2026-07-06",
            productSlug: "eye_gel",
            salesChannelSlug: "amazon",
            forecastedUnits: 75,
          },
        ] satisfies ReadonlyArray<DailyUnitDemandForecastDraft>;
      },
      async listActuals(query) {
        actualQueries.push(query);
        return [
          {
            date: "2026-07-06",
            productSlug: "eye_gel",
            salesChannelSlug: "amazon",
            unitsSold: 80,
          },
        ] satisfies ReadonlyArray<UnitDemandActualRow>;
      },
    };

    const loaderData = await loadUnitDemandDashboardData(
      loaderArgs(
        new Request(
          "https://analytics.example.com/unit-demand?range=month&month=2026-07&product=eye_gel",
        ),
      ),
      {
        timings: [],
        today: new Date("2026-06-24T12:00:00.000Z"),
        dependencies,
      },
    );

    expect(lookupQueries).toEqual([
      {
        productSlugs: ["eye_gel"],
        salesChannelSlug: "amazon",
      },
    ]);
    expect(forecastQueries).toEqual([
      {
        fromDate: "2026-07-01",
        toDate: "2026-07-31",
        productSlugs: ["eye_gel"],
        salesChannelSlug: "amazon",
      },
    ]);
    expect(actualQueries).toEqual([
      {
        fromDate: "2026-07-01",
        toDate: "2026-07-31",
        productSlugs: ["eye_gel"],
        salesChannelSlug: "amazon",
      },
    ]);
    expect(loaderData.products).toHaveLength(9);
    expect(loaderData.products).toContainEqual({
      value: "belly_cream",
      label: "Belly Cream",
    });
    expect(loaderData.products).not.toContainEqual({
      value: "repeat_customers",
      label: "Repeat Customers",
    });
    expect(loaderData.canMutate).toBe(true);
    expect(loaderData.rows).toContainEqual(
      expect.objectContaining({
        date: "2026-07-06",
        productSlug: "eye_gel",
        forecastedUnits: 75,
        actualUnitsSold: 80,
        hasActualUnitsSold: true,
        varianceUnits: 5,
      }),
    );
  });

  it("disables forecast edits when required lookup seed rows are missing", async () => {
    const dependencies: UnitDemandDashboardLoaderDependencies = {
      async loadAuth() {
        return signedInUnitDemandAuth();
      },
      async hasRequiredLookups() {
        return false;
      },
      async listForecasts() {
        return [];
      },
      async listActuals() {
        return [];
      },
    };

    const loaderData = await loadUnitDemandDashboardData(
      loaderArgs(new Request("https://analytics.example.com/unit-demand")),
      {
        timings: [],
        today: new Date("2026-06-24T12:00:00.000Z"),
        dependencies,
      },
    );

    expect(loaderData.canMutate).toBe(false);
    expect(loaderData.schemaWarning).toMatch(/db:migrate/);
    expect(loaderData.rows.length).toBeGreaterThan(0);
  });

  it("enables daily forecast edits for admin users", async () => {
    const dependencies: UnitDemandDashboardLoaderDependencies = {
      async loadAuth() {
        return signedInAdminAuth();
      },
      async hasRequiredLookups() {
        return true;
      },
      async listForecasts() {
        return [];
      },
      async listActuals() {
        return [];
      },
    };

    const loaderData = await loadUnitDemandDashboardData(
      loaderArgs(new Request("https://analytics.example.com/unit-demand")),
      {
        timings: [],
        today: new Date("2026-06-24T12:00:00.000Z"),
        dependencies,
      },
    );

    expect(loaderData.canMutate).toBe(true);
    expect(loaderData.schemaWarning).toBeNull();
  });

  it("keeps the loader read-only for users without the unit-demand scope", async () => {
    const dependencies: UnitDemandDashboardLoaderDependencies = {
      async loadAuth() {
        return signedInMemberAuth();
      },
      async hasRequiredLookups() {
        return true;
      },
      async listForecasts() {
        return [];
      },
      async listActuals() {
        return [];
      },
    };

    const loaderData = await loadUnitDemandDashboardData(
      loaderArgs(new Request("https://analytics.example.com/unit-demand")),
      {
        timings: [],
        today: new Date("2026-06-24T12:00:00.000Z"),
        dependencies,
      },
    );

    expect(loaderData.canMutate).toBe(false);
    expect(loaderData.schemaWarning).toBeNull();
  });

  it("enables daily forecast edits for signed-in preview reviewers", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const dependencies: UnitDemandDashboardLoaderDependencies = {
      async loadAuth() {
        return signedInMemberAuth();
      },
      async hasRequiredLookups() {
        return true;
      },
      async listForecasts() {
        return [];
      },
      async listActuals() {
        return [];
      },
    };

    const loaderData = await loadUnitDemandDashboardData(
      loaderArgs(new Request("https://analytics.example.com/unit-demand")),
      {
        timings: [],
        today: new Date("2026-06-24T12:00:00.000Z"),
        dependencies,
      },
    );

    expect(loaderData.canMutate).toBe(true);
  });
});

function loaderArgs(
  request: Request,
): Parameters<typeof loadUnitDemandDashboardData>[0] {
  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/unit-demand",
    context: new RouterContextProvider(),
  };
}

function signedInUnitDemandAuth(): unknown {
  return {
    isAuthenticated: true,
    sessionClaims: { accessScopes: ["unit_demand"] },
    userId: "user_unit_demand",
  };
}

function signedInAdminAuth(): unknown {
  return {
    isAuthenticated: true,
    sessionClaims: { metadata: { accessScopes: ["admin"] } },
    userId: "user_admin",
  };
}

function signedInMemberAuth(): unknown {
  return {
    isAuthenticated: true,
    sessionClaims: { accessScopes: ["marketer"] },
    userId: "user_marketer",
  };
}
