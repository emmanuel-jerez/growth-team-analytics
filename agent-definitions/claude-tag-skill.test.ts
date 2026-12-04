/**
 * Guardrail for the Claude Tag ad-hoc Q&A skill
 * (`claude-tag-analytics-skill.md`, plan: Claude agents initiative, MR 4).
 *
 * The skill is loaded into a Claude Tag Access bundle as domain instructions,
 * so it is prose that a human maintains — but the endpoint paths, range caps,
 * and base URL it quotes are contracts owned by code elsewhere. These
 * assertions tie the load-bearing literals back to their source of truth so a
 * cap bump or a host change fails here instead of silently teaching Claude Tag
 * a stale fact. Only exact literals are asserted, never prose or layout.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ATTRIBUTION_GRID_MAX_DAYS } from "~/lib/agent-tools/attribution-grid.server";
import { DAILY_SUMMARY_MAX_DAYS } from "~/lib/agent-tools/daily-summary.server";
import {
  INGEST_HEALTH_DEFAULT_LOOKBACK_DAYS,
  INGEST_HEALTH_MAX_LOOKBACK_DAYS,
} from "~/lib/agent-tools/ingest-health.server";
import { SPEND_RECONCILIATION_SCOPE_LABEL } from "~/lib/attribution/daily-spend-reconciliation";

import { AGENT_TOOLS_BASE_URL } from "./delivery-config";

const SKILL_PATH = fileURLToPath(
  new URL("./claude-tag-analytics-skill.md", import.meta.url),
);
const skill: string = readFileSync(SKILL_PATH, "utf8");

/**
 * A phrase can wrap across lines in the Markdown source (prettier reflows it),
 * so match the words with `\s+` between them rather than a single space. The
 * words themselves are matched literally.
 */
function wrapped(phrase: string): RegExp {
  const escaped = phrase
    .trim()
    .split(/\s+/u)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
    .join("\\s+");
  return new RegExp(escaped, "u");
}

describe("claude-tag analytics skill", () => {
  it("points at the production base URL, not a placeholder", () => {
    expect(skill).toContain(AGENT_TOOLS_BASE_URL);
    // Claude Tag calls the registered API directly; a shell-style placeholder
    // would read as an instruction to build a URL from an env var it lacks.
    expect(skill).not.toContain("$AGENT_TOOLS_BASE_URL");
  });

  it("names all four read-only endpoints", () => {
    for (const endpoint of [
      "daily-summary",
      "attribution-grid",
      "channel-targets",
      "ingest-health",
    ]) {
      expect(skill).toContain(endpoint);
    }
  });

  it("quotes the range caps the endpoints actually enforce", () => {
    // Both range-bounded endpoints share the same cap; the skill states it once
    // per endpoint, so it must equal both constants.
    expect(DAILY_SUMMARY_MAX_DAYS).toBe(ATTRIBUTION_GRID_MAX_DAYS);
    expect(skill).toMatch(
      wrapped(`at most **${DAILY_SUMMARY_MAX_DAYS} days**`),
    );
  });

  it("quotes the ingest-health lookback default and maximum", () => {
    expect(skill).toMatch(
      wrapped(`default **${INGEST_HEALTH_DEFAULT_LOOKBACK_DAYS}**`),
    );
    expect(skill).toMatch(
      wrapped(`max **${INGEST_HEALTH_MAX_LOOKBACK_DAYS}**`),
    );
  });

  it("teaches the country vocabulary that avoids a 400", () => {
    expect(skill).toMatch(wrapped("`CAN`, never `CANADA`"));
  });

  it("does not teach token or header handling", () => {
    // The Access bundle connection injects the bearer credential at egress; the
    // skill must never mention a token, an Authorization header, or a real
    // Slack token, so it can neither leak one nor tell Claude Tag to forge one.
    expect(skill).not.toMatch(/Authorization|Bearer|xoxb-|AGENT_TOOLS_TOKEN/u);
  });

  it("states its read-only, single-channel contract", () => {
    expect(skill).toMatch(wrapped("You never write"));
    expect(skill).toContain("read-only");
  });

  it("preserves the zero-ROAS and window-MER caveats that keep answers honest", () => {
    expect(skill).toMatch(wrapped('`roas: 0` means "no Attribution signal"'));
    expect(skill).toMatch(wrapped("never the average of per-day MER"));
  });

  it("labels daily-summary spend and efficiency with the scope the endpoint returns", () => {
    // The endpoint derives this label from SPEND_RECONCILIATION_SCOPE, so a
    // widened scope fails here until the skill stops saying Meta/USA.
    expect(SPEND_RECONCILIATION_SCOPE_LABEL).toBe("mapped Meta/USA ad spend");
    expect(skill).toMatch(wrapped("**mapped Meta/USA ad spend**"));
    expect(skill).toMatch(
      wrapped("**Amazon revenue ÷ mapped Meta/USA spend** value"),
    );
    expect(skill).toContain("spendScope.label");
    // The superseded contract told Claude Tag the endpoint was not
    // dashboard-equivalent; leaving any of it in would be a live lie.
    expect(skill).not.toMatch(
      wrapped("API does not yet expose the reconciled dashboard figure"),
    );
    expect(skill).not.toMatch(
      wrapped("does not yet apply that reconciliation"),
    );
  });

  it("teaches the availability vocabulary and the matched-dates window totals", () => {
    for (const availability of ["`reported`", "`resolved`", "`unknown`"]) {
      expect(skill).toContain(availability);
    }
    expect(skill).toMatch(wrapped("never as zero"));
    expect(skill).toContain("totals.spendCoveredDays");
    expect(skill).toMatch(wrapped("not `totalAmazonRevenue / totalAdSpend`"));
  });

  it("teaches the restatement window so a pending day is not stated as final", () => {
    expect(skill).toContain("`isPending: true`");
    expect(skill).toMatch(wrapped("newest returned day normally does"));
    expect(skill).toMatch(wrapped("Read the field rather than assuming"));
  });
});
