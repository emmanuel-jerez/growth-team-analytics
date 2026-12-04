import { describe, expect, it } from "vitest";

import { firstKickoffText, toLiveDeployment } from "./drift-audit";
import type { DeploymentResource } from "./anthropic-client";

/**
 * The predecessor to this audit was a `tmp/` shell probe that read
 * `schedule.cron` and printed `cron=None` for healthy schedules, because the
 * API returns `{type: "cron", expression: …}`. These assertions exist so the
 * field mapping is pinned by something that fails loudly instead of by a
 * plausible-looking `None` nobody questioned.
 */
const resource: DeploymentResource = {
  id: "depl_01MOCK0000000000000020",
  name: "growth-data-health-watchdog",
  status: "active",
  agent: { id: "agent_01MOCK0000000000000001", version: 6 },
  initial_events: [
    {
      type: "user.message",
      content: [{ type: "text", text: "Run today's data-health check." }],
    },
  ],
  schedule: {
    type: "cron",
    expression: "0 15 * * *",
    timezone: "Etc/UTC",
    upcoming_runs_at: ["2026-08-12T15:00:00Z"],
  },
};

describe("toLiveDeployment", () => {
  it("reads the schedule from `expression`, not `cron`", () => {
    expect(toLiveDeployment(resource).cronExpression).toBe("0 15 * * *");
    expect(toLiveDeployment(resource).timezone).toBe("Etc/UTC");
  });

  it("carries the pinned agent version as a string", () => {
    const live = toLiveDeployment(resource);

    expect(live.agentVersion).toBe("6");
    expect(live.agentId).toBe("agent_01MOCK0000000000000001");
  });

  it("preserves an oversized version that arrived as a decimal string", () => {
    // The client parses unsafe integers out of the raw source text to avoid
    // rounding. Coercing with Number() here would undo that.
    const live = toLiveDeployment({
      ...resource,
      agent: { id: "agent_x", version: "1755000000000000001" },
    });

    expect(live.agentVersion).toBe("1755000000000000001");
  });

  it("degrades to null when the pinned agent arrives in an unrecognized shape", () => {
    // The client carries `agent` as `unknown` so a beta-API shape change
    // cannot throw out of the schema `--pause` shares. That only helps if the
    // narrowing here degrades instead of throwing too.
    const live = toLiveDeployment({
      ...resource,
      agent: "agent_01ABC",
    });

    expect(live.agentId).toBeNull();
    expect(live.agentVersion).toBeNull();
  });

  it("degrades to null when the version is not an integer", () => {
    const live = toLiveDeployment({
      ...resource,
      agent: { id: "agent_x", version: { major: 6 } },
    });

    expect(live.agentVersion).toBeNull();
    expect(live.agentId).toBeNull();
  });

  it("reports absent fields as null rather than inventing a match", () => {
    const live = toLiveDeployment({
      id: "depl_x",
      name: "growth-daily-briefing",
      status: "paused",
    });

    expect(live.agentVersion).toBeNull();
    expect(live.agentId).toBeNull();
    expect(live.cronExpression).toBeNull();
    expect(live.timezone).toBeNull();
    expect(live.kickoffMessage).toBeNull();
  });
});

describe("firstKickoffText", () => {
  it("extracts the kickoff text block", () => {
    expect(firstKickoffText(resource.initial_events)).toBe(
      "Run today's data-health check.",
    );
  });

  it("skips events that carry no text block", () => {
    expect(
      firstKickoffText([
        { type: "user.message", content: [] },
        {
          type: "user.message",
          content: [{ type: "text", text: "the real kickoff" }],
        },
      ]),
    ).toBe("the real kickoff");
  });

  it("returns null when there is nothing to compare", () => {
    expect(firstKickoffText(undefined)).toBeNull();
    expect(firstKickoffText(null)).toBeNull();
    expect(firstKickoffText([])).toBeNull();
    expect(firstKickoffText([{ type: "user.message" }])).toBeNull();
  });

  it("returns null for an unrecognized shape instead of throwing", () => {
    // The live projection was confirmed on 2026-08-12 to echo the shape the
    // create request sends, so an unrecognized shape now means the beta API
    // changed under us rather than an unknown. Either way an unreadable
    // kickoff must be a reported finding, never a crash or a claimed match.
    expect(firstKickoffText({ turns: ["hello"] })).toBeNull();
    expect(firstKickoffText("Run today's check.")).toBeNull();
    expect(firstKickoffText([{ content: "not an array" }])).toBeNull();
  });
});
