import { describe, expect, it } from "vitest";

import {
  AgentToolsRequestError,
  createAgentToolsEndpointClient,
} from "./endpoint-client";

describe("createAgentToolsEndpointClient", () => {
  it("fails closed without the dedicated Codex token", () => {
    expect(() =>
      createAgentToolsEndpointClient({
        baseUrl: "http://127.0.0.1:5173",
        token: "",
      }),
    ).toThrowError(
      new AgentToolsRequestError(
        "AGENT_TOOLS_TOKEN_CODEX is required for the analytics MCP adapter",
      ),
    );
  });

  it("rejects bearer-token transport over non-loopback HTTP", () => {
    expect(() =>
      createAgentToolsEndpointClient({
        baseUrl: "http://analytics.example.invalid",
        token: "test-token",
      }),
    ).toThrow(/must use HTTPS unless it targets loopback/iu);
  });

  it("rejects base URLs that could hide credentials", () => {
    expect(() =>
      createAgentToolsEndpointClient({
        baseUrl: "https://user:password@example.invalid",
        token: "test-token",
      }),
    ).toThrow(/must not contain credentials/iu);
  });
});
