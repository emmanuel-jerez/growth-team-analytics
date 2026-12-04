/**
 * Guardrail tying the recorded agent schedules and the watchdog prompt's
 * cron table to `vercel.json`, so a moved ingest cron cannot silently leave
 * the agents running before data lands or narrating stale cron times.
 */

import { describe, expect, it } from "vitest";

import vercelConfig from "../vercel.json";
import { dailyBriefingAgent } from "./daily-briefing";
import { dataHealthWatchdogAgent } from "./data-health-watchdog";

/** Maps each vercel.json cron path to the ingest source it writes. */
const CRON_PATH_TO_SOURCE: Record<string, string> = {
  "/api/cron/amazon-ingest": "amazon_spapi",
  "/api/cron/attribution-ingest": "amazon_attribution",
  "/api/cron/attribution-products-ingest": "amazon_attribution_products",
  "/api/cron/meta-url-spend-ingest": "meta_ads",
  "/api/cron/intelligems-sync": "intelligems",
  "/api/cron/northbeam-ingest": "northbeam",
};

/**
 * Cron-fed sources that do not feed MER/spend/revenue. Everything else in
 * the mapping is MER-critical and must be named by the briefing agent's
 * ingest-health gate.
 */
const NON_MER_SOURCES = new Set([
  "amazon_attribution_products",
  "intelligems",
  "northbeam",
]);

/**
 * Scheduled paths that write no ingest facts, so the watchdog's source table
 * has nothing to say about them. Listed one by one rather than matched by path
 * shape: a new cron has to be classified on purpose, which is what the coverage
 * assertion below is for.
 */
const NON_INGEST_CRON_PATHS = new Set(["/api/meta-token-health"]);

interface CronTime {
  minute: number;
  hour: number;
}

interface CronSchedule {
  /** Times of day the expression fires, on each day it runs at all. */
  occurrences: CronTime[];
  /** UTC weekdays it runs on, 0 = Sunday. All seven for a daily expression. */
  daysOfWeek: Set<number>;
}

const EVERY_DAY_OF_WEEK: readonly number[] = [0, 1, 2, 3, 4, 5, 6];

/**
 * Parses the cron subset this repo actually uses: a fixed minute, a fixed or
 * stepped hour, and either every weekday or one named weekday. Anything else
 * throws rather than being silently mis-modelled — an expression this cannot
 * represent would make the ordering assertions below vacuous.
 */
function parseCron(expression: string): CronSchedule {
  const match = /^(\d+) (\d+|\*\/\d+) \* \* (\*|\d)$/u.exec(expression);
  const minuteText = match?.[1];
  const hourField = match?.[2];
  const dayOfWeekField = match?.[3];
  if (
    minuteText === undefined ||
    hourField === undefined ||
    dayOfWeekField === undefined
  ) {
    throw new Error(
      `Expected a supported cron expression, got "${expression}"`,
    );
  }
  // Cron treats both 0 and 7 as Sunday.
  const daysOfWeek = new Set(
    dayOfWeekField === "*" ? EVERY_DAY_OF_WEEK : [Number(dayOfWeekField) % 7],
  );
  const minute = Number(minuteText);
  if (/^\d+$/u.test(hourField)) {
    return { occurrences: [{ minute, hour: Number(hourField) }], daysOfWeek };
  }
  const interval = Number(hourField.slice(2));
  if (!Number.isInteger(interval) || interval <= 0 || interval > 24) {
    throw new Error(`Expected a bounded hourly interval, got "${expression}"`);
  }
  const occurrences: CronTime[] = [];
  for (let hour = 0; hour < 24; hour += interval) {
    occurrences.push({ minute, hour });
  }
  return { occurrences, daysOfWeek };
}

function minutesUtc(time: CronTime): number {
  return time.hour * 60 + time.minute;
}

function formatHhMm(time: CronTime): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(time.hour)}:${pad(time.minute)}`;
}

function minutesSinceMostRecentOccurrence(
  occurrences: readonly CronTime[],
  reference: CronTime,
): number {
  const referenceMinutes = minutesUtc(reference);
  const sameDayDeltas = occurrences
    .map((occurrence): number => referenceMinutes - minutesUtc(occurrence))
    .filter((delta): boolean => delta > 0);
  if (sameDayDeltas.length === 0) {
    throw new Error("Expected an ingest occurrence before the watchdog.");
  }
  return Math.min(...sameDayDeltas);
}

describe("agent schedules vs vercel.json crons", () => {
  const ingestCrons = vercelConfig.crons.filter(
    (cron) => !NON_INGEST_CRON_PATHS.has(cron.path),
  );
  const watchdog = parseCron(dataHealthWatchdogAgent.schedule.cronExpression);
  const briefing = parseCron(dailyBriefingAgent.schedule.cronExpression);
  const watchdogTime = watchdog.occurrences[0];
  const briefingTime = briefing.occurrences[0];
  if (watchdogTime === undefined || briefingTime === undefined) {
    throw new Error("Expected one watchdog and one briefing occurrence.");
  }

  it("classifies every vercel.json cron as an ingest source or explicitly not one", () => {
    expect(vercelConfig.crons.map((cron) => cron.path).sort()).toEqual(
      [...Object.keys(CRON_PATH_TO_SOURCE), ...NON_INGEST_CRON_PATHS].sort(),
    );
  });

  it("runs the watchdog after a recent occurrence of every ingest cron, and the briefing after the watchdog", () => {
    for (const cron of ingestCrons) {
      const ingest = parseCron(cron.schedule);
      // Every ingest cron running daily is what makes the same-day ordering
      // below transitive: it holds on whichever day the briefing fires.
      expect([...ingest.daysOfWeek].sort()).toEqual([...EVERY_DAY_OF_WEEK]);
      expect(
        minutesSinceMostRecentOccurrence(ingest.occurrences, watchdogTime),
      ).toBeLessThan(24 * 60);
    }
    // The briefing is weekly and the watchdog daily, so the ordering that
    // matters is per-day: on every day the briefing fires, the watchdog has
    // already produced that day's verdict.
    for (const day of briefing.daysOfWeek) {
      expect(watchdog.daysOfWeek.has(day)).toBe(true);
    }
    expect(minutesUtc(watchdogTime)).toBeLessThan(minutesUtc(briefingTime));
  });

  it("names every MER-critical cron-fed source in the briefing ingest gate", () => {
    // A new MER-critical cron must be added to the briefing prompt's gate
    // (or explicitly classified non-MER above), not silently ignored.
    for (const source of Object.values(CRON_PATH_TO_SOURCE)) {
      if (NON_MER_SOURCES.has(source)) {
        continue;
      }
      expect(dailyBriefingAgent.system).toContain(source);
    }
  });

  it("quotes each source's actual cron time in the watchdog prompt", () => {
    for (const cron of ingestCrons) {
      const source = CRON_PATH_TO_SOURCE[cron.path];
      expect(source).toBeDefined();
      const times = parseCron(cron.schedule)
        .occurrences.map(formatHhMm)
        .join(", ");
      expect(dataHealthWatchdogAgent.system).toContain(
        `\`${source}\` — ${times}`,
      );
    }
  });
});
