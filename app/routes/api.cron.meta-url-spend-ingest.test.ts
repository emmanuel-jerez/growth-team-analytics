import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMetaUrlMatchedSpendIngestWithDefaults } from "~/lib/ingest/meta-url-matched-spend.server";
import type { RunMetaUrlMatchedSpendIngestResult } from "~/lib/ingest/meta-url-matched-spend.types";
import { loader } from "./api.cron.meta-url-spend-ingest";
import type {
  CronMetaUrlSpendIngestFailure,
  CronMetaUrlSpendIngestResponse,
  CronMetaUrlSpendIngestSuccess,
} from "./api.cron.meta-url-spend-ingest.types";

import { runMappingTriage } from "~/lib/mapping-triage/mapping-triage.server";
import {
  observeIngestRecovery,
  reportIngestFailure,
} from "~/lib/operational-alerts/operational-alerts.server";

vi.mock("~/lib/ingest/meta-url-matched-spend.server", () => ({
  runMetaUrlMatchedSpendIngestWithDefaults: vi.fn(),
}));

vi.mock("~/lib/operational-alerts/operational-alerts.server", () => ({
  observeIngestRecovery: vi.fn(),
  reportIngestFailure: vi.fn(),
}));

vi.mock("~/lib/mapping-triage/mapping-triage.server", () => ({
  runMappingTriage: vi.fn(),
}));

const runMock = vi.mocked(runMetaUrlMatchedSpendIngestWithDefaults);
const reportIngestFailureMock = vi.mocked(reportIngestFailure);
const observeIngestRecoveryMock = vi.mocked(observeIngestRecovery);
const runMappingTriageMock = vi.mocked(runMappingTriage);
const VALID_SECRET = "test-cron-secret";

function makeArgs(headers: Record<string, string> = {}): {
  request: Request;
} {
  return {
    request: new Request(
      "https://example.invalid/api/cron/meta-url-spend-ingest",
      { headers },
    ),
  };
}

async function readBody(
  response: Response,
): Promise<CronMetaUrlSpendIngestResponse> {
  const json: unknown = await response.json();
  if (!isCronResponse(json)) {
    throw new Error(`unexpected response body: ${JSON.stringify(json)}`);
  }
  return json;
}

function isCronResponse(
  value: unknown,
): value is CronMetaUrlSpendIngestResponse {
  if (typeof value !== "object" || value === null) return false;
  if (!("ok" in value)) return false;
  const ok: unknown = value.ok;
  return ok === true || ok === false;
}

function assertSuccess(
  body: CronMetaUrlSpendIngestResponse,
): asserts body is CronMetaUrlSpendIngestSuccess {
  if (!body.ok) throw new Error(`expected success body, got ${body.error}`);
}

function assertFailure(
  body: CronMetaUrlSpendIngestResponse,
): asserts body is CronMetaUrlSpendIngestFailure {
  if (body.ok) throw new Error("expected failure body");
}

