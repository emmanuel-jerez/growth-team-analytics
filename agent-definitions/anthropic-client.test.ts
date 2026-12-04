import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AnthropicManagedAgentsClient,
  definitionToRequestBody,
  parseJsonLossless,
  updateRequestBody,
} from "./anthropic-client";
import { dailyBriefingAgent } from "./daily-briefing";
import { managedAgentDefinitions } from "./index";

describe("definitionToRequestBody", () => {
  it("sends exactly the synced fields and never the schedule", () => {
    for (const definition of managedAgentDefinitions) {
      const body = definitionToRequestBody(definition);
      expect(Object.keys(body).sort()).toEqual([
        "description",
        "model",
        "name",
        "system",
        "tools",
      ]);
      // The schedule must never reach the API from sync — activation is the
      // go-live MR's isolated step.
      const wire = JSON.stringify(body);
      expect(wire).not.toContain("cronExpression");
      expect(wire).not.toContain("kickoffMessage");
    }
  });

  it("sends the model config so the pinned effort reaches the API", () => {
    // Effort only applies when it is on the agent object itself, so it has
    // to survive into the create/update body rather than only the diff.
    expect(definitionToRequestBody(dailyBriefingAgent)["model"]).toEqual({
      id: "claude-opus-5",
      effort: "high",
    });
  });
});

describe("updateRequestBody", () => {
  it("serializes the optimistic lock as a raw JSON number at full precision", () => {
    const body = updateRequestBody(dailyBriefingAgent, "1772585501101368014");
    expect(JSON.stringify(body)).toContain('"version":1772585501101368014');
  });

  it("rejects a version that is not a decimal integer string", () => {
    expect(() => updateRequestBody(dailyBriefingAgent, "3.5")).toThrowError(
      /decimal integer/,
    );
  });
});

describe("parseJsonLossless", () => {
  it("captures unsafe integers as decimal strings and leaves the rest alone", () => {
    const parsed = parseJsonLossless(
      '{"version":1772585501101368014,"count":3,"rate":1.5,"name":"a"}',
    );
    expect(parsed).toEqual({
      version: "1772585501101368014",
      count: 3,
      rate: 1.5,
      name: "a",
    });
  });
});

interface RecordedRequest {
  url: string;
  method: string | undefined;
}

function stubFetchPages(pages: string[]): RecordedRequest[] {
  const requests: RecordedRequest[] = [];
  let call = 0;
  vi.stubGlobal(
    "fetch",
    (url: string | URL, init?: { method?: string }): Promise<Response> => {
      requests.push({ url: String(url), method: init?.method });
      const page = pages[call];
      call += 1;
      if (page === undefined) {
        throw new Error("fetch called more times than stubbed pages");
      }
      return Promise.resolve(new Response(page, { status: 200 }));
    },
  );
  return requests;
}

function makeRemoteAgentJson(
  index: number,
  model: string = '"claude-opus-4-8"',
): string {
  return `{"id":"agent_${index}","version":1772585501101368014,"name":"agent-${index}","description":"","model":${model},"system":"","tools":[]}`;
}

function pageJson(
  agentsJson: string[],
  nextPage: string | null | undefined,
): string {
  const nextPageField =
    nextPage === undefined
      ? ""
      : `,"next_page":${nextPage === null ? "null" : `"${nextPage}"`}`;
  return `{"data":[${agentsJson.join(",")}]${nextPageField}}`;
}

