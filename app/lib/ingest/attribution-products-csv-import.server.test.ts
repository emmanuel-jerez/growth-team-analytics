import { describe, expect, it } from "vitest";

import {
  parseAttributionProductsCsvImportCliArgs,
  runAttributionProductsCsvImport,
  runAttributionProductsCsvImportWithDefaults,
} from "./attribution-products-csv-import.server";
import {
  AttributionProductsCsvImportError,
  type AttributionProductsCsvImportDao,
  type CommitAttributionProductsCsvImportSuccessInput,
} from "./attribution-products-csv-import.types";
import type {
  CommitIngestRunFailureInput,
  StartIngestRunInput,
} from "./ingest-lifecycle.types";

const RUN_ID = "00000000-0000-0000-0000-000000000078";
const CLI_INPUT = {
  filePath: "/tmp/arm-cream.csv",
  advertiserName: "Beauty Co. (CSV import)",
  campaignId: "Arm Cream Meta",
  sourceFileName: "arm-cream.csv",
  window: { since: "2026-04-01", until: "2026-07-30" },
};
const CSV = [
  "Date,Product,SKU/ASIN,Total DPV,Total ATC,Total Purchases,Total Product Sales",
  "2026-04-01,Cream,B000000001,10,4,2,$19.99",
].join("\n");
const PROD_HOSTS = ["prod.example.invalid"] as const;
const PROD_DATABASE_URL = "postgres://user:pass@prod.example.invalid/db";

interface RecordingDao extends AttributionProductsCsvImportDao {
  startCalls: StartIngestRunInput[];
  successCalls: CommitAttributionProductsCsvImportSuccessInput[];
  failureCalls: CommitIngestRunFailureInput[];
}

function createRecordingDao(
  commitSuccess: (
    input: CommitAttributionProductsCsvImportSuccessInput,
  ) => Promise<{ rowsWritten: number }> = async (input) => ({
    rowsWritten: input.rows.length,
  }),
): RecordingDao {
  const startCalls: StartIngestRunInput[] = [];
  const successCalls: CommitAttributionProductsCsvImportSuccessInput[] = [];
  const failureCalls: CommitIngestRunFailureInput[] = [];
  return {
    startCalls,
    successCalls,
    failureCalls,
    async startRun(input) {
      startCalls.push(input);
      return { id: RUN_ID };
    },
    async commitSuccess(input) {
      successCalls.push(input);
      return commitSuccess(input);
    },
    async commitFailure(input) {
      failureCalls.push(input);
    },
  };
}