describe("api.cron.meta-url-spend-ingest loader", () => {
  const originalSecret = process.env["CRON_SECRET"];

  beforeEach(() => {
    runMock.mockReset();
    reportIngestFailureMock.mockReset();
    observeIngestRecoveryMock.mockReset();
    runMappingTriageMock.mockReset();
    runMock.mockImplementation(async () => {
      throw new Error(
        "runMetaUrlMatchedSpendIngestWithDefaults not stubbed for this test",
      );
    });
    process.env["CRON_SECRET"] = VALID_SECRET;
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env["CRON_SECRET"];
    } else {
      process.env["CRON_SECRET"] = originalSecret;
    }
  });

  it("returns 401 when CRON_SECRET is unset and never invokes ingest", async () => {
    delete process.env["CRON_SECRET"];

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("CRON_SECRET not configured");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the Authorization header is missing", async () => {
    const response = await loader(makeArgs());

    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("unauthorized");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the Authorization header carries the wrong token", async () => {
    const response = await loader(
      makeArgs({ authorization: "Bearer wrong-token" }),
    );

    expect(response.status).toBe(401);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("unauthorized");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("returns 200 with the ingest result when authorized", async () => {
    const fakeResult: RunMetaUrlMatchedSpendIngestResult = {
      ingestRunId: "00000000-0000-0000-0000-000000000def",
      status: "succeeded",
      rowsWritten: 4,
      adGroupRowsWritten: 3,
      staleAdGroupCleanupTargets: 1,
      coverageDiagnosticsWritten: 8,
      stats: {
        adsRead: 10,
        spendBearingAds: 8,
        matchedAds: 4,
        unmappedSpendBearingAds: 2,
        ambiguousSpendBearingAds: 2,
        adGroupMatchedAds: 3,
        adGroupUnmappedSpendBearingAds: 3,
        adGroupAmbiguousSpendBearingAds: 2,
        creativeCacheHits: 0,
        creativeCacheMisses: 0,
        creativeUpstreamCalls: 0,
        creativeRetries: 0,
        unresolvedCreativeAds: 0,
      },
      window: { since: "2026-05-23", until: "2026-05-29" },
    };
    runMock.mockResolvedValueOnce(fakeResult);

    const response = await loader(
      makeArgs({
        authorization: `Bearer ${VALID_SECRET}`,
        "x-vercel-cron": "1",
      }),
    );

    expect(response.status).toBe(200);
    const body = await readBody(response);
    assertSuccess(body);
    expect(body).toEqual<CronMetaUrlSpendIngestSuccess>({
      ok: true,
      ingestRunId: fakeResult.ingestRunId,
      rowsWritten: fakeResult.rowsWritten,
      adGroupRowsWritten: fakeResult.adGroupRowsWritten,
      staleAdGroupCleanupTargets: fakeResult.staleAdGroupCleanupTargets,
      coverageDiagnosticsWritten: fakeResult.coverageDiagnosticsWritten,
      coverageAlert: {
        status: "warning",
        totalWarningCount: 9,
        warnings: [
          {
            code: "unmapped_urls",
            severity: "critical",
            title: "Unmapped spend",
            message:
              "Spend-bearing Meta ads were skipped because no destination URL product mapping matched.",
            count: 2,
          },
          {
            code: "ambiguous_urls",
            severity: "critical",
            title: "Ambiguous product mapping",
            message:
              "Spend-bearing Meta ads were skipped because their destination URLs matched multiple product mappings.",
            count: 2,
          },
          {
            code: "product_mapped_only_urls",
            severity: "warning",
            title: "Product-only coverage",
            message:
              "Spend-bearing Meta ads matched product mappings but did not match an ad-group bucket for Attribution joins.",
            count: 3,
          },
          {
            code: "ambiguous_ad_group_urls",
            severity: "warning",
            title: "Ambiguous ad-group mapping",
            message:
              "Spend-bearing Meta ads matched product mappings but matched multiple ad-group buckets.",
            count: 2,
          },
        ],
      },
      stats: fakeResult.stats,
      window: fakeResult.window,
    });
    expect(runMock).toHaveBeenCalledTimes(1);
    const call0 = runMock.mock.calls[0]?.[0];
    expect(call0?.unattended).toBe(true);
    expect(call0?.isTty).toBe(false);
    expect(call0?.target).toBeDefined();
    expect(observeIngestRecoveryMock).toHaveBeenCalledWith({
      source: "meta_ads",
      window: fakeResult.window,
    });
    expect(runMappingTriageMock).toHaveBeenCalledWith({
      runWindow: fakeResult.window,
      ingestRunId: fakeResult.ingestRunId,
    });
  });

  it("does not run mapping triage when the scheduled run fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    runMock.mockRejectedValueOnce(new Error("upstream refused the request"));

    await loader(makeArgs({ authorization: `Bearer ${VALID_SECRET}` }));

    expect(runMappingTriageMock).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("returns 500 with a generic error string when ingest rejects", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const rawMessage = "boom: sensitive meta url spend payload";
    runMock.mockRejectedValueOnce(new Error(rawMessage));

    const response = await loader(
      makeArgs({ authorization: `Bearer ${VALID_SECRET}` }),
    );

    expect(response.status).toBe(500);
    const body = await readBody(response);
    assertFailure(body);
    expect(body.error).toBe("meta url spend ingest failed");
    expect(body.error).not.toContain(rawMessage);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      `[cron/meta-url-spend-ingest] failed: ${rawMessage}`,
    );
    consoleErrorSpy.mockRestore();
  });

  it("raises an operational alert when the scheduled run fails", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const failure = new Error("upstream refused the request");
    runMock.mockRejectedValueOnce(failure);

    await loader(makeArgs({ authorization: `Bearer ${VALID_SECRET}` }));

    expect(reportIngestFailureMock).toHaveBeenCalledWith({
      source: "meta_ads",
      error: failure,
    });
    consoleErrorSpy.mockRestore();
  });
});
