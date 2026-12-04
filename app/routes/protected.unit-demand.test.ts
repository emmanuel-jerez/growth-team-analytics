import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { getAuth } from "@clerk/react-router/server";
import { RouterContextProvider } from "react-router";

import { actorFromAdminAuth } from "~/lib/admin/audit-actor.server";
import {
  createDailyUnitDemandForecastDao,
  upsertDailyUnitDemandForecast,
  upsertDailyUnitDemandForecasts,
} from "~/lib/unit-demand/forecasts.server";
import type { DailyUnitDemandForecastDao } from "~/lib/unit-demand/forecasts.types";

import { runUnitDemandForecastAction } from "./protected.unit-demand.action.server";

vi.mock("@clerk/react-router/server", () => ({
  getAuth: vi.fn(),
}));

vi.mock("~/lib/admin/audit-actor.server", () => ({
  actorFromAdminAuth: vi.fn(),
}));

vi.mock("~/lib/db", () => ({
  db: {},
}));

vi.mock("~/lib/unit-demand/forecasts.server", () => ({
  createDailyUnitDemandForecastDao: vi.fn(),
  upsertDailyUnitDemandForecast: vi.fn(),
  upsertDailyUnitDemandForecasts: vi.fn(),
}));

const getAuthMock = vi.mocked(getAuth);
const actorFromAdminAuthMock = vi.mocked(actorFromAdminAuth);
const createDaoMock = vi.mocked(createDailyUnitDemandForecastDao);
const upsertForecastMock = vi.mocked(upsertDailyUnitDemandForecast);
const upsertForecastsMock = vi.mocked(upsertDailyUnitDemandForecasts);

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  getAuthMock.mockReset();
  actorFromAdminAuthMock.mockReset();
  createDaoMock.mockReset();
  upsertForecastMock.mockReset();
  upsertForecastsMock.mockReset();
  createDaoMock.mockReturnValue(FAKE_DAO);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("runUnitDemandForecastAction", () => {
  it("rejects cross-origin posts before reading form data or auth", async () => {
    const { request, formData } = stubActionRequest({
      origin: "https://evil.example",
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "unauthorized",
      message: "Request origin could not be verified.",
    });
    expect(formData).not.toHaveBeenCalled();
    expect(getAuthMock).not.toHaveBeenCalled();
  });

  it("rejects production forecast edits without the unit-demand access scope", async () => {
    getAuthMock.mockResolvedValue(signedOutAuth());
    const { request, formData } = stubActionRequest({
      origin: "https://analytics.example.com",
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "unauthorized",
      message: "Your account cannot change unit demand forecasts.",
    });
    expect(formData).not.toHaveBeenCalled();
    expect(actorFromAdminAuthMock).not.toHaveBeenCalled();
  });

  it("writes a preview forecast for a signed-in reviewer without access scopes", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    getAuthMock.mockResolvedValue(signedInAuthWithAccessScopes([]));
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_reviewer",
      email: "reviewer@example.com",
    });
    upsertForecastMock.mockResolvedValue({
      status: "success",
      forecast: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 75,
        updatedAt: new Date("2026-07-01T00:00:00.000Z"),
        updatedByClerkUserId: "user_reviewer",
        updatedByEmail: "reviewer@example.com",
      },
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "upsert-forecast",
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "75",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toMatchObject({
      status: "success",
      message: "Forecast saved.",
    });
    expect(upsertForecastMock).toHaveBeenCalledWith(FAKE_DAO, {
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 75,
      },
      actor: {
        clerkUserId: "user_reviewer",
        email: "reviewer@example.com",
      },
    });
  });

  it("writes a production forecast for Clerk admin access scopes", async () => {
    getAuthMock.mockResolvedValue(signedInAuthWithAccessScopes(["admin"]));
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_admin",
      email: "admin@example.com",
    });
    upsertForecastMock.mockResolvedValue({
      status: "success",
      forecast: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 95,
        updatedAt: new Date("2026-07-01T00:00:00.000Z"),
        updatedByClerkUserId: "user_admin",
        updatedByEmail: "admin@example.com",
      },
    });

    const { request, formData } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "upsert-forecast",
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "95",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toMatchObject({
      status: "success",
      message: "Forecast saved.",
    });
    expect(formData).toHaveBeenCalled();
    expect(upsertForecastMock).toHaveBeenCalledWith(FAKE_DAO, {
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 95,
      },
      actor: {
        clerkUserId: "user_admin",
        email: "admin@example.com",
      },
    });
  });

  it("writes an authorized forecast with actor audit identity", async () => {
    vi.stubEnv("NODE_ENV", "development");
    getAuthMock.mockResolvedValue(signedOutAuth());
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });
    upsertForecastMock.mockResolvedValue({
      status: "success",
      forecast: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 120,
        updatedAt: new Date("2026-07-01T00:00:00.000Z"),
        updatedByClerkUserId: "user_ops",
        updatedByEmail: "ops@example.com",
      },
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "upsert-forecast",
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "120",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toMatchObject({
      status: "success",
      message: "Forecast saved.",
    });
    expect(upsertForecastMock).toHaveBeenCalledWith(FAKE_DAO, {
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 120,
      },
      actor: {
        clerkUserId: "user_ops",
        email: "ops@example.com",
      },
    });
  });

  it("writes a production forecast for the authorized unit-demand access scope", async () => {
    const auth = signedInAuthWithAccessScopes(["unit_demand"]);
    getAuthMock.mockResolvedValue(auth);
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });
    upsertForecastMock.mockResolvedValue({
      status: "success",
      forecast: {
        date: "2026-07-06",
        productSlug: "eye_gel",
        salesChannelSlug: "amazon",
        forecastedUnits: 80,
        updatedAt: new Date("2026-07-01T00:00:00.000Z"),
        updatedByClerkUserId: "user_ops",
        updatedByEmail: "ops@example.com",
      },
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "upsert-forecast",
        date: "2026-07-06",
        productSlug: "eye_gel",
        salesChannelSlug: "amazon",
        forecastedUnits: "80",
      },
    });
    const args = actionArgs(request);

    await expect(runUnitDemandForecastAction(args)).resolves.toMatchObject({
      status: "success",
      message: "Forecast saved.",
    });
    expect(actorFromAdminAuthMock).toHaveBeenCalledWith(args, auth);
    expect(upsertForecastMock).toHaveBeenCalledWith(FAKE_DAO, {
      draft: {
        date: "2026-07-06",
        productSlug: "eye_gel",
        salesChannelSlug: "amazon",
        forecastedUnits: 80,
      },
      actor: {
        clerkUserId: "user_ops",
        email: "ops@example.com",
      },
    });
  });

  it("writes a bulk forecast range through daily forecast mutations", async () => {
    const auth = signedInAuthWithAccessScopes(["unit_demand"]);
    getAuthMock.mockResolvedValue(auth);
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });
    upsertForecastsMock.mockImplementation(async (_dao, input) => ({
      status: "success",
      forecasts: input.drafts.map((draft) => ({
        ...draft,
        updatedAt: new Date("2026-07-01T00:00:00.000Z"),
        updatedByClerkUserId: input.actor.clerkUserId,
        updatedByEmail: input.actor.email,
      })),
    }));

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "bulk-upsert-forecast",
        fromDate: "2026-07-06",
        toDate: "2026-07-08",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "115",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toMatchObject({
      status: "success",
      message: "3 forecast days saved.",
      savedCount: 3,
    });
    expect(upsertForecastsMock).toHaveBeenCalledTimes(1);
    expect(upsertForecastsMock).toHaveBeenCalledWith(FAKE_DAO, {
      drafts: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 115,
        },
        {
          date: "2026-07-07",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 115,
        },
        {
          date: "2026-07-08",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 115,
        },
      ],
      actor: {
        clerkUserId: "user_ops",
        email: "ops@example.com",
      },
    });
    expect(upsertForecastMock).not.toHaveBeenCalled();
  });

  it("imports validated CSV rows through one audited bulk mutation", async () => {
    const auth = signedInAuthWithAccessScopes(["unit_demand"]);
    getAuthMock.mockResolvedValue(auth);
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });
    upsertForecastsMock.mockImplementation(async (_dao, input) => ({
      status: "success",
      forecasts: input.drafts.map((draft) => ({
        ...draft,
        updatedAt: new Date("2026-07-01T00:00:00.000Z"),
        updatedByClerkUserId: input.actor.clerkUserId,
        updatedByEmail: input.actor.email,
      })),
    }));

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: csvFile(
          [
            "Date,Product,Forecasted Units",
            "7/6/2026,Neck Cream,115",
            "2026-07-07,Eye Gel,80",
          ].join("\n"),
        ),
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toMatchObject({
      status: "success",
      message: "2 forecast rows imported.",
      savedCount: 2,
      importResult: {
        fileName: "forecasts.csv",
        savedCount: 2,
      },
    });
    expect(upsertForecastsMock).toHaveBeenCalledWith(FAKE_DAO, {
      drafts: [
        {
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: 115,
        },
        {
          date: "2026-07-07",
          productSlug: "eye_gel",
          salesChannelSlug: "amazon",
          forecastedUnits: 80,
        },
      ],
      actor: {
        clerkUserId: "user_ops",
        email: "ops@example.com",
      },
      rowLabels: ["CSV row 2", "CSV row 3"],
    });
  });

  it("rejects unrelated CSV exports before any forecast write", async () => {
    getAuthMock.mockResolvedValue(
      signedInAuthWithAccessScopes(["unit_demand"]),
    );
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: csvFile(
          "PO Date,Dept #,Retailers PO,Qty Ordered\n11/7/2025,037,123,12",
        ),
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: [
        "CSV header is missing Date. Download the template for the supported columns.",
        "CSV header is missing Product. Download the template for the supported columns.",
        "CSV header is missing Forecasted Units. Download the template for the supported columns.",
      ],
      draft: null,
    });
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });

  it("requires a non-empty file for CSV imports", async () => {
    getAuthMock.mockResolvedValue(
      signedInAuthWithAccessScopes(["unit_demand"]),
    );
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: csvFile(""),
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Choose a non-empty CSV file to upload."],
      draft: null,
    });
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });

  it("requires a .csv filename before parsing an import", async () => {
    getAuthMock.mockResolvedValue(
      signedInAuthWithAccessScopes(["unit_demand"]),
    );
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: new File(
          ["Date,Product,Forecasted Units\n2026-07-06,Neck Cream,115"],
          "forecasts.txt",
          { type: "text/plain" },
        ),
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Choose a file with a .csv extension."],
      draft: null,
    });
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });

  it("rejects out-of-bounds bulk forecast ranges before writing any day", async () => {
    getAuthMock.mockResolvedValue(
      signedInAuthWithAccessScopes(["unit_demand"]),
    );
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "bulk-upsert-forecast",
        fromDate: "2026-12-30",
        toDate: "2027-01-02",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "115",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: [
        "Bulk forecast dates must be between 2026-01-01 and 2026-12-31.",
      ],
      draft: null,
    });
    expect(upsertForecastMock).not.toHaveBeenCalled();
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });

  it("rejects reversed bulk forecast ranges before writing any day", async () => {
    getAuthMock.mockResolvedValue(
      signedInAuthWithAccessScopes(["unit_demand"]),
    );
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "bulk-upsert-forecast",
        fromDate: "2026-07-08",
        toDate: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "115",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Bulk forecast start date must be on or before end date."],
      draft: null,
    });
    expect(upsertForecastMock).not.toHaveBeenCalled();
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });

  it("rejects incomplete bulk forecast ranges before writing any day", async () => {
    getAuthMock.mockResolvedValue(
      signedInAuthWithAccessScopes(["unit_demand"]),
    );
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "bulk-upsert-forecast",
        fromDate: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "115",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted bulk forecast range was incomplete."],
      draft: null,
    });
    expect(upsertForecastMock).not.toHaveBeenCalled();
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });
});

