import * as Sentry from "@sentry/react-router";
import process from "node:process";

const DEFAULT_SENTRY_TRACES_SAMPLE_RATE = 0.2;

const isSentryEnabled = process.env.VERCEL_ENV === "production";
const tracesSampleRate = readSentryTracesSampleRate(
  process.env.SENTRY_TRACES_SAMPLE_RATE,
);

function readSentryTracesSampleRate(value) {
  if (value === undefined || value.trim() === "") {
    return DEFAULT_SENTRY_TRACES_SAMPLE_RATE;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    return DEFAULT_SENTRY_TRACES_SAMPLE_RATE;
  }

  return parsed;
}

Sentry.init({
  enabled: isSentryEnabled,
  dsn: "https://0123456789abcdef0123456789abcdef@o0.ingest.us.sentry.io/1000000",
  environment: "production",

  // Adds request headers and IP for users, for more info visit:
  // https://docs.sentry.io/platforms/javascript/guides/react-router/configuration/options/#sendDefaultPii
  sendDefaultPii: false,

  // Enable logs to be sent to Sentry
  enableLogs: true,
  tracesSampleRate,

  // Set up performance monitoring
  beforeSend(event) {
    // Filter out 404s from error reporting
    if (event.exception) {
      const error = event.exception.values?.[0];
      if (
        error?.type === "NotFoundException" ||
        error?.value?.includes("404")
      ) {
        return null;
      }
    }
    return event;
  },
});
