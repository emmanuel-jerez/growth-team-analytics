import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    include: ["app/**/*.db.test.{ts,tsx}"],
    globals: true,
    testTimeout: 30_000,
    // The db suite runs against the shared BWS dev database. Several
    // functions under test answer global "latest" questions (newest ingest
    // run, newest coverage diagnostics, full Intelligems sync), so files
    // running in parallel see and mutate each other's fixtures — e.g. the
    // Intelligems sync DAO deletes every experience snapshot missing from
    // its payload. Files must run one at a time.
    fileParallelism: false,
  },
});
