import { describe, expect, it, vi } from "vitest";
import {
  NORTHBEAM_DEFAULT_ATTRIBUTION,
  NORTHBEAM_REFETCH_DAYS,
  resolveNorthbeamSourceAsOf,
  runNorthbeamIngest,
  runNorthbeamIngestWithDefaults,
} from "./northbeam-ingest.server";
import {
  NorthbeamIngestError,
  type NorthbeamIngestClient,
  type NorthbeamIngestDao,
  type NorthbeamPerformanceRow,
} from "./northbeam-ingest.types";

const HEADER =
  "date,campaign_name,campaign_id,adset_name,adset_id,ad_name,ad_id,kind,platform,status,accounting_mode,attribution_model,attribution_window,spend,attributed_rev,transactions,visits,imprs";
const ROW =
  "2026-08-11,Camp,c1,Set,s1,Ad,a1,,fb,Active,Accrual performance,Clicks only,7,10.5,20.25,0.5,4,100";

const SILENT_LOGGER = { log: () => {}, warn: () => {} };
const PROD_URL =
  "postgres://user:password@ep-example-bbbb2222-pooler.c-3.us-west-2.aws.neon.tech/db";

function fakeDao(overrides: Partial<NorthbeamIngestDao> = {}): {
  dao: NorthbeamIngestDao;
  committed: NorthbeamPerformanceRow[][];
  failures: string[];
} {
  const committed: NorthbeamPerformanceRow[][] = [];
  const failures: string[] = [];
  const dao: NorthbeamIngestDao = {
    startRun: async () => ({ id: "run-1" }),
    commitSuccess: async ({ rows }) => {
      committed.push([...rows]);
      return { rowsWritten: rows.length };
    },
    commitFailure: async ({ errorMessage }) => {
      failures.push(errorMessage);
    },
    ...overrides,
  };
  return { dao, committed, failures };
}

function fakeClient(parts: string[]): NorthbeamIngestClient {
  return { fetchCsvParts: async () => parts };
}

