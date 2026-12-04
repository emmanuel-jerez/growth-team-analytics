/**
 * Guardrails for what the agents are actually told to do at delivery time.
 *
 * These assertions exist because the failure modes are silent. An agent told
 * to curl `$AGENT_TOOLS_BASE_URL` gets an unresolvable placeholder; an agent
 * that trusts Slack's HTTP status reports success on a rejected message; an
 * unmonitored agent told to check in would satisfy the briefing's monitor and
 * mask a dead briefing.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL } from "~/lib/attribution/daily-spend-reconciliation";

import { dailyBriefingAgent } from "./daily-briefing";
import { dataHealthWatchdogAgent } from "./data-health-watchdog";
import {
  AGENT_TOOLS_BASE_URL,
  AGENT_TOOLS_TOKEN_SECRET_NAME,
  SENTRY_BRIEFING_CHECK_IN_URL,
  SENTRY_INGEST_HOST,
  SLACK_BOT_TOKEN_SECRET_NAME,
  SLACK_CHANNEL_ID,
  SLACK_POST_MESSAGE_URL,
} from "./delivery-config";
import {
  buildDeliveryPromptFragment,
  type ReportLayout,
} from "./delivery-prompt";

const agents = [dailyBriefingAgent, dataHealthWatchdogAgent];

describe.each(agents.map((agent) => [agent.name, agent] as const))(
  "%s delivery instructions",
  (_name, agent) => {
    it("names the Slack endpoint and the exact channel ID", () => {
      expect(agent.system).toContain(SLACK_POST_MESSAGE_URL);
      expect(agent.system).toContain(SLACK_CHANNEL_ID);
    });

    it("passes the bot token as a shell variable, never a literal", () => {
      expect(agent.system).toContain(`Bearer $${SLACK_BOT_TOKEN_SECRET_NAME}`);
      // A real bot token must never reach a checked-in prompt.
      expect(agent.system).not.toMatch(/xoxb-/u);
    });

    it("requires reading Slack's ok field rather than the status code", () => {
      expect(agent.system).toContain('"ok": false');
      expect(agent.system).toContain("not_in_channel");
    });

    it("reads app data from a literal base URL", () => {
      expect(agent.system).toContain(
        `${AGENT_TOOLS_BASE_URL}/api/agent-tools/`,
      );
    });

    it("never references the base URL as an environment variable", () => {
      // Vault substitution covers headers and bodies only. A placeholder in a
      // request URL is sent verbatim and cannot resolve, so this spelling is a
      // guaranteed runtime failure rather than a style preference.
      expect(agent.system).not.toContain("$AGENT_TOOLS_BASE_URL");
    });

    it("still passes the app token through a header", () => {
      expect(agent.system).toContain(
        `Bearer $${AGENT_TOOLS_TOKEN_SECRET_NAME}`,
      );
    });

    it("insists on delivering something even when data is bad", () => {
      expect(agent.system).toContain("Always post something");
    });

    it.each([
      ["cat > /tmp/payload.json <<'PAYLOAD'", "PAYLOAD"],
      ["cat > /tmp/fallback.json <<'FALLBACK'", "FALLBACK"],
    ])("keeps the %s heredoc delimiters at column 0", (opening, delimiter) => {
      // A quoted heredoc requires its terminator to start its own line with no
      // leading whitespace. An indented example would be copied verbatim, the
      // heredoc would never close, and it would swallow the commands after it
      // — no payload, no post, and nothing in the channel to explain why. The
      // fallback matters most: it is the recovery path, so its failure is the
      // one nobody would see.
      const lines = agent.system.split("\n");
      const opener = lines.findIndex((line) => line.includes(opening));
      expect(opener).toBeGreaterThanOrEqual(0);
      expect(lines[opener]).toBe(opening);
      const terminator = lines.findIndex(
        (line, index) => index > opener && line.trim() === delimiter,
      );
      expect(terminator).toBeGreaterThan(opener);
      expect(lines[terminator]).toBe(delimiter);
    });

    it("offers a payload validator that does not need a package install", () => {
      // Package managers are disabled in the environment, so an agent that
      // finds neither tool cannot install one.
      expect(agent.system).toContain("command -v python3");
      expect(agent.system).toContain("python3 -m json.tool /tmp/payload.json");
      expect(agent.system).toContain("jq empty /tmp/payload.json");
    });

    it("requires a notification fallback that carries the headline", () => {
      // Mobile notifications ignore `blocks` entirely and render `text`, so a
      // placeholder there means every phone in the channel shows a push with
      // no numbers in it — the exact readers this layout is for.
      expect(agent.system).toContain(
        "The top-level `text` is **not optional**",
      );
      expect(agent.system).toMatch(
        /Mobile notifications use it and\s+nothing else/u,
      );
    });

    it("degrades to plain text when Slack rejects the layout", () => {
      // Block Kit is a presentation upgrade, never a delivery risk. If the
      // blocks are refused the report must still land, or this change would
      // have traded a readable brief for no brief at all.
      expect(agent.system).toContain("invalid_blocks");
      expect(agent.system).toContain("Repost\n     immediately");
      expect(agent.system).toContain("any other `error`");
    });

    it("writes the fallback before it can be needed", () => {
      // Deriving the fallback from the payload at failure time needs python3
      // or jq — the very tools whose absence is one of the reasons to fall
      // back. Writing it up front makes recovery unconditional.
      const fragment = agent.system;
      const fallbackWritten = fragment.indexOf(
        "cat > /tmp/fallback.json <<'FALLBACK'",
      );
      const fallbackUsed = fragment.indexOf(
        "**Repost\n     immediately** with `/tmp/fallback.json`",
      );
      expect(fallbackWritten).toBeGreaterThanOrEqual(0);
      expect(fallbackUsed).toBeGreaterThan(fallbackWritten);
    });

    it("forbids charting an unknown day as a zero", () => {
      // The repo's standing invariant is that a null figure is unavailable,
      // never 0. A bar chart cannot render "unavailable", so without this the
      // agent's only options are a false zero or an unexplained gap — and the
      // false zero would land in the most prominent block of the message.
      expect(agent.system).toContain(
        'A chart has no way to draw "unavailable"',
      );
      expect(agent.system).toMatch(
        /Leave that day\s+out of the series and out of `categories`/u,
      );
    });

    it("pins every table limit that would reject the whole message", () => {
      // Same silent failure mode as the charts: Slack rejects the entire
      // payload, so a guessed table cap posts nothing.
      expect(agent.system).toContain("at most **100** rows and **20** columns");
      expect(agent.system).toContain("10,000-character budget");
      // Table cells are plain text; an agent that carries its section habits
      // into a cell ships visible asterisks.
      expect(agent.system).toMatch(/mrkdwn in a cell renders literally/u);
    });

    it("keeps the headline out of Slack's see-more fold", () => {
      // Mobile collapses long sections behind "see more". The headline is the
      // one block that must never be behind it.
      expect(agent.system).toContain('"expand": true');
    });

    it("pins every chart limit that would reject the whole message", () => {
      // Slack rejects the entire payload, not just the offending block, so an
      // agent that guesses these silently posts nothing.
      expect(agent.system).toContain("at most **2** `data_visualization`");
      expect(agent.system).toContain(
        "chart `title` 50 characters; series `name` 20; each data `label` 20",
      );
      expect(agent.system).toMatch(
        /must\*\* appear verbatim in `axis_config.categories`/u,
      );
    });
  },
);

describe("Sentry check-in scope", () => {
  it("is included for the monitored briefing", () => {
    expect(dailyBriefingAgent.system).toContain(SENTRY_BRIEFING_CHECK_IN_URL);
    expect(dailyBriefingAgent.system).toContain("?status=ok");
  });

  it("is absent from the watchdog, which has no monitor", () => {
    // The quota allows one monitor. A watchdog check-in would satisfy the
    // briefing's monitor and hide exactly the outage it watches for.
    expect(dataHealthWatchdogAgent.system).not.toContain(SENTRY_INGEST_HOST);
  });

  it("orders the check-in strictly after a successful post", () => {
    const fragment = buildDeliveryPromptFragment({
      checkInUrl: SENTRY_BRIEFING_CHECK_IN_URL,
    });
    expect(fragment.indexOf(SLACK_POST_MESSAGE_URL)).toBeLessThan(
      fragment.indexOf(SENTRY_BRIEFING_CHECK_IN_URL),
    );
    expect(fragment).toContain('Only after a response with\n   `"ok": true`');
  });

  it("omits the whole step when no monitor URL is given", () => {
    expect(buildDeliveryPromptFragment()).not.toContain("status=ok");
  });
});

/**
 * The worked example is the load-bearing artifact of this fragment: agents copy
 * its shape. Parsing it here is what makes every assertion below a statement
 * about the payload an agent will build, rather than about a string. The schema
 * is deliberately permissive about which keys are present — the assertions
 * below are the contract, not this shape.
 */
