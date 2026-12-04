import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ANALYTICS_MCP_TOOL_NAMES } from "./server";

const TEST_TOKEN = "local-mcp-test-token";
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const dailySummaryData = {
  since: "2026-07-01",
  until: "2026-07-02",
  currency: "USD",
  spendScope: {
    label: "mapped Meta/USA ad spend",
    pairs: [{ channelSlug: "meta", countryCode: "USA" }],
  },
  days: [
    {
      date: "2026-07-01",
      totalAdSpend: 100,
      totalAdSpendAvailability: "resolved",
      totalAmazonRevenue: 350,
      mer: 3.5,
      merAvailability: "resolved",
      contributionMargin: 120,
      notes: null,
      isPending: false,
    },
  ],
  totals: {
    totalAdSpend: 100,
    totalAmazonRevenue: 350,
    contributionMargin: 120,
    mer: 3.5,
    amazonRevenueWithResolvedSpend: 350,
    spendCoveredDays: 1,
  },
} as const;

const attributionGridData = {
  since: "2026-07-01",
  until: "2026-07-02",
  currency: "USD",
  cells: [
    {
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "neck_cream",
      adSpend: 50,
      revenueWithBrb: 125,
      clickThroughs: 20,
      purchases: 4,
      roas: 2.5,
    },
  ],
  truncated: false,
} as const;

const channelTargetsData = {
  asOfDate: "2026-07-02",
  targets: [
    {
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: null,
      effectiveFrom: "2026-01-01",
      roasTarget: 2,
      notes: "fallback",
    },
  ],
  resolved: {
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    roasTarget: 2,
    effectiveFrom: "2026-01-01",
    matchedProductSlug: null,
  },
} as const;

const ingestHealthData = {
  lookbackDays: 7,
  latestRunsBySource: [
    {
      source: "amazon_spapi",
      status: "success",
      windowStart: "2026-07-01",
      windowEnd: "2026-07-01",
      startedAt: "2026-07-02T01:00:00.000Z",
      finishedAt: "2026-07-02T01:02:00.000Z",
      rowsWritten: 1,
      errorMessage: null,
    },
  ],
  problemRuns: [],
  metaToken: { status: "valid", expiresInSeconds: 86_400 },
  metaUrlSpendCoverage: {
    asOf: "2026-07-02T01:03:00.000Z",
    byMatchStatus: [{ matchStatus: "matched", rows: 2, adSpend: 50 }],
  },
} as const;

const responseDataByPath = new Map<string, unknown>([
  ["/api/agent-tools/daily-summary", dailySummaryData],
  ["/api/agent-tools/attribution-grid", attributionGridData],
  ["/api/agent-tools/channel-targets", channelTargetsData],
  ["/api/agent-tools/ingest-health", ingestHealthData],
]);

interface RecordedRequest {
  authorization: string | undefined;
  method: string | undefined;
  url: string | undefined;
}