describe("runNorthbeamIngest", () => {
  const window = { since: "2026-08-11", until: "2026-08-11" };

  it("opens a run, writes rows, and reports counts", async () => {
    const { dao, committed } = fakeDao();

    const result = await runNorthbeamIngest({
      dao,
      client: fakeClient([[HEADER, ROW].join("\n")]),
      window,
      attribution: NORTHBEAM_DEFAULT_ATTRIBUTION,
      now: new Date("2026-08-12T00:00:00Z"),
      logger: SILENT_LOGGER,
    });

    expect(result.status).toBe("succeeded");
    expect(result.rowsWritten).toBe(1);
    expect(result.ingestRunId).toBe("run-1");
    expect(committed[0]?.[0]?.adId).toBe("a1");
  });

  it("stamps every row with the requested attribution tuple", async () => {
    const { dao, committed } = fakeDao();

    await runNorthbeamIngest({
      dao,
      client: fakeClient([[HEADER, ROW].join("\n")]),
      window,
      attribution: NORTHBEAM_DEFAULT_ATTRIBUTION,
      now: new Date("2026-08-12T00:00:00Z"),
      logger: SILENT_LOGGER,
    });

    expect(committed[0]?.[0]).toMatchObject({
      attributionModel: "northbeam_custom",
      attributionWindowDays: 7,
      accountingMode: "accrual",
    });
  });

  it("marks the run failed and rethrows when the export cannot be fetched", async () => {
    const { dao, failures } = fakeDao();
    const client: NorthbeamIngestClient = {
      fetchCsvParts: async () => {
        throw new Error("northbeam exploded");
      },
    };

    await expect(
      runNorthbeamIngest({
        dao,
        client,
        window,
        attribution: NORTHBEAM_DEFAULT_ATTRIBUTION,
        now: new Date("2026-08-12T00:00:00Z"),
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(NorthbeamIngestError);

    expect(failures).toEqual(["northbeam exploded"]);
  });

  it("marks the run failed when the CSV is malformed rather than committing a partial window", async () => {
    const { dao, committed, failures } = fakeDao();

    await expect(
      runNorthbeamIngest({
        dao,
        client: fakeClient([[HEADER.replace(",spend", ""), ROW].join("\n")]),
        window,
        attribution: NORTHBEAM_DEFAULT_ATTRIBUTION,
        now: new Date("2026-08-12T00:00:00Z"),
        logger: SILENT_LOGGER,
      }),
    ).rejects.toBeInstanceOf(NorthbeamIngestError);

    expect(committed).toHaveLength(0);
    expect(failures[0]).toMatch(/missing expected column/);
  });

  it("passes the fetch timestamp through so freshness reflects this run", async () => {
    const commitSuccess = vi.fn(async () => ({ rowsWritten: 1 }));
    const { dao } = fakeDao({ commitSuccess });
    const now = new Date("2026-08-12T03:04:05Z");

    await runNorthbeamIngest({
      dao,
      client: fakeClient([[HEADER, ROW].join("\n")]),
      window,
      attribution: NORTHBEAM_DEFAULT_ATTRIBUTION,
      now,
      logger: SILENT_LOGGER,
    });

    expect(commitSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ fetchedAt: now }),
    );
  });

  it("reports a freshness horizon at the end of the window, not the clock", async () => {
    // A run that finishes today holds data ending yesterday. Stamping the
    // clock on `source_as_of` would read a day fresher than the truth.
    const commitSuccess = vi.fn(async () => ({ rowsWritten: 1 }));
    const { dao } = fakeDao({ commitSuccess });

    await runNorthbeamIngest({
      dao,
      client: fakeClient([[HEADER, ROW].join("\n")]),
      window,
      attribution: NORTHBEAM_DEFAULT_ATTRIBUTION,
      now: new Date("2026-08-12T14:31:00Z"),
      logger: SILENT_LOGGER,
    });

    expect(commitSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceAsOf: new Date("2026-08-11T23:59:59.999Z"),
      }),
    );
  });

  it("is idempotent in the sense that re-running produces the same rows", async () => {
    const first = fakeDao();
    const second = fakeDao();
    const parts = [[HEADER, ROW].join("\n")];

    await runNorthbeamIngest({
      dao: first.dao,
      client: fakeClient(parts),
      window,
      attribution: NORTHBEAM_DEFAULT_ATTRIBUTION,
      now: new Date("2026-08-12T00:00:00Z"),
      logger: SILENT_LOGGER,
    });
    await runNorthbeamIngest({
      dao: second.dao,
      client: fakeClient(parts),
      window,
      attribution: NORTHBEAM_DEFAULT_ATTRIBUTION,
      now: new Date("2026-08-13T00:00:00Z"),
      logger: SILENT_LOGGER,
    });

    expect(second.committed[0]).toEqual(first.committed[0]);
  });
});

describe("runNorthbeamIngestWithDefaults", () => {
  it("sends a prod URL on the dev command to the prod wrapper by name", async () => {
    const started: string[] = [];
    const { dao, committed } = fakeDao({
      startRun: async () => {
        started.push("run-1");
        return { id: "run-1" };
      },
    });

    await expect(
      runNorthbeamIngestWithDefaults({
        dao,
        client: fakeClient([[HEADER, ROW].join("\n")]),
        window: { since: "2026-08-11", until: "2026-08-11" },
        databaseUrl: PROD_URL,
        target: "dev",
        unattended: false,
        isTty: false,
        prompt: async () => "",
        now: new Date("2026-08-12T00:00:00Z"),
        logger: SILENT_LOGGER,
      }),
    ).rejects.toThrow(/pnpm northbeam:ingest:prod/);

    expect(started).toEqual([]);
    expect(committed).toEqual([]);
  });
});

describe("resolveNorthbeamSourceAsOf", () => {
  it("floors the horizon at now for a window that has not finished", () => {
    // Only reachable by hand, with an explicit `--until` of today or later.
    const now = new Date("2026-08-12T09:00:00Z");
    expect(
      resolveNorthbeamSourceAsOf(
        { since: "2026-08-12", until: "2026-08-12" },
        now,
      ),
    ).toEqual(now);
  });
});

describe("ingest defaults", () => {
  it("re-fetches a trailing window because Northbeam restates recent days", () => {
    expect(NORTHBEAM_REFETCH_DAYS).toBeGreaterThan(1);
  });

  it("pins the canonical attribution tuple", () => {
    expect(NORTHBEAM_DEFAULT_ATTRIBUTION).toEqual({
      model: "northbeam_custom",
      windowDays: 7,
      accountingMode: "accrual",
    });
  });
});
