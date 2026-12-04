/**
 * Pins the provisioning request bodies.
 *
 * These are the highest-consequence strings in the provisioning path; the
 * 2026-07-31 provisioning run exercised them all live. `injection_location`
 * and `networking.allowed_hosts` together are what keep a bearer token out of
 * request bodies and off every host but one, so a silent regression there
 * widens secret exposure. The environment body is the only layer that decides
 * what the sandbox may reach at all.
 */

import { describe, expect, it } from "vitest";

import {
  AnthropicManagedAgentsClient,
  warnUnknownListKeys,
  credentialRequestBody,
  deploymentRequestBody,
  environmentRequestBody,
} from "./anthropic-client";
import { dailyBriefingAgent } from "./daily-briefing";
import { SANDBOX_ALLOWED_HOSTS } from "./delivery-config";
import { describePausedReason } from "./provisioning-plan";

describe("environmentRequestBody", () => {
  it("locks the sandbox to an explicit host list", () => {
    expect(environmentRequestBody(SANDBOX_ALLOWED_HOSTS, "growth")).toEqual({
      name: "growth",
      config: {
        type: "cloud",
        networking: {
          type: "limited",
          allowed_hosts: [...SANDBOX_ALLOWED_HOSTS],
          allow_mcp_servers: false,
          allow_package_managers: false,
        },
      },
    });
  });

  it("omits name on update, where absent fields are preserved", () => {
    // Sending a name would be harmless but sending `undefined` would not be;
    // the key must be absent entirely.
    const body = environmentRequestBody(["example.com"]);
    expect(Object.hasOwn(body, "name")).toBe(false);
  });

  it("never opens package managers or MCP servers", () => {
    // Both default to false server-side, but they are stated explicitly so a
    // default change upstream cannot silently widen egress.
    const config = environmentRequestBody(["example.com"])["config"];
    expect(config).toMatchObject({
      networking: { allow_mcp_servers: false, allow_package_managers: false },
    });
  });
});

describe("credentialRequestBody", () => {
  const body = credentialRequestBody({
    displayName: "token (managed agents)",
    secretName: "SLACK_BOT_TOKEN",
    secretValue: "xoxb-not-a-real-token",
    allowedHosts: ["slack.com"],
  });
  it("injects into headers only, never request bodies", () => {
    // A request body is assembled from content the agent is working with, so
    // body substitution is a wider exposure surface than these agents need.
    expect(body).toMatchObject({
      auth: { injection_location: { header: true } },
    });
  });

  it("scopes the secret to a single host", () => {
    expect(body).toMatchObject({
      auth: { networking: { type: "limited", allowed_hosts: ["slack.com"] } },
    });
  });

  it("sends the value under the write-only field name", () => {
    expect(body).toMatchObject({
      auth: {
        type: "environment_variable",
        secret_name: "SLACK_BOT_TOKEN",
        secret_value: "xoxb-not-a-real-token",
      },
    });
  });
});

describe("deploymentRequestBody", () => {
  const body = deploymentRequestBody({
    name: dailyBriefingAgent.name,
    agentId: "agent_123",
    environmentId: "env_123",
    vaultIds: ["vlt_123"],
    kickoffMessage: dailyBriefingAgent.schedule.kickoffMessage,
    cronExpression: dailyBriefingAgent.schedule.cronExpression,
    timezone: dailyBriefingAgent.schedule.timezone,
  });

  it("sends the cron schedule the definition records", () => {
    expect(body["schedule"]).toEqual({
      type: "cron",
      expression: dailyBriefingAgent.schedule.cronExpression,
      timezone: dailyBriefingAgent.schedule.timezone,
    });
  });

  it("carries exactly one initial user message", () => {
    // At least one initial event is required, or the session has nothing to do.
    expect(body["initial_events"]).toEqual([
      {
        type: "user.message",
        content: [
          { type: "text", text: dailyBriefingAgent.schedule.kickoffMessage },
        ],
      },
    ]);
  });

  it("binds the deployment to an environment and the vault", () => {
    expect(body["environment_id"]).toBe("env_123");
    expect(body["vault_ids"]).toEqual(["vlt_123"]);
    expect(body["agent"]).toBe("agent_123");
  });
});

