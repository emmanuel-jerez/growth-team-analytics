import { config as loadDotenv } from "dotenv";
import { z } from "zod";

/**
 * Server-only environment schema.
 *
 * Covers the variables the server bundle needs generally. Integration-owned
 * variables are checked where they are consumed instead, so an ingest CLI
 * does not fail on a variable only the dashboard needs: Amazon SP-API parses
 * its own Zod schema in `../ingest/amazon-spapi-client.server.ts`, and the
 * agent-tool bearer tokens are presence-checked fail-closed in
 * `../agent-tools/auth.server.ts`. Whichever applies, check the variable
 * somewhere explicit rather than reading `process.env` at the point of use.
 *
 * Do NOT import this file from client code. Vite's `.server.ts` suffix
 * keeps it out of the client bundle.
 */
export const serverEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required (Neon pooled connection string)"),
  INTELLIGEMS_ACCESS_TOKEN: z.string().min(1).optional(),
  INTELLIGEMS_API_BASE_URL: z.string().url().optional(),
});

/**
 * Hydrate process.env from `.env.local` before parsing.
 *
 * Single local env file by design — see `docs/secrets.md`. dotenv never
 * overrides values already present in process.env, so Vercel runtime envs
 * and variables exported by wrapper scripts (e.g.
 * `scripts/amazon-ingest-prod.sh` exporting the prod
 * `DATABASE_URL` for one process) always take precedence. Missing
 * files are ignored. This lets tooling (drizzle-kit, tsx scripts) and
 * the React Router server share the same loading rules.
 *
 * `quiet: true` suppresses the informational tip dotenv (v17+) prints to
 * the console on every load, which otherwise noises up server startup,
 * script output, and test logs. `DOTENV_CONFIG_QUIET=true` has the same
 * effect for environments that load dotenv via its CLI preload.
 */
loadDotenv({ path: [".env.local"], quiet: true });

/**
 * Validate an env-like record against the server schema. Pure (no
 * process.env access) so it can be unit-tested with crafted inputs.
 */
export function parseServerEnv(
  env: NodeJS.ProcessEnv,
): z.infer<typeof serverEnvSchema> {
  const result = serverEnvSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `Invalid server environment — ${issues}. Set the missing variables in .env.local (and in the Vercel project env vars for deployments).`,
    );
  }
  return result.data;
}

/**
 * Lazily-validated singleton view of the server env. The validation
 * runs the first time a consumer reads a property, not at module
 * load — that way modules that only need the schema or
 * `parseServerEnv` (e.g. unit tests) can import this file without
 * triggering a `DATABASE_URL is required` failure when the test
 * harness doesn't surface `.env.local` into `process.env`.
 */
let cachedServerEnv: z.infer<typeof serverEnvSchema> | undefined;

export function getServerEnv(): z.infer<typeof serverEnvSchema> {
  if (cachedServerEnv === undefined) {
    cachedServerEnv = parseServerEnv(process.env);
  }
  return cachedServerEnv;
}
