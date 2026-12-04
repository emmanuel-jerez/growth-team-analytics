import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE: string = dirname(fileURLToPath(import.meta.url));
const ROUTES_CONFIG_PATH: string = resolve(HERE, "../routes.ts");
const VERCEL_CONFIG_PATH: string = resolve(HERE, "../../vercel.json");

interface VercelCron {
  path: string;
  schedule: string;
}

interface VercelConfig {
  crons: VercelCron[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isVercelCron(value: unknown): value is VercelCron {
  if (!isRecord(value)) return false;
  const path: unknown = value["path"];
  const schedule: unknown = value["schedule"];
  return typeof path === "string" && typeof schedule === "string";
}

function isVercelConfig(value: unknown): value is VercelConfig {
  if (!isRecord(value)) return false;
  const crons: unknown = value["crons"];
  return Array.isArray(crons) && crons.every(isVercelCron);
}

function readScheduledCrons(): VercelCron[] {
  const source: string = readFileSync(VERCEL_CONFIG_PATH, "utf8");
  const parsed: unknown = JSON.parse(source);
  if (!isVercelConfig(parsed)) {
    throw new Error(
      `Could not parse cron entries from ${VERCEL_CONFIG_PATH}. ` +
        "Expected a vercel.json object with a crons array.",
    );
  }
  return parsed.crons;
}

/**
 * Every path `app/routes.ts` mounts, not only the `api/cron/` ones. A
 * scheduled job does not have to live under that prefix — the Meta system-user
 * token poll does not — and filtering by prefix would have quietly excused a
 * cron pointing at a route nobody registered.
 */
function readRegisteredRoutePaths(): string[] {
  const source: string = readFileSync(ROUTES_CONFIG_PATH, "utf8");
  const pattern: RegExp = /route\s*\(\s*"([^"]+)"/g;
  const paths: string[] = [];
  let match: RegExpExecArray | null = pattern.exec(source);
  while (match !== null) {
    const routePath: string | undefined = match[1];
    if (routePath !== undefined) {
      paths.push(`/${routePath}`);
    }
    match = pattern.exec(source);
  }
  return paths;
}

describe("cron route registration", () => {
  it("registers every Vercel cron path in React Router", () => {
    const scheduledCronPaths: string[] = readScheduledCrons().map(
      (cron: VercelCron) => cron.path,
    );
    const registeredRoutePaths: string[] = readRegisteredRoutePaths();
    const missingCronPaths: string[] = scheduledCronPaths.filter(
      (path: string) => !registeredRoutePaths.includes(path),
    );

    expect(
      missingCronPaths,
      `Every vercel.json cron path must have a matching public route in ${ROUTES_CONFIG_PATH}.`,
    ).toEqual([]);
  });

  it("schedules the Meta URL spend ingest once daily after Attribution ingest", () => {
    const scheduledCrons: VercelCron[] = readScheduledCrons();

    expect(scheduledCrons).toContainEqual({
      path: "/api/cron/meta-url-spend-ingest",
      schedule: "0 14 * * *",
    });
  });

  it("polls Meta token health an hour before the Meta spend ingest needs it", () => {
    const scheduledCrons: VercelCron[] = readScheduledCrons();

    expect(scheduledCrons).toContainEqual({
      path: "/api/meta-token-health",
      schedule: "0 13 * * *",
    });
  });

  it("schedules Attribution PRODUCTS before the shared-API PERFORMANCE job", () => {
    const scheduledCrons: VercelCron[] = readScheduledCrons();

    expect(scheduledCrons).toContainEqual({
      path: "/api/cron/attribution-products-ingest",
      schedule: "0 12 * * *",
    });
    expect(scheduledCrons).toContainEqual({
      path: "/api/cron/attribution-ingest",
      schedule: "30 13 * * *",
    });
  });

  it("schedules the Intelligems sync every six hours on its own minute slot", () => {
    const scheduledCrons: VercelCron[] = readScheduledCrons();

    expect(scheduledCrons).toContainEqual({
      path: "/api/cron/intelligems-sync",
      schedule: "30 */6 * * *",
    });
  });
});
