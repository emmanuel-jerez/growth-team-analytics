import { PROD_DB_HOSTS } from "../ingest/prod-safety.server";

const PRODUCTION_ENV = "production";
const PRODUCTION_BRANCH = "main";

export interface ProductionDeployContext {
  databaseUrl: string;
  vercel: string | undefined;
  vercelEnv: string | undefined;
  vercelTargetEnv: string | undefined;
  gitCommitRef: string | undefined;
}

export interface ProductionDeployDependencies {
  migrate: () => Promise<void>;
  seed: () => Promise<void>;
  log: (message: string) => void;
}

export type ProductionDeployResult = "deployed" | "skipped";

export async function runProductionDatabaseDeploy(
  context: ProductionDeployContext,
  dependencies: ProductionDeployDependencies,
  prodHosts: readonly string[] = PROD_DB_HOSTS,
): Promise<ProductionDeployResult> {
  if (!shouldRunProductionDatabaseDeploy(context, prodHosts)) {
    dependencies.log(
      `[db-deploy] Skipping production database setup for Vercel environment ${JSON.stringify(context.vercelTargetEnv ?? context.vercelEnv ?? "local")}.`,
    );
    return "skipped";
  }

  dependencies.log(
    "[db-deploy] Applying pending production database migrations.",
  );
  await dependencies.migrate();
  dependencies.log("[db-deploy] Applying idempotent production seed data.");
  await dependencies.seed();
  dependencies.log("[db-deploy] Production database setup completed.");
  return "deployed";
}

export function shouldRunProductionDatabaseDeploy(
  context: ProductionDeployContext,
  prodHosts: readonly string[] = PROD_DB_HOSTS,
): boolean {
  const isVercel = context.vercel === "1";
  const hasProductionSignal =
    context.vercelEnv === PRODUCTION_ENV ||
    context.vercelTargetEnv === PRODUCTION_ENV;

  if (!isVercel) {
    if (hasProductionSignal) {
      throw new Error(
        "Refusing production database deployment: production environment variables are set outside Vercel.",
      );
    }
    return false;
  }

  const databaseHost = parseDatabaseHost(context.databaseUrl);
  const isProdHost = prodHosts.includes(databaseHost);

  if (!hasProductionSignal) {
    if (isProdHost) {
      throw new Error(
        `Refusing non-production Vercel deployment: DATABASE_URL host (${databaseHost}) is in the production allowlist.`,
      );
    }
    return false;
  }

  if (
    context.vercelEnv !== PRODUCTION_ENV ||
    context.vercelTargetEnv !== PRODUCTION_ENV
  ) {
    throw new Error(
      `Refusing production database deployment: VERCEL_ENV (${JSON.stringify(context.vercelEnv)}) and VERCEL_TARGET_ENV (${JSON.stringify(context.vercelTargetEnv)}) must both equal "production".`,
    );
  }

  if (context.gitCommitRef !== PRODUCTION_BRANCH) {
    throw new Error(
      `Refusing production database deployment: VERCEL_GIT_COMMIT_REF must equal "${PRODUCTION_BRANCH}", received ${JSON.stringify(context.gitCommitRef)}.`,
    );
  }

  if (!isProdHost) {
    throw new Error(
      `Refusing production database deployment: DATABASE_URL host (${databaseHost}) is not in the production allowlist [${prodHosts.join(", ")}].`,
    );
  }

  return true;
}

function parseDatabaseHost(databaseUrl: string): string {
  if (databaseUrl === "") {
    throw new Error(
      "Refusing Vercel database deployment: DATABASE_URL is empty.",
    );
  }

  try {
    return new URL(databaseUrl).hostname;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Refusing Vercel database deployment: DATABASE_URL is not a parseable URL (${message}).`,
      { cause: error },
    );
  }
}
