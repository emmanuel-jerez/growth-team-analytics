import { describe, expect, it, vi } from "vitest";

import {
  EXPECTED_DRIZZLE_KIT_DRIVER,
  findAnnouncedDriver,
  runDrizzleKitMigrate,
  type DrizzleKitMigration,
} from "./drizzle-kit-migrate.server";

function announcement(driver: string): string {
  return `Using '${driver}' driver for database querying\n`;
}

const APPLYING = "[⣷] applying migrations...\n";

interface MigrationStub {
  migration: DrizzleKitMigration;
  abort: () => void;
  wasAborted: () => boolean;
}

/**
 * Stands in for a drizzle-kit child process. Aborting stops the remaining
 * chunks the way killing the real process does, so a test can tell whether the
 * run was stopped mid-output or merely judged after the fact.
 */
function stubMigration(
  chunks: readonly string[],
  outcome: number | Error = 0,
): MigrationStub {
  let aborted = false;
  let settle: (code: number) => void = (): void => {};
  let fail: (error: Error) => void = (): void => {};
  const exitCode = new Promise<number>(
    (resolve: (code: number) => void, reject: (error: Error) => void) => {
      settle = resolve;
      fail = reject;
    },
  );

  async function* output(): AsyncGenerator<string> {
    for (const chunk of chunks) {
      if (aborted) break;
      yield chunk;
    }
    if (outcome instanceof Error) {
      fail(outcome);
      return;
    }
    // A killed process reports no code of its own; the spawn adapter turns
    // that into a non-zero status.
    settle(aborted ? 1 : outcome);
  }

  const abort = vi.fn((): void => {
    aborted = true;
  });

  return {
    migration: { output: output(), exitCode, abort },
    abort,
    wasAborted: (): boolean => aborted,
  };
}

describe("findAnnouncedDriver", () => {
  it("reads the driver out of drizzle-kit's announcement", () => {
    expect(findAnnouncedDriver(announcement("pg"))).toBe("pg");
  });

  it("reads an announcement drizzle-kit coloured for a terminal", () => {
    // drizzle-kit prints this line grey. Piping stdout turns the colour off,
    // but the wrapping codes sit outside the sentence either way.
    const grey = `\u001B[90m${announcement("pg").trim()}\u001B[39m`;
    expect(findAnnouncedDriver(grey)).toBe("pg");
  });

  it("returns nothing when the output contains no announcement", () => {
    expect(findAnnouncedDriver(`${APPLYING}migrations applied!\n`)).toBe(
      undefined,
    );
  });
});

describe("runDrizzleKitMigrate", () => {
  it("completes when drizzle-kit uses the expected driver", async () => {
    const stub = stubMigration([
      announcement(EXPECTED_DRIZZLE_KIT_DRIVER),
      APPLYING,
    ]);

    await expect(
      runDrizzleKitMigrate({
        start: () => stub.migration,
        writeOutput: vi.fn(),
      }),
    ).resolves.toBe(undefined);

    expect(stub.abort).not.toHaveBeenCalled();
  });

  it("stops the migration when drizzle-kit picks a different driver", async () => {
    const stub = stubMigration([
      announcement("@neondatabase/serverless"),
      APPLYING,
    ]);
    const writeOutput = vi.fn<(chunk: string) => void>();

    await expect(
      runDrizzleKitMigrate({ start: () => stub.migration, writeOutput }),
    ).rejects.toThrow(/'@neondatabase\/serverless' driver rather than 'pg'/);

    expect(stub.abort).toHaveBeenCalled();
    // The announcement precedes the connection, so nothing was applied.
    expect(writeOutput).not.toHaveBeenCalledWith(APPLYING);
  });

  it("detects an announcement split across two reads", async () => {
    const line = announcement("postgres");
    const stub = stubMigration([line.slice(0, 9), line.slice(9), APPLYING]);

    await expect(
      runDrizzleKitMigrate({
        start: () => stub.migration,
        writeOutput: vi.fn(),
      }),
    ).rejects.toThrow(/'postgres' driver rather than 'pg'/);

    expect(stub.wasAborted()).toBe(true);
  });

  it("fails closed when a successful run announces no driver at all", async () => {
    const stub = stubMigration([APPLYING, "migrations applied!\n"]);

    await expect(
      runDrizzleKitMigrate({
        start: () => stub.migration,
        writeOutput: vi.fn(),
      }),
    ).rejects.toThrow(/without announcing a database driver/);
  });

  it("reports drizzle-kit's own failure when it never reached a driver", async () => {
    const stub = stubMigration(
      ["Reading config file 'drizzle.config.ts'\n"],
      1,
    );

    await expect(
      runDrizzleKitMigrate({
        start: () => stub.migration,
        writeOutput: vi.fn(),
      }),
    ).rejects.toThrow(/exited with status 1/);
  });

  it("reports a failed migration that did use the expected driver", async () => {
    const stub = stubMigration(
      [announcement(EXPECTED_DRIZZLE_KIT_DRIVER), APPLYING],
      3,
    );

    await expect(
      runDrizzleKitMigrate({
        start: () => stub.migration,
        writeOutput: vi.fn(),
      }),
    ).rejects.toThrow(/exited with status 3/);
  });

  it("surfaces a process that could not be started", async () => {
    const stub = stubMigration([], new Error("spawn pnpm ENOENT"));

    await expect(
      runDrizzleKitMigrate({
        start: () => stub.migration,
        writeOutput: vi.fn(),
      }),
    ).rejects.toThrow(/ENOENT/);
  });

  it("writes every chunk through so the deploy log is unchanged", async () => {
    const chunks = [
      "Reading config file 'drizzle.config.ts'\n",
      announcement(EXPECTED_DRIZZLE_KIT_DRIVER),
      APPLYING,
      "migrations applied!\n",
    ];
    const written: string[] = [];

    await runDrizzleKitMigrate({
      start: () => stubMigration(chunks).migration,
      writeOutput: (chunk: string): void => {
        written.push(chunk);
      },
    });

    expect(written).toEqual(chunks);
  });

  it("accepts a driver other than the default when told to expect one", async () => {
    const stub = stubMigration([announcement("postgres"), APPLYING]);

    await expect(
      runDrizzleKitMigrate(
        { start: () => stub.migration, writeOutput: vi.fn() },
        "postgres",
      ),
    ).resolves.toBe(undefined);
  });
});