/**
 * Branches the Playwright suite cannot reach through the UI: unroutable
 * intents, malformed submissions the form widgets prevent, and the database
 * failure modes (unmigrated schema, mutation-level validation) that only
 * surface once a write is attempted.
 */
describe("runUnitDemandForecastAction rejection paths", () => {
  beforeEach(() => {
    getAuthMock.mockResolvedValue(
      signedInAuthWithAccessScopes(["unit_demand"]),
    );
    actorFromAdminAuthMock.mockResolvedValue({
      clerkUserId: "user_ops",
      email: "ops@example.com",
    });
  });

  it("refuses to act without a resolvable Clerk actor", async () => {
    actorFromAdminAuthMock.mockResolvedValue(null);

    const { request, formData } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: { intent: "upsert-forecast" },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "unauthorized",
      message: "A signed-in Clerk user is required.",
    });
    expect(formData).not.toHaveBeenCalled();
    expect(upsertForecastMock).not.toHaveBeenCalled();
  });

  it("reports an unroutable intent as not found", async () => {
    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: { intent: "delete-forecast" },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "not_found",
      message: "Unknown unit demand forecast action.",
    });
    expect(upsertForecastMock).not.toHaveBeenCalled();
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });

  it("rejects a single forecast submission that is missing fields", async () => {
    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "upsert-forecast",
        date: "2026-07-06",
        productSlug: "neck_cream",
        forecastedUnits: "75",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["The submitted form was incomplete."],
      draft: null,
    });
    expect(upsertForecastMock).not.toHaveBeenCalled();
  });

  it("rejects forecast units that are not safe integers", async () => {
    for (const forecastedUnits of ["12.5", "   ", "many", "1e400"]) {
      const { request } = stubActionRequest({
        origin: "https://analytics.example.com",
        fields: {
          intent: "upsert-forecast",
          date: "2026-07-06",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits,
        },
      });

      await expect(
        runUnitDemandForecastAction(actionArgs(request)),
      ).resolves.toEqual({
        status: "invalid",
        errors: ["The submitted form was incomplete."],
        draft: null,
      });
    }
    expect(upsertForecastMock).not.toHaveBeenCalled();
  });

  it("returns mutation validation errors with the draft the form should restore", async () => {
    upsertForecastMock.mockResolvedValue({
      status: "invalid",
      errors: ["Unknown product slug."],
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "upsert-forecast",
        date: "2026-07-06",
        productSlug: "no_such_product",
        salesChannelSlug: "amazon",
        forecastedUnits: "75",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Unknown product slug."],
      draft: {
        date: "2026-07-06",
        productSlug: "no_such_product",
        salesChannelSlug: "amazon",
        forecastedUnits: 75,
      },
    });
  });

  it("degrades a single forecast write to the schema warning", async () => {
    upsertForecastMock.mockRejectedValue(schemaReadinessError());

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "upsert-forecast",
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "75",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: [SCHEMA_WARNING],
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 75,
      },
    });
  });

  it("rethrows write failures that are not schema readiness errors", async () => {
    upsertForecastMock.mockRejectedValue(new Error("connection terminated"));

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "upsert-forecast",
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "75",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).rejects.toThrow("connection terminated");
  });

  it("rejects a CSV upload larger than one megabyte before parsing it", async () => {
    const oversized = new File(
      ["Date,Product,Forecasted Units\n".padEnd(1_000_001, " ")],
      "forecasts.csv",
      { type: "text/csv" },
    );
    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: { intent: "csv-import-forecasts", forecastCsv: oversized },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Forecast CSV files cannot exceed 1 MB."],
      draft: null,
    });
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });

  it("reports an unreadable CSV upload instead of failing the request", async () => {
    // `FormData.set` re-wraps a File when a filename is supplied, so the
    // instance the action reads is not the one built here — spy on the
    // prototype and restore it before the assertion can leak.
    const textSpy = vi
      .spyOn(File.prototype, "text")
      .mockRejectedValue(new Error("stream closed"));
    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: csvFile("Date,Product,Forecasted Units\n"),
      },
    });

    try {
      await expect(
        runUnitDemandForecastAction(actionArgs(request)),
      ).resolves.toEqual({
        status: "invalid",
        errors: ["The uploaded CSV file could not be read."],
        draft: null,
      });
    } finally {
      textSpy.mockRestore();
    }
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });

  it("returns CSV mutation errors with the first parsed row as the draft", async () => {
    upsertForecastsMock.mockResolvedValue({
      status: "invalid",
      errors: ["CSV row 2: unknown product slug."],
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: csvFile(
          "Date,Product,Forecasted Units\n2026-07-06,Neck Cream,115",
        ),
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["CSV row 2: unknown product slug."],
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 115,
      },
    });
  });

  it("truncates a CSV error list longer than twenty entries", async () => {
    const errors = Array.from(
      { length: 25 },
      (_unused, index) => `CSV row ${index + 2}: unknown product slug.`,
    );
    upsertForecastsMock.mockResolvedValue({ status: "invalid", errors });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: csvFile(
          "Date,Product,Forecasted Units\n2026-07-06,Neck Cream,115",
        ),
      },
    });

    const result = await runUnitDemandForecastAction(actionArgs(request));

    expect(result).toMatchObject({ status: "invalid" });
    expect(result.status === "invalid" ? result.errors : []).toEqual([
      ...errors.slice(0, 20),
      "5 additional CSV errors were omitted.",
    ]);
  });

  it("degrades a CSV import to the schema warning", async () => {
    upsertForecastsMock.mockRejectedValue(schemaReadinessError());

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: csvFile(
          "Date,Product,Forecasted Units\n2026-07-06,Neck Cream,115",
        ),
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: [SCHEMA_WARNING],
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 115,
      },
    });
  });

  it("rethrows CSV import failures that are not schema readiness errors", async () => {
    upsertForecastsMock.mockRejectedValue(new Error("connection terminated"));

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "csv-import-forecasts",
        forecastCsv: csvFile(
          "Date,Product,Forecasted Units\n2026-07-06,Neck Cream,115",
        ),
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).rejects.toThrow("connection terminated");
  });

  it("returns bulk mutation errors with the first day as the draft", async () => {
    upsertForecastsMock.mockResolvedValue({
      status: "invalid",
      errors: ["Unknown sales channel slug."],
    });

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "bulk-upsert-forecast",
        fromDate: "2026-07-06",
        toDate: "2026-07-07",
        productSlug: "neck_cream",
        salesChannelSlug: "no_such_channel",
        forecastedUnits: "115",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: ["Unknown sales channel slug."],
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "no_such_channel",
        forecastedUnits: 115,
      },
    });
  });

  it("degrades a bulk forecast write to the schema warning", async () => {
    upsertForecastsMock.mockRejectedValue(schemaReadinessError());

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "bulk-upsert-forecast",
        fromDate: "2026-07-06",
        toDate: "2026-07-07",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "115",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).resolves.toEqual({
      status: "invalid",
      errors: [SCHEMA_WARNING],
      draft: {
        date: "2026-07-06",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: 115,
      },
    });
  });

  it("rethrows bulk forecast failures that are not schema readiness errors", async () => {
    upsertForecastsMock.mockRejectedValue(new Error("connection terminated"));

    const { request } = stubActionRequest({
      origin: "https://analytics.example.com",
      fields: {
        intent: "bulk-upsert-forecast",
        fromDate: "2026-07-06",
        toDate: "2026-07-07",
        productSlug: "neck_cream",
        salesChannelSlug: "amazon",
        forecastedUnits: "115",
      },
    });

    await expect(
      runUnitDemandForecastAction(actionArgs(request)),
    ).rejects.toThrow("connection terminated");
  });

  it("rejects bulk forecast dates that are not real ISO calendar days", async () => {
    for (const fromDate of ["07/06/2026", "2026-13-01", "2026-02-30"]) {
      const { request } = stubActionRequest({
        origin: "https://analytics.example.com",
        fields: {
          intent: "bulk-upsert-forecast",
          fromDate,
          toDate: "2026-07-08",
          productSlug: "neck_cream",
          salesChannelSlug: "amazon",
          forecastedUnits: "115",
        },
      });

      await expect(
        runUnitDemandForecastAction(actionArgs(request)),
      ).resolves.toEqual({
        status: "invalid",
        errors: ["Bulk forecast dates must be valid ISO dates."],
        draft: null,
      });
    }
    expect(upsertForecastsMock).not.toHaveBeenCalled();
  });
});

