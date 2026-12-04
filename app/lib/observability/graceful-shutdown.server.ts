/**
 * Graceful SIGTERM shutdown for the Node server runtime.
 *
 * Vercel sends SIGTERM when it scales down an idle function instance. Without
 * a handler the process is killed with exit code 143, and Vercel records an
 * error-level "Application exited with code 143 (SIGTERM)" log line on every
 * scale-down even when all requests completed successfully. Flushing Sentry
 * and exiting 0 keeps those shutdowns out of error logs and alerting.
 *
 * The database client needs no teardown here: it uses the Neon HTTP driver,
 * which holds no persistent connections.
 */

const SENTRY_FLUSH_TIMEOUT_MS = 2_000;

interface SigtermHandlerOptions {
  readonly exit: (code: number) => void;
  readonly flush: (timeoutMs: number) => Promise<boolean>;
  readonly log: (message: string) => void;
}

export function createSigtermHandler(
  options: SigtermHandlerOptions,
): () => void {
  return () => {
    options.log(
      "[server] SIGTERM received; flushing Sentry and exiting cleanly",
    );
    void options
      .flush(SENTRY_FLUSH_TIMEOUT_MS)
      .catch(() => false)
      .then(() => {
        options.exit(0);
      });
  };
}

/**
 * Guard against duplicate listeners across module re-evaluation (Vite dev SSR
 * reloads re-run entry.server, but the process object persists).
 */
const REGISTERED_FLAG = Symbol.for(
  "growth-team-analytics.gracefulShutdownRegistered",
);

export function registerGracefulShutdown(): void {
  if (Reflect.get(globalThis, REGISTERED_FLAG) === true) {
    return;
  }
  Reflect.set(globalThis, REGISTERED_FLAG, true);

  process.once(
    "SIGTERM",
    createSigtermHandler({
      exit: (code) => process.exit(code),
      // Imported lazily so importing this module (e.g. from tests) does not
      // pull in the Sentry server SDK and its OpenTelemetry dependency tree.
      flush: async (timeoutMs) => {
        const Sentry = await import("@sentry/react-router");
        return Sentry.flush(timeoutMs);
      },
      log: (message) => console.log(message),
    }),
  );
}
