/**
 * Guardrail tying the endpoint bounds quoted in the shared prompt fragment
 * to the constants the endpoints actually enforce, so bumping a cap in
 * `app/lib/agent-tools/` cannot silently leave the agents narrating stale
 * limits.
 */

import { describe, expect, it } from "vitest";

import { ATTRIBUTION_GRID_MAX_DAYS } from "~/lib/agent-tools/attribution-grid.server";
import { DAILY_SUMMARY_MAX_DAYS } from "~/lib/agent-tools/daily-summary.server";
import {
  FAILED_RUNS_RESPONSE_BOUND,
  INGEST_HEALTH_DEFAULT_LOOKBACK_DAYS,
  INGEST_HEALTH_MAX_LOOKBACK_DAYS,
} from "~/lib/agent-tools/ingest-health.server";
import {
  SPEND_RECONCILIATION_SCOPE_LABEL,
  SPEND_RECONCILIATION_SOURCE,
} from "~/lib/attribution/daily-spend-reconciliation";

import { AGENT_TOOLS_PROMPT_FRAGMENT } from "./agent-tools-prompt";
import { dataHealthWatchdogAgent } from "./data-health-watchdog";
import { dailyBriefingAgent } from "./daily-briefing";

describe("prompt-quoted endpoint bounds", () => {
  it("quotes the daily-summary and attribution-grid range caps", () => {
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain(
      `at most ${DAILY_SUMMARY_MAX_DAYS} days`,
    );
    // \s+ tolerates the fragment's line wrapping.
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toMatch(
      new RegExp(`also at\\s+most ${ATTRIBUTION_GRID_MAX_DAYS} days`),
    );
  });

  it("quotes the ingest-health lookback default and maximum", () => {
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain(
      `default ${INGEST_HEALTH_DEFAULT_LOOKBACK_DAYS}, max ${INGEST_HEALTH_MAX_LOOKBACK_DAYS}`,
    );
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain(
      `up to ${INGEST_HEALTH_MAX_LOOKBACK_DAYS}`,
    );
    expect(dataHealthWatchdogAgent.system).toContain(
      `up to ${INGEST_HEALTH_MAX_LOOKBACK_DAYS}`,
    );
    // The briefing widens the lookback to cover its whole reporting week, so
    // it quotes the same cap and must not be left behind when it moves.
    expect(dailyBriefingAgent.system).toContain(
      `up to ${INGEST_HEALTH_MAX_LOOKBACK_DAYS}`,
    );
  });

  it("quotes the problem-runs response bound", () => {
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain(
      `capped at the ${FAILED_RUNS_RESPONSE_BOUND} newest`,
    );
    // \s+ tolerates the fragment's line wrapping between number and noun.
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toMatch(
      new RegExp(`exactly ${FAILED_RUNS_RESPONSE_BOUND}\\s+entries`),
    );
  });

  it("teaches the expected partial spend-reconciliation exception", () => {
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toMatch(
      new RegExp(
        "partial runs except\\s+`" + SPEND_RECONCILIATION_SOURCE + "`",
      ),
    );
    expect(dataHealthWatchdogAgent.system).toContain(
      "Spend reconciliation is also not a scheduled source",
    );
  });

  it("quotes the resolved-spend scope label the endpoint actually returns", () => {
    // The label is derived from SPEND_RECONCILIATION_SCOPE, so widening the
    // scope changes it here and forces the prompts to stop saying Meta/USA.
    expect(SPEND_RECONCILIATION_SCOPE_LABEL).toBe("mapped Meta/USA ad spend");
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain(
      `\`${SPEND_RECONCILIATION_SCOPE_LABEL}\``,
    );
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain("spendScope.label");
  });

  it("teaches the reconciled daily-summary contract instead of withholding it", () => {
    // The old contract told agents the endpoint was not dashboard-equivalent.
    // Any survivor of that wording would now be a lie about live behaviour.
    for (const text of [
      AGENT_TOOLS_PROMPT_FRAGMENT,
      dailyBriefingAgent.system,
    ]) {
      expect(text).not.toContain(
        "API does not yet expose the reconciled dashboard figure",
      );
      expect(text).not.toContain("Dashboard efficiency: unavailable");
    }
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toMatch(
      /same reconciled values the dashboard\s+shows/u,
    );
    // Availability vocabulary and the null-is-not-zero rule.
    for (const availability of ["reported", "resolved", "unknown"]) {
      expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain(`\`${availability}\``);
    }
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toMatch(/never as\s+zero/u);
    // Matched-dates window totals: totals.mer is not revenue / spend.
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain("spendCoveredDays");
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toMatch(
      /deliberately \*\*not\*\*\s+`totalAmazonRevenue \/ totalAdSpend`/u,
    );
  });

  it("teaches the restatement window so a pending figure is not stated as final", () => {
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toContain("isPending: true");
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toMatch(
      /newest returned\s+day is normally pending/u,
    );
    // Never an absolute: after an outage the newest day can have settled.
    expect(AGENT_TOOLS_PROMPT_FRAGMENT).toMatch(
      /read the field, never assume it/u,
    );
    expect(dailyBriefingAgent.system).toContain("isPending: true");
  });

  it("anchors the briefing on the latest complete day, not yesterday", () => {
    expect(dailyBriefingAgent.system).toContain("latest complete day");
    expect(dailyBriefingAgent.system).toMatch(
      /expected to be \*\*two days old\*\*/u,
    );
    expect(dailyBriefingAgent.description).toContain("latest complete day");
    expect(dailyBriefingAgent.schedule?.kickoffMessage).toContain(
      "latest complete day",
    );
    expect(dailyBriefingAgent.schedule?.kickoffMessage).not.toContain(
      "yesterday (UTC)",
    );
    // No re-run mechanism exists, so the brief must never promise one.
    expect(dailyBriefingAgent.system).toMatch(
      /Never promise to\s+re-issue or re-run the brief/u,
    );
  });

  it("keeps the briefing's cadence and its prompt's account of that cadence in step", () => {
    // The agent keeps the name `growth-daily-briefing` — it identifies the live
    // deployment and the Sentry monitor — so the name cannot carry the cadence
    // and these two have to. A cron edit that leaves the prompt narrating the
    // old cadence produces a brief whose windows do not match how often it runs.
    expect(dailyBriefingAgent.schedule?.cronExpression).toMatch(
      /^\d+ \d+ \* \* \d$/u,
    );
    expect(dailyBriefingAgent.system).toContain("once a week");
    expect(dailyBriefingAgent.system).toContain("reporting week");
    expect(dailyBriefingAgent.description).toContain("Weekly");
    expect(dailyBriefingAgent.schedule?.kickoffMessage).toContain(
      "this week's",
    );
    // A weekly brief compares weeks. Day-over-day framing here would be a
    // leftover from the daily cadence, not a deliberate choice.
    expect(dailyBriefingAgent.system).not.toContain("day over day");
    expect(dailyBriefingAgent.system).not.toContain("day-over-baseline");
  });

  it("teaches the watchdog both structural expectations", () => {
    expect(dataHealthWatchdogAgent.system).toContain(
      "Structural expectations — these are not findings",
    );
    expect(dataHealthWatchdogAgent.system).toContain(
      "Nothing writes the stored `daily_summary` spend and MER columns",
    );
    expect(dataHealthWatchdogAgent.system).toContain(
      "window ends two days back in UTC",
    );
    expect(dataHealthWatchdogAgent.system).toMatch(
      /same ingest state must produce the same verdict tomorrow/u,
    );
    // The D-2 expectation must name an observable the watchdog actually has;
    // it never calls `daily-summary`.
    expect(dataHealthWatchdogAgent.system).toContain(
      "latest run in `latestRunsBySource`",
    );
  });

  it("keeps Meta URL-spend coverage a live watchdog signal despite the suppression", () => {
    // The suppression section and the step-2 checklist both talk about "spend
    // coverage". Unmapped Meta spend is the one coverage signal the watchdog
    // owns, so the exemption has to name it as still in scope, or an agent will
    // read "these are not findings" as covering it too.
    expect(dataHealthWatchdogAgent.system).toContain(
      "**Meta URL-spend coverage**",
    );
    expect(dataHealthWatchdogAgent.system).toContain("It does **not** touch");
    expect(dataHealthWatchdogAgent.system).toContain("metaUrlSpendCoverage");
    expect(dataHealthWatchdogAgent.system).toMatch(
      /a live signal you must still assess in\s+step 2/u,
    );
  });
});
