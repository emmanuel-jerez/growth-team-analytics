import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { AgentToolsEndpointClient } from "./endpoint-client";
import { AgentToolsRequestError } from "./endpoint-client";
import {
  attributionGridInputSchema,
  attributionGridOutputSchema,
  channelTargetsInputSchema,
  channelTargetsOutputSchema,
  dailySummaryInputSchema,
  dailySummaryOutputSchema,
  ingestHealthInputSchema,
  ingestHealthOutputSchema,
  type AttributionGridData,
  type ChannelTargetsData,
  type DailySummaryData,
  type IngestHealthData,
} from "./schemas";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const ANALYTICS_MCP_TOOL_NAMES = [
  "daily_summary",
  "attribution_grid",
  "channel_targets",
  "ingest_health",
] as const;

export function createAnalyticsMcpServer(
  endpointClient: AgentToolsEndpointClient,
): McpServer {
  const server = new McpServer({
    name: "growth-team-analytics",
    version: "1.0.0",
  });

  server.registerTool(
    "daily_summary",
    {
      title: "Daily summary",
      description:
        "Read per-day ad spend, Amazon revenue, contribution margin, and MER plus window totals. Spend and MER are the dashboard's reconciled values over the basis named by spendScope.label, each carrying reported/resolved/unknown availability; null means unknown, never zero. A day with isPending true is inside Amazon's ~72h restatement window and may still be revised. Window totals pair revenue and spend over the same dates, so totals.mer is not totalAmazonRevenue / totalAdSpend. USD; inclusive UTC dates; maximum 92 days. The days array is sparse, so check ingest_health before treating it as complete.",
      inputSchema: dailySummaryInputSchema,
      outputSchema: dailySummaryOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ since, until }) => {
      try {
        const data = await endpointClient.get<DailySummaryData>(
          "/api/agent-tools/daily-summary",
          toSearchParams({ since, until }),
          dailySummaryOutputSchema.shape.data,
        );
        const summary = `${String(data.days.length)} daily-summary rows for ${data.since} through ${data.until}; currency ${data.currency}; spend basis ${data.spendScope.label} over ${String(data.totals.spendCoveredDays)} covered days.`;
        return toolSuccess(summary, data);
      } catch (error: unknown) {
        return toolFailure(error);
      }
    },
  );

  server.registerTool(
    "attribution_grid",
    {
      title: "Attribution grid",
      description:
        "Read BRB-inclusive revenue, ad spend, click-throughs, purchases, and computed ROAS at channel/country/product grain. USD; inclusive UTC dates; maximum 92 days and 200 cells. Narrow filters when truncated.",
      inputSchema: attributionGridInputSchema,
      outputSchema: attributionGridOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ since, until, channel, country, product }) => {
      try {
        const data = await endpointClient.get<AttributionGridData>(
          "/api/agent-tools/attribution-grid",
          toSearchParams({ since, until, channel, country, product }),
          attributionGridOutputSchema.shape.data,
        );
        const summary = `${String(data.cells.length)} attribution cells for ${data.since} through ${data.until}; currency ${data.currency}; truncated=${String(data.truncated)}.`;
        return toolSuccess(summary, data);
      } catch (error: unknown) {
        return toolFailure(error);
      }
    },
  );

  server.registerTool(
    "channel_targets",
    {
      title: "Channel targets",
      description:
        "Read effective ROAS targets and the NULL-product fallback resolution for an optional channel/country/product cell. Date is UTC and defaults to today. Product requires both channel and country.",
      inputSchema: channelTargetsInputSchema,
      outputSchema: channelTargetsOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ channel, country, product, date }) => {
      try {
        const data = await endpointClient.get<ChannelTargetsData>(
          "/api/agent-tools/channel-targets",
          toSearchParams({ channel, country, product, date }),
          channelTargetsOutputSchema.shape.data,
        );
        const summary = `${String(data.targets.length)} effective channel-target rows as of ${data.asOfDate}; resolved=${String(data.resolved !== null)}.`;
        return toolSuccess(summary, data);
      } catch (error: unknown) {
        return toolFailure(error);
      }
    },
  );

  server.registerTool(
    "ingest_health",
    {
      title: "Ingest health",
      description:
        "Read bounded ingest-run, Meta token, and Meta URL-spend coverage health. Lookback defaults to 7 days and is capped at 30. Use before narrating analytics completeness.",
      inputSchema: ingestHealthInputSchema,
      outputSchema: ingestHealthOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ days }) => {
      try {
        const data = await endpointClient.get<IngestHealthData>(
          "/api/agent-tools/ingest-health",
          toSearchParams({ days }),
          ingestHealthOutputSchema.shape.data,
        );
        const coverageAsOf = data.metaUrlSpendCoverage.asOf ?? "unavailable";
        const summary = `${String(data.latestRunsBySource.length)} sources and ${String(data.problemRuns.length)} problem runs in ${String(data.lookbackDays)} days; Meta token ${data.metaToken.status}; coverage as of ${coverageAsOf}.`;
        return toolSuccess(summary, data);
      } catch (error: unknown) {
        return toolFailure(error);
      }
    },
  );

  return server;
}

function toSearchParams(
  values: Readonly<Record<string, string | number | undefined>>,
): URLSearchParams {
  const searchParams = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) searchParams.set(name, String(value));
  }
  return searchParams;
}

function toolSuccess<T extends object>(
  summary: string,
  data: T,
): {
  content: [{ type: "text"; text: string }];
  structuredContent: { summary: string; data: T };
} {
  return {
    content: [{ type: "text", text: summary }],
    structuredContent: { summary, data },
  };
}

function toolFailure(error: unknown): {
  content: [{ type: "text"; text: string }];
  isError: true;
} {
  const message =
    error instanceof AgentToolsRequestError
      ? error.publicMessage
      : "analytics adapter failed without exposing diagnostics";
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}