const SCHEMA_WARNING =
  "The unit demand forecast database schema is not ready. Run `pnpm db:migrate` and `pnpm db:seed` against this environment before editing forecasts.";

function schemaReadinessError(): Error {
  return new Error('relation "daily_unit_demand_forecasts" does not exist');
}

const FAKE_DAO: DailyUnitDemandForecastDao = {
  async upsertForecast() {
    throw new Error("upsertForecast should be mocked");
  },
  async upsertForecasts() {
    throw new Error("upsertForecasts should be mocked");
  },
  async hasLookups() {
    throw new Error("hasLookups should not be called by action tests");
  },
  async listForecasts() {
    throw new Error("listForecasts should not be called by action tests");
  },
};

function stubActionRequest({
  origin,
  fields = {},
}: {
  origin?: string;
  fields?: Record<string, string | File>;
}): {
  request: Request;
  formData: MockInstance<() => Promise<FormData>>;
} {
  const headers = new Headers();
  if (origin !== undefined) headers.set("Origin", origin);

  const request = new Request("https://analytics.example.com/unit-demand", {
    method: "POST",
    headers,
  });
  const formData = vi
    .spyOn(request, "formData")
    .mockImplementation(async (): Promise<FormData> => {
      const data = new FormData();
      for (const [key, value] of Object.entries(fields)) {
        if (typeof value === "string") {
          data.set(key, value);
        } else {
          data.set(key, value, value.name);
        }
      }
      return data;
    });

  return { request, formData };
}

