import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createAgentToolsEndpointClient } from "./analytics-mcp/endpoint-client";
import { createAnalyticsMcpServer } from "./analytics-mcp/server";

async function main(): Promise<void> {
  const endpointClient = createAgentToolsEndpointClient();
  const server = createAnalyticsMcpServer(endpointClient);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

void main().catch(() => {
  process.stderr.write(
    "growth-team-analytics MCP server could not start; check its documented environment\n",
  );
  process.exitCode = 1;
});