describe("analytics MCP stdio adapter", () => {
  const requests: RecordedRequest[] = [];
  let baseUrl = "";
  let client: Client;
  let transport: StdioClientTransport;
  let rejectAuthorization = false;
  let sendOversizedResponse = false;
  const httpServer = createServer(
    (request: IncomingMessage, response: ServerResponse): void => {
      requests.push({
        authorization: request.headers.authorization,
        method: request.method,
        url: request.url,
      });

      if (rejectAuthorization) {
        writeJson(response, 401, { success: false, error: "unauthorized" });
        return;
      }
      if (request.headers.authorization !== `Bearer ${TEST_TOKEN}`) {
        writeJson(response, 401, { success: false, error: "unauthorized" });
        return;
      }

      const requestUrl = new URL(request.url ?? "/", baseUrl);
      const data = responseDataByPath.get(requestUrl.pathname);
      if (data === undefined) {
        writeJson(response, 404, { success: false, error: "not found" });
        return;
      }
      if (sendOversizedResponse) {
        sendOversizedResponse = false;
        writeJson(response, 200, {
          success: true,
          data: { padding: "x".repeat(300_000) },
        });
        return;
      }
      writeJson(response, 200, { success: true, data });
    },
  );

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = httpServer.address();
    if (address === null || typeof address === "string") {
      throw new Error("test HTTP server has no TCP address");
    }
    baseUrl = `http://127.0.0.1:${String(address.port)}`;

    transport = new StdioClientTransport({
      command: "pnpm",
      args: ["mcp:analytics"],
      cwd: repoRoot,
      env: {
        AGENT_TOOLS_BASE_URL: baseUrl,
        AGENT_TOOLS_TOKEN_CODEX: TEST_TOKEN,
      },
      stderr: "pipe",
    });
    client = new Client({ name: "analytics-mcp-test", version: "1.0.0" });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => {
        if (error === undefined) resolve();
        else reject(error);
      });
    });
  });

  it("discovers only the explicit read-only allowlist", async () => {
    const result = await client.listTools();

    expect(result.tools.map((tool) => tool.name)).toEqual(
      ANALYTICS_MCP_TOOL_NAMES,
    );
    for (const tool of result.tools) {
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
    }
  });

  it("keeps all four endpoint responses identical in structured MCP data", async () => {
    const cases = [
      {
        name: "daily_summary",
        arguments: { since: "2026-07-01", until: "2026-07-02" },
        data: dailySummaryData,
      },
      {
        name: "attribution_grid",
        arguments: {
          since: "2026-07-01",
          until: "2026-07-02",
          channel: "meta",
          country: "USA",
          product: "neck_cream",
        },
        data: attributionGridData,
      },
      {
        name: "channel_targets",
        arguments: {
          channel: "meta",
          country: "USA",
          product: "neck_cream",
          date: "2026-07-02",
        },
        data: channelTargetsData,
      },
      {
        name: "ingest_health",
        arguments: { days: 7 },
        data: ingestHealthData,
      },
    ] as const;

    for (const testCase of cases) {
      const result = await client.callTool(
        {
          name: testCase.name,
          arguments: testCase.arguments,
        },
        CallToolResultSchema,
      );

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        data: testCase.data,
      });
      expect(result.content).toEqual(
        expect.arrayContaining([expect.objectContaining({ type: "text" })]),
      );
    }

    expect(requests.slice(-4)).toEqual([
      {
        method: "GET",
        authorization: `Bearer ${TEST_TOKEN}`,
        url: "/api/agent-tools/daily-summary?since=2026-07-01&until=2026-07-02",
      },
      {
        method: "GET",
        authorization: `Bearer ${TEST_TOKEN}`,
        url: "/api/agent-tools/attribution-grid?since=2026-07-01&until=2026-07-02&channel=meta&country=USA&product=neck_cream",
      },
      {
        method: "GET",
        authorization: `Bearer ${TEST_TOKEN}`,
        url: "/api/agent-tools/channel-targets?channel=meta&country=USA&product=neck_cream&date=2026-07-02",
      },
      {
        method: "GET",
        authorization: `Bearer ${TEST_TOKEN}`,
        url: "/api/agent-tools/ingest-health?days=7",
      },
    ]);
  });

  it("exercises the RR-03 similar-safe authenticated bounded fixture", async () => {
    const result = await client.callTool(
      {
        name: "daily_summary",
        arguments: { since: "2026-07-01", until: "2026-07-02" },
      },
      CallToolResultSchema,
    );

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ data: dailySummaryData });
  });

  it("exercises the RR-03 violating unbounded fixture and rejects it", async () => {
    sendOversizedResponse = true;

    const result = await client.callTool(
      {
        name: "daily_summary",
        arguments: { since: "2026-07-01", until: "2026-07-02" },
      },
      CallToolResultSchema,
    );

    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      {
        type: "text",
        text: "analytics endpoint response exceeded the adapter bound",
      },
    ]);
  });

  it("keeps authentication failures bounded and secret-free", async () => {
    rejectAuthorization = true;

    const result = await client.callTool(
      {
        name: "ingest_health",
        arguments: { days: 7 },
      },
      CallToolResultSchema,
    );

    rejectAuthorization = false;
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      {
        type: "text",
        text: "analytics endpoint returned 401: unauthorized",
      },
    ]);
    expect(JSON.stringify(result)).not.toContain(TEST_TOKEN);
  });

  it("exposes no representative write method", async () => {
    const result = await client.callTool(
      {
        name: "write_daily_summary",
        arguments: { date: "2026-07-01", totalAdSpend: 0 },
      },
      CallToolResultSchema,
    );

    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      {
        type: "text",
        text: "MCP error -32602: Tool write_daily_summary not found",
      },
    ]);
  });
});

function writeJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  const encoded = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(encoded),
  });
  response.end(encoded);
}