function csvFile(contents: string): File {
  return new File([contents], "forecasts.csv", { type: "text/csv" });
}

function actionArgs(
  request: Request,
): Parameters<typeof runUnitDemandForecastAction>[0] {
  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/unit-demand",
    context: new RouterContextProvider(),
  };
}

function signedOutAuth(): Awaited<ReturnType<typeof getAuth>> {
  return {
    actor: null,
    debug: () => ({}),
    factorVerificationAge: null,
    getToken: async () => null,
    has: () => false,
    isAuthenticated: false,
    orgId: null,
    orgPermissions: null,
    orgRole: null,
    orgSlug: null,
    sessionClaims: null,
    sessionId: null,
    sessionStatus: null,
    tokenType: "session_token",
    userId: null,
  };
}

function signedInAuthWithAccessScopes(
  accessScopes: ReadonlyArray<"admin" | "unit_demand">,
): Awaited<ReturnType<typeof getAuth>> {
  return {
    actor: undefined,
    debug: () => ({}),
    factorVerificationAge: null,
    getToken: async () => null,
    has: () => false,
    isAuthenticated: true,
    orgId: undefined,
    orgPermissions: undefined,
    orgRole: undefined,
    orgSlug: undefined,
    sessionClaims: {
      __raw: "header.payload.signature",
      iss: "https://clerk.example.com",
      sub: "user_ops",
      sid: "sess_ops",
      nbf: 0,
      exp: 9_999_999_999,
      iat: 0,
      accessScopes: [...accessScopes],
    },
    sessionId: "sess_ops",
    sessionStatus: null,
    tokenType: "session_token",
    userId: "user_ops",
  };
}