describe("AnthropicManagedAgentsClient.listAgents", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows next_page cursors, aggregates pages, and keeps version precision", async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) =>
      makeRemoteAgentJson(i),
    );
    const requests = stubFetchPages([
      pageJson(fullPage, "cursor-2"),
      pageJson([makeRemoteAgentJson(100)], null),
    ]);

    const client = new AnthropicManagedAgentsClient("test-key");
    const agents = await client.listAgents();

    expect(agents).toHaveLength(101);
    expect(agents[0]?.version).toBe("1772585501101368014");
    expect(requests).toHaveLength(2);
    expect(requests[1]?.url).toContain("page=cursor-2");
  });

  it("fails loudly on a full page without a next_page field", async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) =>
      makeRemoteAgentJson(i),
    );
    stubFetchPages([pageJson(fullPage, undefined)]);

    const client = new AnthropicManagedAgentsClient("test-key");
    await expect(client.listAgents()).rejects.toThrowError(
      /pagination contract/,
    );
  });

  it("treats a short page without a next_page field as the final page", async () => {
    // Live-API behavior (verified 2026-07-23): the final/short page omits
    // the field entirely; an empty workspace returns just {"data": []}.
    stubFetchPages([pageJson([makeRemoteAgentJson(0)], undefined)]);

    const client = new AnthropicManagedAgentsClient("test-key");
    const agents = await client.listAgents();
    expect(agents).toHaveLength(1);
  });

  it("handles an empty workspace", async () => {
    stubFetchPages(['{"data":[]}']);

    const client = new AnthropicManagedAgentsClient("test-key");
    const agents = await client.listAgents();
    expect(agents).toHaveLength(0);
  });

  it("treats an object model carrying only id as the bare model string", async () => {
    stubFetchPages([
      pageJson([makeRemoteAgentJson(0, '{"id":"claude-opus-4-8"}')], null),
    ]);

    const client = new AnthropicManagedAgentsClient("test-key");
    const agents = await client.listAgents();
    expect(agents[0]?.model).toBe("claude-opus-4-8");
  });

  it("strips server-default model fields (speed standard, effort xhigh)", async () => {
    // Live-API echo shape (verified 2026-07-23) for an agent created with a
    // bare model string.
    stubFetchPages([
      pageJson(
        [
          makeRemoteAgentJson(
            0,
            '{"id":"claude-opus-4-8","speed":"standard","effort":{"type":"xhigh"}}',
          ),
        ],
        null,
      ),
    ]);

    const client = new AnthropicManagedAgentsClient("test-key");
    const agents = await client.listAgents();
    expect(agents[0]?.model).toBe("claude-opus-4-8");
  });

  it("keeps extra model config (e.g. speed) visible to the diff", async () => {
    stubFetchPages([
      pageJson(
        [makeRemoteAgentJson(0, '{"id":"claude-opus-4-8","speed":"fast"}')],
        null,
      ),
    ]);

    const client = new AnthropicManagedAgentsClient("test-key");
    const agents = await client.listAgents();
    // Must not normalize to the bare id: a speed drift has to compare
    // unequal to the definition's model string so the plan repairs it.
    expect(agents[0]?.model).not.toBe("claude-opus-4-8");
    expect(agents[0]?.model).toContain("fast");
  });
});

describe("AnthropicManagedAgentsClient.listDeployments", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * `agent` and `initial_events` are carried as `unknown` on purpose. This
   * schema is shared with the lifecycle commands, so a beta API that changes
   * either shape must not be able to take out `--pause` — the reversible kill
   * switch, and the first thing anyone reaches for in an incident. The drift
   * audit narrows them at the point of use instead.
   */
  it("parses a deployment whose agent and kickoff arrive in unexpected shapes", async () => {
    stubFetchPages([
      `{"data":[{"id":"depl_1","name":"growth-daily-briefing","status":"active","agent":"agent_01ABC","initial_events":{"turns":[]},"schedule":{"type":"cron","expression":"30 15 * * *","timezone":"Etc/UTC"}}]}`,
    ]);

    const client = new AnthropicManagedAgentsClient("test-key");
    const deployments = await client.listDeployments();

    expect(deployments).toHaveLength(1);
    expect(deployments[0]?.status).toBe("active");
    expect(deployments[0]?.schedule?.expression).toBe("30 15 * * *");
  });

  it("still fails loudly when a deployment has no name to reconcile by", async () => {
    // Unlike the two fields above, `name` stays strict: a name-less record
    // would be read as "does not exist" and planned as a create.
    stubFetchPages([`{"data":[{"id":"depl_1","status":"active"}]}`]);

    const client = new AnthropicManagedAgentsClient("test-key");
    await expect(client.listDeployments()).rejects.toThrow();
  });
});