describe("Attribution PRODUCTS CSV import", () => {
  it("records one dedicated ingest run and commits validated CSV rows", async () => {
    const dao = createRecordingDao();
    const result = await runAttributionProductsCsvImportWithDefaults({
      cliInput: CLI_INPUT,
      databaseUrl: "postgres://user:pass@dev.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: async () => {
        throw new Error("prompt should not be called for dev");
      },
      readCsv: async () => CSV,
      dao,
      logger: { log: () => {}, warn: () => {} },
    });

    expect(result).toEqual({
      ingestRunId: RUN_ID,
      status: "succeeded",
      rowsWritten: 1,
      duplicatesCollapsed: 0,
      window: CLI_INPUT.window,
    });
    expect(dao.startCalls).toEqual([
      {
        source: "amazon_attribution_products_csv",
        windowStart: "2026-04-01",
        windowEnd: "2026-07-30",
      },
    ]);
    expect(dao.successCalls[0]).toMatchObject({
      runId: RUN_ID,
      context: {
        advertiserName: "Beauty Co. (CSV import)",
        campaignId: "Arm Cream Meta",
      },
      rows: [
        expect.objectContaining({
          unitsSold: null,
          totalProductSales: "19.99",
        }),
      ],
    });
  });

  it("records a failed audit row when the transactional replacement rejects", async () => {
    const dao = createRecordingDao(async () => {
      throw new Error("atomic batch rejected");
    });
    await expect(
      runAttributionProductsCsvImport({
        context: CLI_INPUT,
        window: CLI_INPUT.window,
        rows: [],
        duplicatesCollapsed: 0,
        dao,
        logger: { log: () => {}, warn: () => {} },
      }),
    ).rejects.toBeInstanceOf(AttributionProductsCsvImportError);
    expect(dao.failureCalls[0]?.errorMessage).toContain(
      "atomic batch rejected",
    );
  });

  it("rejects source rows outside the declared report window before starting a run", async () => {
    const dao = createRecordingDao();
    await expect(
      runAttributionProductsCsvImportWithDefaults({
        cliInput: {
          ...CLI_INPUT,
          window: { since: "2026-04-02", until: "2026-07-30" },
        },
        databaseUrl: "postgres://user:pass@dev.example.invalid/db",
        target: "dev",
        unattended: false,
        isTty: false,
        prompt: async () => "",
        readCsv: async () => CSV,
        dao,
      }),
    ).rejects.toThrow(/outside declared window/);
    expect(dao.startCalls).toEqual([]);
  });

  it("rejects a header-only report before starting an audit run", async () => {
    const dao = createRecordingDao();
    await expect(
      runAttributionProductsCsvImportWithDefaults({
        cliInput: CLI_INPUT,
        databaseUrl: "postgres://user:pass@dev.example.invalid/db",
        target: "dev",
        unattended: false,
        isTty: false,
        prompt: async () => "",
        readCsv: async () =>
          "Date,Product,SKU/ASIN,Total DPV,Total ATC,Total Purchases,Total Product Sales\n",
        dao,
      }),
    ).rejects.toThrow(/must contain at least one product row/);
    expect(dao.startCalls).toEqual([]);
  });

  it("reports the observed dates next to the declared window before the confirmation gate", async () => {
    const logs: string[] = [];
    await runAttributionProductsCsvImportWithDefaults({
      cliInput: CLI_INPUT,
      databaseUrl: "postgres://user:pass@dev.example.invalid/db",
      target: "dev",
      unattended: false,
      isTty: false,
      prompt: async () => "",
      readCsv: async () =>
        [
          "Date,Product,SKU/ASIN,Total DPV,Total ATC,Total Purchases,Total Product Sales",
          "2026-04-05,Cream,B000000001,10,4,2,$19.99",
          "2026-04-01,Cream,B000000002,10,4,2,$19.99",
        ].join("\n"),
      dao: createRecordingDao(),
      logger: {
        log: (message: string) => {
          logs.push(message);
        },
        warn: () => {},
      },
    });

    expect(logs[0]).toContain(
      "window=2026-04-01..2026-07-30 observedDates=2026-04-01..2026-04-05",
    );
  });

  it("refuses an unattended production import because this importer has no cron path", async () => {
    const dao = createRecordingDao();
    let csvReads = 0;
    await expect(
      runAttributionProductsCsvImportWithDefaults({
        cliInput: CLI_INPUT,
        databaseUrl: PROD_DATABASE_URL,
        target: "prod",
        unattended: true,
        isTty: false,
        prompt: async () => {
          throw new Error("prompt should not be called");
        },
        readCsv: async () => {
          csvReads += 1;
          return CSV;
        },
        dao,
        prodHosts: PROD_HOSTS,
      }),
    ).rejects.toThrow(/INGEST_PROD_UNATTENDED is set/);
    expect(csvReads).toBe(0);
    expect(dao.startCalls).toEqual([]);
    expect(dao.successCalls).toEqual([]);
  });

  it("refuses a non-TTY production import so `WRITE PROD` can never be skipped", async () => {
    const dao = createRecordingDao();
    await expect(
      runAttributionProductsCsvImportWithDefaults({
        cliInput: CLI_INPUT,
        databaseUrl: PROD_DATABASE_URL,
        target: "prod",
        unattended: false,
        isTty: false,
        prompt: async () => {
          throw new Error("prompt should not be called");
        },
        readCsv: async () => CSV,
        dao,
        prodHosts: PROD_HOSTS,
      }),
    ).rejects.toThrow(/stdin is not a TTY/);
    expect(dao.startCalls).toEqual([]);
    expect(dao.successCalls).toEqual([]);
  });

  it("requires the exact typed confirmation before a production write", async () => {
    const dao = createRecordingDao();
    await expect(
      runAttributionProductsCsvImportWithDefaults({
        cliInput: CLI_INPUT,
        databaseUrl: PROD_DATABASE_URL,
        target: "prod",
        unattended: false,
        isTty: true,
        prompt: async () => "write prod",
        readCsv: async () => CSV,
        dao,
        prodHosts: PROD_HOSTS,
        logger: { log: () => {}, warn: () => {} },
      }),
    ).rejects.toThrow(/expected typed confirmation/);
    expect(dao.startCalls).toEqual([]);
    expect(dao.successCalls).toEqual([]);
  });
});

describe("Attribution PRODUCTS CSV import CLI", () => {
  it("requires the bounded report window and exact import identity", () => {
    expect(
      parseAttributionProductsCsvImportCliArgs([
        "--file",
        "/tmp/arm-cream.csv",
        "--advertiser-name",
        "Beauty Co. (CSV import)",
        "--campaign-id",
        "Arm Cream Meta",
        "--since",
        "2026-04-01",
        "--until",
        "2026-07-30",
      ]),
    ).toEqual(CLI_INPUT);
    expect(() =>
      parseAttributionProductsCsvImportCliArgs([
        "--file",
        "/tmp/arm-cream.csv",
      ]),
    ).toThrow(/--advertiser-name requires a non-empty value/);
    expect(() =>
      parseAttributionProductsCsvImportCliArgs([
        "--file",
        "/tmp/arm-cream.csv",
        "--advertiser-name",
        "Beauty Co.",
        "--campaign-id",
        "Arm Cream Meta",
        "--since",
        "2026-04-01",
        "--until",
        "2026-07-30",
        "--unexpected",
        "value",
      ]),
    ).toThrow(/Expected --file/);
  });

  it("namespaces a plain advertiser label to prevent collisions with API campaigns", () => {
    expect(
      parseAttributionProductsCsvImportCliArgs([
        "--file",
        "/tmp/arm-cream.csv",
        "--advertiser-name",
        "Beauty Co.",
        "--campaign-id",
        "Arm Cream Meta",
        "--since",
        "2026-04-01",
        "--until",
        "2026-07-30",
      ]),
    ).toMatchObject({ advertiserName: "Beauty Co. (CSV import)" });
  });
});
