import { describe, expect, it, vi } from "vitest";
import {
  NorthbeamApiError,
  NorthbeamDeadlineError,
  NorthbeamExportFailedError,
  awaitNorthbeamExport,
  buildExportRequestBody,
  createNorthbeamExport,
  downloadNorthbeamCsvParts,
  resolveNorthbeamEnv,
} from "./northbeam-client.server";
import type {
  NorthbeamRuntime,
  ResolvedNorthbeamEnv,
} from "./northbeam-client.types";

const ENV: ResolvedNorthbeamEnv = {
  baseUrl: "https://api.northbeam.test",
  apiKey: "test-key",
  dataClientId: "test-client",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function runtimeOf(responses: Array<Response | (() => Response)>): {
  runtime: NorthbeamRuntime;
  calls: Array<{ url: string; init?: RequestInit }>;
} {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let index = 0;
  const runtime: NorthbeamRuntime = {
    fetch: async (url, init) => {
      calls.push({ url: String(url), ...(init === undefined ? {} : { init }) });
      const next = responses[index];
      index += 1;
      if (next === undefined) throw new Error("unexpected extra fetch");
      return typeof next === "function" ? next() : next;
    },
    sleep: async () => {},
  };
  return { runtime, calls };
}

describe("resolveNorthbeamEnv", () => {
  it("requires both auth values", () => {
    expect(() => resolveNorthbeamEnv({ NORTHBEAM_API_KEY: "k" })).toThrow(
      /NORTHBEAM_DATA_CLIENT_ID/,
    );
  });

  it("never puts the key in the error message", () => {
    let message = "";
    try {
      resolveNorthbeamEnv({ NORTHBEAM_API_KEY: "super-secret-value" });
    } catch (error: unknown) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toContain("super-secret-value");
  });
});

describe("buildExportRequestBody", () => {
  const body = buildExportRequestBody({
    since: "2026-08-01",
    until: "2026-08-03",
    attribution: {
      model: "northbeam_custom",
      windowDays: 7,
      accountingMode: "accrual",
    },
    metricIds: ["spend", "revAttributed"],
  });

  it("requests DATE aggregation so the CSV carries a per-day column", () => {
    // Without this the whole window collapses into one undated row per ad.
    expect(body["options"]).toMatchObject({
      export_aggregation: "DATE",
      include_ids: true,
    });
  });

  it("requests ad level with an inclusive fixed period", () => {
    expect(body["level"]).toBe("ad");
    expect(body["period_type"]).toBe("FIXED");
    expect(body["period_options"]).toEqual({
      period_starting_at: "2026-08-01T00:00:00Z",
      period_ending_at: "2026-08-03T23:59:59Z",
    });
  });

  it("builds a legal single-day window", () => {
    // Northbeam rejects a period whose end is not strictly after its start,
    // so `since === until` must not collapse to midnight-to-midnight.
    const oneDay = buildExportRequestBody({
      since: "2026-08-12",
      until: "2026-08-12",
      attribution: {
        model: "northbeam_custom",
        windowDays: 7,
        accountingMode: "accrual",
      },
      metricIds: ["spend"],
    });

    expect(oneDay["period_options"]).toEqual({
      period_starting_at: "2026-08-12T00:00:00Z",
      period_ending_at: "2026-08-12T23:59:59Z",
    });
  });

  it("sends metrics as id objects and the attribution tuple as arrays", () => {
    expect(body["metrics"]).toEqual([{ id: "spend" }, { id: "revAttributed" }]);
    expect(body["attribution_options"]).toEqual({
      attribution_models: ["northbeam_custom"],
      attribution_windows: ["7"],
      accounting_modes: ["accrual"],
    });
  });
});

describe("createNorthbeamExport", () => {
  it("sends both auth headers and returns the export id", async () => {
    const { runtime, calls } = runtimeOf([jsonResponse({ id: "exp-1" }, 201)]);

    const id = await createNorthbeamExport(
      ENV,
      {
        since: "2026-08-01",
        until: "2026-08-01",
        attribution: {
          model: "northbeam_custom",
          windowDays: 7,
          accountingMode: "accrual",
        },
        metricIds: ["spend"],
      },
      { runtime },
    );

    expect(id).toBe("exp-1");
    expect(calls[0]?.init?.headers).toMatchObject({
      authorization: "test-key",
      "data-client-id": "test-client",
    });
  });

  it("retries once on 429 then succeeds", async () => {
    const { runtime, calls } = runtimeOf([
      new Response("slow down", { status: 429 }),
      jsonResponse({ id: "exp-2" }, 201),
    ]);

    const id = await createNorthbeamExport(
      ENV,
      {
        since: "2026-08-01",
        until: "2026-08-01",
        attribution: {
          model: "northbeam_custom",
          windowDays: 7,
          accountingMode: "accrual",
        },
        metricIds: ["spend"],
      },
      { runtime },
    );

    expect(id).toBe("exp-2");
    expect(calls).toHaveLength(2);
  });

  it("retries a 5xx, because an unattended run has nobody to re-run it", async () => {
    const { runtime, calls } = runtimeOf([
      new Response("bad gateway", { status: 502 }),
      jsonResponse({ id: "exp-3" }, 201),
    ]);

    const id = await createNorthbeamExport(
      ENV,
      {
        since: "2026-08-01",
        until: "2026-08-01",
        attribution: {
          model: "northbeam_custom",
          windowDays: 7,
          accountingMode: "accrual",
        },
        metricIds: ["spend"],
      },
      { runtime },
    );

    expect(id).toBe("exp-3");
    expect(calls).toHaveLength(2);
  });

  it("retries a network-level failure", async () => {
    const { runtime, calls } = runtimeOf([
      () => {
        throw new TypeError("fetch failed");
      },
      jsonResponse({ id: "exp-4" }, 201),
    ]);

    const id = await createNorthbeamExport(
      ENV,
      {
        since: "2026-08-01",
        until: "2026-08-01",
        attribution: {
          model: "northbeam_custom",
          windowDays: 7,
          accountingMode: "accrual",
        },
        metricIds: ["spend"],
      },
      { runtime },
    );

    expect(id).toBe("exp-4");
    expect(calls).toHaveLength(2);
  });

  it("gives up after a bounded number of transient failures", async () => {
    const { runtime, calls } = runtimeOf(
      Array.from(
        { length: 4 },
        () => new Response("unavailable", { status: 503 }),
      ),
    );

    await expect(
      createNorthbeamExport(
        ENV,
        {
          since: "2026-08-01",
          until: "2026-08-01",
          attribution: {
            model: "northbeam_custom",
            windowDays: 7,
            accountingMode: "accrual",
          },
          metricIds: ["spend"],
        },
        { runtime },
      ),
    ).rejects.toBeInstanceOf(NorthbeamApiError);
    expect(calls).toHaveLength(4);
  });

  it("throws a typed error on a non-retryable failure", async () => {
    const { runtime } = runtimeOf([new Response("nope", { status: 403 })]);

    await expect(
      createNorthbeamExport(
        ENV,
        {
          since: "2026-08-01",
          until: "2026-08-01",
          attribution: {
            model: "northbeam_custom",
            windowDays: 7,
            accountingMode: "accrual",
          },
          metricIds: ["spend"],
        },
        { runtime },
      ),
    ).rejects.toBeInstanceOf(NorthbeamApiError);
  });

  it("surfaces the validation body so a 422 says what was wrong", async () => {
    const { runtime } = runtimeOf([
      new Response(
        JSON.stringify({
          error: [
            {
              loc: ["period_options", "period_ending_at"],
              msg: '"period_ending_at" must be after "period_starting_at"',
            },
          ],
        }),
        { status: 422 },
      ),
    ]);

    await expect(
      createNorthbeamExport(
        ENV,
        {
          since: "2026-08-01",
          until: "2026-08-01",
          attribution: {
            model: "northbeam_custom",
            windowDays: 7,
            accountingMode: "accrual",
          },
          metricIds: ["spend"],
        },
        { runtime },
      ),
    ).rejects.toThrow(/must be after/);
  });
});

describe("awaitNorthbeamExport", () => {
  it("polls past PENDING and returns every shard URL", async () => {
    const { runtime } = runtimeOf([
      jsonResponse({ status: "PENDING" }),
      jsonResponse({
        status: "SUCCESS",
        result: ["https://storage.test/a.csv", "https://storage.test/b.csv"],
      }),
    ]);

    const result = await awaitNorthbeamExport(ENV, "exp-1", {
      runtime,
      pollIntervalMs: 0,
    });

    // Reading only the first shard would silently drop rows.
    expect(result.downloadUrls).toHaveLength(2);
  });

  it("fails when the export reports ERROR", async () => {
    const { runtime } = runtimeOf([jsonResponse({ status: "ERROR" })]);

    await expect(
      awaitNorthbeamExport(ENV, "exp-1", { runtime, pollIntervalMs: 0 }),
    ).rejects.toBeInstanceOf(NorthbeamExportFailedError);
  });

  it("fails rather than writing nothing when SUCCESS carries no URLs", async () => {
    const { runtime } = runtimeOf([
      jsonResponse({ status: "SUCCESS", result: [] }),
    ]);

    await expect(
      awaitNorthbeamExport(ENV, "exp-1", { runtime, pollIntervalMs: 0 }),
    ).rejects.toThrow(/no CSV download URLs/);
  });

  it("gives up after maxPolls instead of spinning forever", async () => {
    const { runtime } = runtimeOf([
      jsonResponse({ status: "PENDING" }),
      jsonResponse({ status: "PENDING" }),
    ]);

    await expect(
      awaitNorthbeamExport(ENV, "exp-1", {
        runtime,
        pollIntervalMs: 0,
        maxPolls: 2,
      }),
    ).rejects.toThrow(/did not finish within 2 polls/);
  });
});

describe("downloadNorthbeamCsvParts", () => {
  it("downloads each shard in order without sending our auth headers", async () => {
    const { runtime, calls } = runtimeOf([
      new Response("csv-a"),
      new Response("csv-b"),
    ]);

    const parts = await downloadNorthbeamCsvParts(
      {
        exportId: "exp-1",
        downloadUrls: [
          "https://storage.test/a.csv",
          "https://storage.test/b.csv",
        ],
      },
      { runtime },
    );

    expect(parts).toEqual(["csv-a", "csv-b"]);
    // Pre-signed URLs carry their own credentials in the query string.
    expect(calls[0]?.init?.headers).toBeUndefined();
  });

  it("throws when a shard download fails", async () => {
    const { runtime } = runtimeOf([new Response("gone", { status: 404 })]);

    await expect(
      downloadNorthbeamCsvParts(
        { exportId: "exp-1", downloadUrls: ["https://storage.test/a.csv"] },
        { runtime },
      ),
    ).rejects.toBeInstanceOf(NorthbeamApiError);
  });

  it("retries a transient shard download rather than failing the run", async () => {
    // The download is the last step of a run that has already paid for an
    // export; losing it to one bad response would throw the whole night away.
    const { runtime, calls } = runtimeOf([
      new Response("try later", { status: 503 }),
      new Response("csv-a"),
    ]);

    const parts = await downloadNorthbeamCsvParts(
      { exportId: "exp-1", downloadUrls: ["https://storage.test/a.csv"] },
      { runtime },
    );

    expect(parts).toEqual(["csv-a"]);
    expect(calls).toHaveLength(2);
  });
});

describe("deadline handling", () => {
  it("refuses to start a request past the deadline", async () => {
    const runtime: NorthbeamRuntime = {
      fetch: vi.fn(),
      sleep: async () => {},
      now: () => 5_000,
    };

    await expect(
      awaitNorthbeamExport(ENV, "exp-1", {
        runtime,
        pollIntervalMs: 0,
        deadlineAtMs: 1_000,
      }),
    ).rejects.toThrow(/deadline exceeded/);
    expect(runtime.fetch).not.toHaveBeenCalled();
  });

  it("does not spend the remaining budget retrying past the deadline", async () => {
    // An aborted request looks like any other network failure from here, so
    // running out of time has its own class rather than being retried three
    // more times against a clock that has already stopped.
    const fetchSpy = vi.fn(() => {
      throw new TypeError("fetch failed");
    });
    let clock = 0;
    const runtime: NorthbeamRuntime = {
      fetch: fetchSpy,
      sleep: async () => {
        clock += 10_000;
      },
      now: () => clock,
    };

    await expect(
      downloadNorthbeamCsvParts(
        { exportId: "exp-1", downloadUrls: ["https://storage.test/a.csv"] },
        { runtime, deadlineAtMs: 6_000 },
      ),
    ).rejects.toBeInstanceOf(NorthbeamDeadlineError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
