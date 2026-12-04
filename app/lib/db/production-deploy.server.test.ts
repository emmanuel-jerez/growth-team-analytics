import { describe, expect, it, vi } from "vitest";

import {
  runProductionDatabaseDeploy,
  shouldRunProductionDatabaseDeploy,
  type ProductionDeployContext,
} from "./production-deploy.server";

const PROD_HOSTS: readonly string[] = ["prod-pooler.example.aws.neon.tech"];
const PROD_URL = `postgres://user:password@${PROD_HOSTS[0]}/database?sslmode=require`;
const PREVIEW_URL =
  "postgres://user:password@preview-pooler.example.aws.neon.tech/database?sslmode=require";

function productionContext(
  overrides: Partial<ProductionDeployContext> = {},
): ProductionDeployContext {
  return {
    databaseUrl: PROD_URL,
    vercel: "1",
    vercelEnv: "production",
    vercelTargetEnv: "production",
    gitCommitRef: "main",
    ...overrides,
  };
}

describe("shouldRunProductionDatabaseDeploy", () => {
  it("runs only when Vercel production, main, and the prod host agree", () => {
    expect(
      shouldRunProductionDatabaseDeploy(productionContext(), PROD_HOSTS),
    ).toBe(true);
  });

  it("skips local execution without production signals", () => {
    expect(
      shouldRunProductionDatabaseDeploy(
        productionContext({
          databaseUrl: "",
          vercel: undefined,
          vercelEnv: undefined,
          vercelTargetEnv: undefined,
          gitCommitRef: undefined,
        }),
        PROD_HOSTS,
      ),
    ).toBe(false);
  });

  it("skips a preview deployment using a non-production database", () => {
    expect(
      shouldRunProductionDatabaseDeploy(
        productionContext({
          databaseUrl: PREVIEW_URL,
          vercelEnv: "preview",
          vercelTargetEnv: "preview",
          gitCommitRef: "feat/example",
        }),
        PROD_HOSTS,
      ),
    ).toBe(false);
  });

  it("rejects production signals outside Vercel", () => {
    expect(() =>
      shouldRunProductionDatabaseDeploy(
        productionContext({ vercel: undefined }),
        PROD_HOSTS,
      ),
    ).toThrow(/outside Vercel/);
  });

  it("rejects inconsistent Vercel production environment signals", () => {
    expect(() =>
      shouldRunProductionDatabaseDeploy(
        productionContext({ vercelTargetEnv: "preview" }),
        PROD_HOSTS,
      ),
    ).toThrow(/must both equal "production"/);
  });

  it("rejects a production deployment from a branch other than main", () => {
    expect(() =>
      shouldRunProductionDatabaseDeploy(
        productionContext({ gitCommitRef: "feat/example" }),
        PROD_HOSTS,
      ),
    ).toThrow(/must equal "main"/);
  });

  it("rejects a production deployment using a non-production database", () => {
    expect(() =>
      shouldRunProductionDatabaseDeploy(
        productionContext({ databaseUrl: PREVIEW_URL }),
        PROD_HOSTS,
      ),
    ).toThrow(/not in the production allowlist/);
  });

  it("rejects a preview deployment using the production database", () => {
    expect(() =>
      shouldRunProductionDatabaseDeploy(
        productionContext({
          vercelEnv: "preview",
          vercelTargetEnv: "preview",
          gitCommitRef: "feat/example",
        }),
        PROD_HOSTS,
      ),
    ).toThrow(/non-production Vercel deployment/);
  });

  it("rejects an empty database URL in Vercel", () => {
    expect(() =>
      shouldRunProductionDatabaseDeploy(
        productionContext({ databaseUrl: "" }),
        PROD_HOSTS,
      ),
    ).toThrow(/DATABASE_URL is empty/);
  });
});

describe("runProductionDatabaseDeploy", () => {
  it("migrates before applying seeds", async () => {
    const calls: string[] = [];

    await expect(
      runProductionDatabaseDeploy(
        productionContext(),
        {
          migrate: async (): Promise<void> => {
            calls.push("migrate");
          },
          seed: async (): Promise<void> => {
            calls.push("seed");
          },
          log: (): void => {},
        },
        PROD_HOSTS,
      ),
    ).resolves.toBe("deployed");

    expect(calls).toEqual(["migrate", "seed"]);
  });

  it("does not seed when migration fails", async () => {
    const seed = vi.fn<() => Promise<void>>();

    await expect(
      runProductionDatabaseDeploy(
        productionContext(),
        {
          migrate: async (): Promise<void> => {
            throw new Error("migration failed");
          },
          seed,
          log: (): void => {},
        },
        PROD_HOSTS,
      ),
    ).rejects.toThrow(/migration failed/);

    expect(seed).not.toHaveBeenCalled();
  });

  it("does not touch the database for preview deployments", async () => {
    const migrate = vi.fn<() => Promise<void>>();
    const seed = vi.fn<() => Promise<void>>();

    await expect(
      runProductionDatabaseDeploy(
        productionContext({
          databaseUrl: PREVIEW_URL,
          vercelEnv: "preview",
          vercelTargetEnv: "preview",
          gitCommitRef: "feat/example",
        }),
        {
          migrate,
          seed,
          log: (): void => {},
        },
        PROD_HOSTS,
      ),
    ).resolves.toBe("skipped");

    expect(migrate).not.toHaveBeenCalled();
    expect(seed).not.toHaveBeenCalled();
  });
});
