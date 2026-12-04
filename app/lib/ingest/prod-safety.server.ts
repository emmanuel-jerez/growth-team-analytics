import type { AssertProdSafetyInput } from "./amazon-ingest.types";

/**
 * Allowlist of Neon hosts considered "production" for the purposes of
 * the prod-write gate. The hostname is not a secret (it is exposed in
 * TLS SNI on every connection); only the password/refresh token in
 * the connection string is sensitive.
 *
 * Keep this list narrow - every entry is a host that, if written to
 * accidentally, mutates real production data. New entries should land
 * with a corresponding update to `docs/prod-write-scripts.md`.
 */
export const PROD_DB_HOSTS: readonly string[] = [
  "ep-example-bbbb2222-pooler.c-3.us-west-2.aws.neon.tech",
];

const PROD_CONFIRMATION_PHRASE = "WRITE PROD";

/**
 * Three-gate guardrail run before every production write invocation.
 *
 * Outcomes:
 *  - prod host + `target=prod` + TTY + correct typed confirm -> resolves.
 *  - prod host + `target=prod` + non-TTY + `unattended=true` -> resolves
 *    (Vercel cron path; no human prompt available).
 *  - prod host + `target=prod` + non-TTY + `unattended=false` -> throws
 *    (defends against accidental piped invocation).
 *  - prod host + `target=prod` + TTY + `unattended=true` -> throws
 *    (the unattended flag is for cron only, never local shells).
 *  - prod host + TTY + wrong typed confirm -> throws.
 *  - prod host + non-prod target -> throws ("use the prod wrapper").
 *  - non-prod host + `target=prod` -> throws (host/target mismatch).
 *  - non-prod host + non-prod target -> resolves silently.
 *
 * Pure inputs by design - see `docs/prod-write-scripts.md`. CLI
 * bootstraps wire `process.env`, `process.stdin`, and
 * `node:readline/promises`; tests inject crafted values directly.
 */
export async function assertProdSafety(
  input: AssertProdSafetyInput,
): Promise<void> {
  const { databaseUrl, target, unattended, window, isTty, prompt } = input;
  const log = input.log ?? ((message: string) => console.log(message));
  const prodHosts = input.prodHosts ?? PROD_DB_HOSTS;
  const prodCommand =
    input.prodCommand === undefined
      ? "pnpm amazon:ingest:prod"
      : input.prodCommand;
  const logPrefix = input.logPrefix ?? "amazon-ingest";

  const host = parseDatabaseHost(databaseUrl);
  const isProdHost = prodHosts.includes(host);
  const isProdTarget = target === "prod";

  if (isProdHost && !isProdTarget) {
    if (prodCommand === null) {
      throw new Error(
        `Refusing to run: DATABASE_URL host (${host}) is in the prod allowlist but INGEST_TARGET is "${target}". This command does not support production writes; never set the prod URL via .env files.`,
      );
    }
    throw new Error(
      `Refusing to run: DATABASE_URL host (${host}) is in the prod allowlist but INGEST_TARGET is "${target}". Use \`${prodCommand}\` for prod writes; never set the prod URL via .env files.`,
    );
  }
  if (isProdTarget && !isProdHost) {
    throw new Error(
      `Refusing to run: INGEST_TARGET=prod but DATABASE_URL host (${host}) is not in the prod allowlist [${prodHosts.join(", ")}].`,
    );
  }
  if (!isProdHost) {
    return;
  }

  if (unattended) {
    if (isTty) {
      throw new Error(
        `Refusing to run: INGEST_PROD_UNATTENDED=1 was set but stdin is a TTY. The unattended flag exists for the Vercel cron only - never set it in a local shell.`,
      );
    }
    log(
      `[${logPrefix}] PROD WRITE (unattended) host=${host} window=${window.since}..${window.until}`,
    );
    return;
  }

  if (!isTty) {
    throw new Error(
      `Refusing to run: prod write requested but stdin is not a TTY and INGEST_PROD_UNATTENDED is not set. Non-interactive prod writes require INGEST_PROD_UNATTENDED=1 (cron only).`,
    );
  }

  log(
    `\n>>> ABOUT TO WRITE TO PRODUCTION\n` +
      `      host:   ${host}\n` +
      `      window: ${window.since}..${window.until}\n\n` +
      `Type "${PROD_CONFIRMATION_PHRASE}" exactly to continue, or anything else to abort.`,
  );
  const answer = (await prompt("Confirm: ")).trim();
  if (answer !== PROD_CONFIRMATION_PHRASE) {
    throw new Error(
      `Aborted: expected typed confirmation ${JSON.stringify(PROD_CONFIRMATION_PHRASE)}; got ${JSON.stringify(answer)}.`,
    );
  }
  log(`[${logPrefix}] PROD WRITE confirmed - proceeding.`);
}

function parseDatabaseHost(databaseUrl: string): string {
  if (databaseUrl === "") {
    throw new Error(
      `assertProdSafety: DATABASE_URL is empty; cannot evaluate prod-host gate.`,
    );
  }
  try {
    return new URL(databaseUrl).hostname;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `assertProdSafety: DATABASE_URL is not a parseable URL (${message}).`,
      { cause: error },
    );
  }
}