const textObjectSchema = z.object({
  type: z.string().optional(),
  text: z.string().optional(),
});

const dataPointSchema = z.object({
  label: z.string().optional(),
  value: z.number().optional(),
});

const tableCellSchema = z.object({
  type: z.string().optional(),
  text: z.string().optional(),
});

const layoutBlockSchema = z.object({
  type: z.string(),
  text: textObjectSchema.optional(),
  expand: z.boolean().optional(),
  fields: z.array(textObjectSchema).optional(),
  elements: z.array(z.unknown()).optional(),
  rows: z.array(z.array(tableCellSchema)).optional(),
  column_settings: z
    .array(
      z.object({
        align: z.string().optional(),
        is_wrapped: z.boolean().optional(),
      }),
    )
    .optional(),
  title: z.string().optional(),
  chart: z
    .object({
      type: z.string().optional(),
      series: z
        .array(
          z.object({
            name: z.string().optional(),
            data: z.array(dataPointSchema).optional(),
          }),
        )
        .optional(),
      segments: z.array(dataPointSchema).optional(),
      axis_config: z
        .object({
          categories: z.array(z.string()).optional(),
          x_label: z.string().optional(),
          y_label: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

type LayoutBlock = z.infer<typeof layoutBlockSchema>;

function parseLayoutExample(layout: ReportLayout): LayoutBlock[] {
  const fragment = buildDeliveryPromptFragment({ layout });
  const fenced = /```\n(\[[\s\S]*?\])\n```/u.exec(fragment);
  if (fenced === null || fenced[1] === undefined) {
    throw new Error(`no fenced example found for ${layout}`);
  }
  return z.array(layoutBlockSchema).parse(JSON.parse(fenced[1]));
}

function firstBlock(layout: ReportLayout): LayoutBlock {
  const [first] = parseLayoutExample(layout);
  if (first === undefined) {
    throw new Error(`${layout} example has no blocks`);
  }
  return first;
}

describe("report layouts", () => {
  it("gives the briefing a numbers layout and the watchdog a verdict layout", () => {
    // The two reports answer different questions. Handing both the same
    // skeleton is how a verdict ends up formatted as a field grid of numbers
    // it does not have.
    expect(dailyBriefingAgent.system).toContain(
      "Growth Brief — week ending Sat Aug 8",
    );
    expect(dailyBriefingAgent.system).toContain('"type": "data_visualization"');

    expect(dataHealthWatchdogAgent.system).toContain(
      ":large_green_circle: TRUST: all ingests healthy.",
    );
  });

  it("keeps both worked examples parseable as JSON", () => {
    // An example that does not parse teaches a payload that cannot post. The
    // template literal escaping is the thing most likely to break this.
    expect(parseLayoutExample("brief").length).toBeGreaterThan(0);
    expect(parseLayoutExample("verdict").length).toBeGreaterThan(0);
  });

  it("puts the verdict in the header, where a notification preview shows it", () => {
    const first = firstBlock("verdict");
    expect(first.type).toBe("header");
    expect(first.text?.text).toContain("TRUST");
  });

  it("names the reporting week in the brief header, never the run date", () => {
    // The header is what a collapsed thread and a notification preview show.
    // A run-date header over a window ending at D-2 is the exact drift the
    // briefing's own guardrails exist to prevent.
    const first = firstBlock("brief");
    expect(first.type).toBe("header");
    expect(first.text?.text).toBe("Growth Brief — week ending Sat Aug 8");
    expect(buildDeliveryPromptFragment({ layout: "brief" })).toContain(
      "*Reporting week:* Sun 2026-08-02 – Sat 2026-08-08",
    );
  });

  it("labels the example's reporting week with real weekdays spanning seven days", () => {
    // The live brief once published "Fri 2026-08-08" for a Saturday, and this
    // example descends from it. A worked example is a strong prior, so a wrong
    // weekday here teaches the agent to keep printing one.
    const brief = JSON.stringify(parseLayoutExample("brief"));
    const reportingWeek =
      /Reporting week:\* (\w{3}) (\d{4}-\d{2}-\d{2}) – (\w{3}) (\d{4}-\d{2}-\d{2})/u.exec(
        brief,
      );
    expect(
      reportingWeek,
      "brief example has no reporting-week line",
    ).not.toBeNull();

    const abbreviations = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const weekdayOf = (iso: string): string | undefined =>
      abbreviations[new Date(`${iso}T00:00:00Z`).getUTCDay()];
    const startIso = reportingWeek?.[2] ?? "";
    const endIso = reportingWeek?.[4] ?? "";
    expect(reportingWeek?.[1]).toBe(weekdayOf(startIso));
    expect(reportingWeek?.[3]).toBe(weekdayOf(endIso));

    // Seven days inclusive — the window the briefing's Output contract asks
    // for. An example spanning six or eight teaches the wrong window.
    const dayMs = 24 * 60 * 60 * 1000;
    const span =
      (new Date(`${endIso}T00:00:00Z`).getTime() -
        new Date(`${startIso}T00:00:00Z`).getTime()) /
      dayMs;
    expect(span).toBe(6);

    // The header abbreviates the week-ending day; it must not disagree.
    expect(firstBlock("brief").text?.text).toContain(
      `${weekdayOf(endIso) ?? ""} Aug`,
    );
  });

  it("keeps the brief example complete against the briefing's output contract", () => {
    // "Keep the shape" makes the example a strong prior. An example missing a
    // required section teaches a brief missing that section.
    const brief = JSON.stringify(parseLayoutExample("brief"));
    for (const required of ["Reporting week", "What moved", "Targets"]) {
      expect(brief).toContain(required);
    }
  });

  it("shows the comparison week and the trend window, not just the reporting week", () => {
    // The Output contract asks for the week's spend and efficiency with its
    // week-over-week direction and the 28-day window for trend. A grid holding
    // only the reporting week teaches a brief with no baseline to read it
    // against — which is the whole point of a weekly cadence.
    const fields = parseLayoutExample("brief").flatMap(
      (block) => block.fields ?? [],
    );
    const grid = fields.map((field) => field.text ?? "").join("\n");
    expect(grid).toContain("Reporting week");
    expect(grid).toContain("Prior week");
    expect(grid).toContain("28-day");
    // Each window states its covered-day count, which is what stops a short
    // window being read as a full one.
    expect(grid).toMatch(/7 of 7 days/u);
    expect(grid).toMatch(/28 of 28 days/u);
    expect(fields.length).toBeLessThanOrEqual(10);
  });

  it("leads the brief with the headline sentence its contract requires", () => {
    // The contract's first item is a headline naming the reporting day and the
    // biggest movement. A `header` cannot carry it — it is plain_text and
    // capped at 150 characters — so it needs a section of its own, directly
    // under the heading where a reader looks first.
    const [, second] = parseLayoutExample("brief");
    expect(second?.type).toBe("section");
    expect(second?.text?.text).toContain("2026-08-08");
    // A headline is a sentence about movement, not a restated label.
    expect(second?.text?.text?.length ?? 0).toBeGreaterThan(80);
  });

  it("keeps the briefing contract's What-moved shape aligned with the table", () => {
    // The Output contract and the delivery layout land in one system prompt.
    // A contract prescribing bullets over a layout modelling a table makes
    // the delivered shape a run-to-run coin flip.
    expect(dailyBriefingAgent.system).toContain(
      "at most three\n  driving cells",
    );
    expect(dailyBriefingAgent.system).not.toMatch(/bullet points/u);
  });

  it("carries the driving cells as a table, not a text blob", () => {
    // The driver cells are three numbers per row, which is exactly the shape
    // a table exists for. A bullet list here is the wall of text the layout
    // work replaced.
    const tables = parseLayoutExample("brief").filter(
      (block) => block.type === "table",
    );
    expect(tables).toHaveLength(1);
    const rows = tables[0]?.rows ?? [];
    // A header row plus at least one driving cell.
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(rows[0])).toContain("ROAS");
    // Numeric columns read right-aligned; one setting per column, in order.
    expect(tables[0]?.column_settings?.length).toBe(rows[0]?.length);
  });

  it("marks the brief headline so it never collapses behind see-more", () => {
    const [, headline] = parseLayoutExample("brief");
    expect(headline?.expand).toBe(true);
  });

  it("tells the watchdog to reach for a table on a degraded day", () => {
    // The healthy example cannot show the degraded shape, so the layout note
    // has to carry it — and it must name the block that renders a grid, not
    // the fields fallback the table replaced.
    const note = buildDeliveryPromptFragment({ layout: "verdict" });
    expect(note).toMatch(/add a `table`/u);
    expect(note).not.toContain("`section` with `fields`");
    // The table's columns carry facts only. Follow-up actions are sentences,
    // and a layout note that stays silent about them leaves the contract's
    // action element homeless on exactly the day it matters.
    expect(note).toMatch(/follow-up actions[\s\S]*?`section` directly under/u);
  });

  it("keeps the watchdog contract's problem shape aligned with the table", () => {
    // Same coin flip the briefing fix closed: the Output contract and the
    // delivery layout share one system prompt, so a contract prescribing
    // bullets-with-actions over a table whose columns omit the action makes
    // the delivered shape depend on which half the agent reads last.
    expect(dataHealthWatchdogAgent.system).toContain(
      "at most five concrete problems",
    );
    expect(dataHealthWatchdogAgent.system).not.toContain(
      "at most five bullets",
    );
    expect(dataHealthWatchdogAgent.system).toMatch(
      /Follow-up actions do not go in the\s+table/u,
    );
  });

  it("binds the example's spend scope to the one definition of it", () => {
    // `prompt-guardrail.test.ts` makes widening SPEND_RECONCILIATION_SCOPE
    // force every prompt to stop saying Meta/USA, but it only binds the tools
    // fragment. Without this, the worked example would keep teaching a stale
    // label after a widening.
    expect(SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL).toBe("Meta/USA");
    const brief = buildDeliveryPromptFragment({ layout: "brief" });
    expect(brief).toContain(`Mapped ${SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL}`);
    expect(brief).toContain(
      `mapped ${SPEND_RECONCILIATION_SCOPE_PAIRS_LABEL} spend`,
    );
  });

  it("never puts mrkdwn bold in a header, which renders it literally", () => {
    // `header` accepts `plain_text` only. Asterisks survive as visible
    // characters, so an example containing them teaches a visible bug.
    for (const layout of ["brief", "verdict"] as const) {
      const headers = parseLayoutExample(layout).filter(
        (block) => block.type === "header",
      );
      expect(headers.length).toBeGreaterThan(0);
      for (const header of headers) {
        expect(header.text?.type).toBe("plain_text");
        expect(header.text?.text).not.toMatch(/\*[^*]+\*/u);
        expect(header.text?.text?.length ?? 0).toBeLessThanOrEqual(150);
      }
    }
  });

  it("holds both examples inside every Slack limit the prompt states", () => {
    // Slack rejects the whole message, not the offending block, so an example
    // that breaches a limit is an example that posts nothing. Asserting the
    // parsed example against the documented caps makes the prompt's stated
    // numbers and its worked example fail together rather than drift apart.
    for (const layout of ["brief", "verdict"] as const) {
      const blocks = parseLayoutExample(layout);
      const charts = blocks.filter(
        (block) => block.type === "data_visualization",
      );
      expect(charts.length).toBeLessThanOrEqual(2);

      for (const chart of charts) {
        expect(chart.title?.length ?? 0).toBeLessThanOrEqual(50);
        const categories = chart.chart?.axis_config?.categories ?? [];
        for (const category of categories) {
          expect(category.length).toBeLessThanOrEqual(20);
        }
        expect(
          chart.chart?.axis_config?.x_label?.length ?? 0,
        ).toBeLessThanOrEqual(50);
        expect(
          chart.chart?.axis_config?.y_label?.length ?? 0,
        ).toBeLessThanOrEqual(50);

        const series = chart.chart?.series ?? [];
        expect(series.length).toBeLessThanOrEqual(12);
        for (const entry of series) {
          expect(entry.name?.length ?? 0).toBeLessThanOrEqual(20);
          expect(entry.data?.length ?? 0).toBeLessThanOrEqual(20);
          for (const point of entry.data ?? []) {
            expect(point.label?.length ?? 0).toBeLessThanOrEqual(20);
            // A point naming a category that does not exist is rejected.
            expect(categories).toContain(point.label);
          }
        }
      }

      for (const section of blocks.filter(
        (block) => block.type === "section",
      )) {
        expect(section.fields?.length ?? 0).toBeLessThanOrEqual(10);
        for (const field of section.fields ?? []) {
          expect(field.text?.length ?? 0).toBeLessThanOrEqual(2000);
        }
      }

      for (const context of blocks.filter(
        (block) => block.type === "context",
      )) {
        expect(context.elements?.length ?? 0).toBeLessThanOrEqual(10);
      }

      // All table cells in one message share a single character budget.
      let tableCellCharacters = 0;
      for (const table of blocks.filter((block) => block.type === "table")) {
        const rows = table.rows ?? [];
        expect(rows.length).toBeLessThanOrEqual(100);
        const width = rows[0]?.length ?? 0;
        for (const row of rows) {
          // Ragged rows are the table mistake an example must not model.
          expect(row.length).toBe(width);
          expect(row.length).toBeLessThanOrEqual(20);
          for (const cell of row) {
            tableCellCharacters += cell.text?.length ?? 0;
          }
        }
      }
      expect(tableCellCharacters).toBeLessThanOrEqual(10000);
    }
  });

  it("charts no more points than a series may hold", () => {
    // The brief reports a 28-day window, which does not fit a day-per-point
    // series. The example must not model the shape that gets rejected.
    const counts = parseLayoutExample("brief")
      .filter((block) => block.type === "data_visualization")
      .flatMap((block) => block.chart?.series ?? [])
      .map((series) => series.data?.length ?? 0);
    expect(counts.length).toBeGreaterThan(0);
    for (const count of counts) {
      expect(count).toBeLessThanOrEqual(20);
    }
    expect(buildDeliveryPromptFragment({ layout: "brief" })).toContain(
      "28 daily points is rejected",
    );
  });
});
