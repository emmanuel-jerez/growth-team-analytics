import {
  type RouteConfig,
  index,
  layout,
  route,
} from "@react-router/dev/routes";

export default [
  route("sign-in/*", "routes/sign-in.tsx"),
  route("robots.txt", "routes/robots[.]txt.ts"),
  route("api/cron/amazon-ingest", "routes/api.cron.amazon-ingest.ts"),
  route(
    "api/cron/attribution-products-ingest",
    "routes/api.cron.attribution-products-ingest.ts",
  ),
  route("api/cron/attribution-ingest", "routes/api.cron.attribution-ingest.ts"),
  route("api/cron/intelligems-sync", "routes/api.cron.intelligems-sync.ts"),
  route("api/meta-token-health", "routes/api.meta-token-health.ts"),
  route(
    "api/cron/meta-url-spend-ingest",
    "routes/api.cron.meta-url-spend-ingest.ts",
  ),
  route("api/cron/northbeam-ingest", "routes/api.cron.northbeam-ingest.ts"),
  route(
    "api/webhooks/gitlab/neon-preview-cleanup",
    "routes/api.webhooks.gitlab.neon-preview-cleanup.ts",
  ),
  route(
    "api/agent-tools/daily-summary",
    "routes/api.agent-tools.daily-summary.ts",
  ),
  route(
    "api/agent-tools/attribution-grid",
    "routes/api.agent-tools.attribution-grid.ts",
  ),
  route(
    "api/agent-tools/channel-targets",
    "routes/api.agent-tools.channel-targets.ts",
  ),
  route(
    "api/agent-tools/ingest-health",
    "routes/api.agent-tools.ingest-health.ts",
  ),
  // Dev-only (404s outside NODE_ENV=development); used by the e2e warmup.
  route("api/dev/server-cache-reset", "routes/api.dev.server-cache-reset.ts"),
  layout("routes/protected.tsx", [
    index("routes/home.tsx"),
    route("attribution", "routes/attribution.tsx"),
    route("attribution/products", "routes/attribution.products.tsx"),
    route("unit-demand", "routes/protected.unit-demand.tsx"),
    // Legacy redirect for old manual CRO admin URLs.
    route("admin/cro-split-tests", "routes/protected.cro-split-tests.tsx"),
    route(
      "admin/intelligems-url-tests",
      "routes/protected.intelligems-url-tests.tsx",
    ),
    route(
      "admin/url-mappings/coverage-review",
      "routes/protected.url-mappings.coverage-review.tsx",
    ),
    route(
      "admin/url-mappings/coverage-ad-search",
      "routes/protected.url-mappings.coverage-ad-search.ts",
    ),
    route("admin/url-mappings", "routes/protected.url-mappings.tsx"),
  ]),
] satisfies RouteConfig;