describe("describePausedReason", () => {
  it("treats a manual pause as safe to unpause", () => {
    expect(describePausedReason({ type: "manual" })).toBeNull();
    expect(describePausedReason(null)).toBeNull();
  });

  it("surfaces an auto-pause so --activate refuses to re-arm it", () => {
    // An unrecoverable session-creation error auto-pauses the deployment and
    // mirrors the failed run's error type. Unpausing blind re-arms a schedule
    // that is known to be broken.
    expect(
      describePausedReason({
        type: "error",
        error: {
          type: "environment_archived_error",
          message: "environment `env_01abc` is archived",
        },
      }),
    ).toBe("environment_archived_error: environment `env_01abc` is archived");
  });

  it("reports an unrecognized shape rather than assuming it is manual", () => {
    expect(describePausedReason({ type: "something_new" })).toBe(
      "something_new",
    );
  });
});

describe("request URLs", () => {
  // Asserts the URLs actually requested, not the exported constants. A previous
  // revision pinned the constants and still shipped a stray `?limit=100` on the
  // create call, on the untested apply path.
  async function capture(
    call: (client: AnthropicManagedAgentsClient) => Promise<unknown>,
  ): Promise<string[]> {
    const urls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input: string | URL | Request) => {
      urls.push(typeof input === "string" ? input : String(input));
      // Superset stub: one body that satisfies every provisioning response
      // schema, since these tests assert URLs rather than parsing.
      const stub = JSON.stringify({
        data: [],
        id: "x",
        name: "n",
        status: "paused",
        display_name: "d",
        auth: { type: "environment_variable", secret_name: "S" },
      });
      return new Response(stub, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      await call(new AnthropicManagedAgentsClient("test-key"));
    } finally {
      globalThis.fetch = original;
    }
    return urls;
  }

  it("creates a deployment without any query parameters", async () => {
    const urls = await capture((client) =>
      client.createDeployment({
        name: "n",
        agentId: "agent_1",
        environmentId: "env_1",
        vaultIds: ["vlt_1"],
        kickoffMessage: "go",
        cronExpression: "0 15 * * *",
        timezone: "Etc/UTC",
      }),
    );
    expect(urls).toEqual(["https://api.anthropic.com/v1/deployments"]);
  });

  it("lists deployments with an explicit page limit", async () => {
    const urls = await capture((client) => client.listDeployments());
    expect(urls).toEqual([
      "https://api.anthropic.com/v1/deployments?limit=100",
    ]);
  });

  it("sends no beta query parameter on any lifecycle call", async () => {
    // The anthropic-beta header is the documented gate; `beta` is not an
    // accepted query parameter on these endpoints.
    const urls = [
      ...(await capture((client) => client.pauseDeployment("depl_1"))),
      ...(await capture((client) => client.unpauseDeployment("depl_1"))),
      ...(await capture((client) => client.runDeployment("depl_1"))),
      ...(await capture((client) => client.createVault("v"))),
      ...(await capture((client) => client.createEnvironment("e", ["h.com"]))),
    ];
    expect(urls).toEqual([
      "https://api.anthropic.com/v1/deployments/depl_1/pause",
      "https://api.anthropic.com/v1/deployments/depl_1/unpause",
      "https://api.anthropic.com/v1/deployments/depl_1/run",
      "https://api.anthropic.com/v1/vaults",
      "https://api.anthropic.com/v1/environments",
    ]);
    for (const url of urls) {
      expect(url).not.toContain("beta=true");
    }
  });

  it("updates an environment at its own path", async () => {
    const urls = await capture((client) =>
      client.updateEnvironment("env_1", ["h.com"]),
    );
    expect(urls).toEqual(["https://api.anthropic.com/v1/environments/env_1"]);
  });
});

describe("warnUnknownListKeys", () => {
  it("stays quiet on the documented shape", () => {
    const messages: string[] = [];
    warnUnknownListKeys({ data: [], next_page: null }, "vaults", (m) =>
      messages.push(m),
    );
    expect(messages).toEqual([]);
  });

  it("names an unrecognized key so a silent no-op guard is visible", () => {
    // If the cursor is called something else, assertSinglePage protects
    // nothing and reconciliation could run against a partial list.
    const messages: string[] = [];
    warnUnknownListKeys(
      { data: [], has_more: true, next_cursor: "abc" },
      "vaults",
      (m) => messages.push(m),
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("has_more, next_cursor");
    expect(messages[0]).toContain("not protecting this list");
  });
});
