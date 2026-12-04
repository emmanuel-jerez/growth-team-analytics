# Route Modules

Use `docs/code-map.md` as the navigation aid for route boundaries, dashboard
model logic, ingest lifecycle code, database invariants, and safe edit paths.

## Structure

- Keep loaders, actions, headers, and route-level composition in the route
  module.
- Route-local types live beside the route module in a `*.types.ts` file.
- Move reusable domain logic into `app/lib/` or route-adjacent helpers instead
  of duplicating it across route modules.
- Thinning a route module must not create a new overloaded route-adjacent view.
  Route UI should still be decomposed into focused components and helper
  modules when it contains distinct tables, forms, modals, widgets, or stateful
  interactions.

## Protected Routes

Routes mounted under `app/routes/protected.tsx` must export a `headers`
function returning `Cache-Control: private, no-store`.

- Omitting `headers` is not acceptable for protected routes.
- Never return `s-maxage`, `public`, or `stale-while-revalidate` from protected
  routes.
- Read `docs/route-cache-policy.md` when touching any protected route or route
  mounted below `protected.tsx`.

## Cron Routes

For Vercel-specific route settings such as `maxDuration`, keep
`export const config = { ... }` as a direct exported object literal in the route
module.

- Do not wrap the config in `as const`.
- Do not reference another constant or compute the config value.
- For duration-sensitive cron route changes, verify with `pnpm build` or the
  narrower `pnpm vercel:check-cron-config` guardrail when appropriate.

## Related Rules

- Load `rules/react.md` for `.tsx` routes, React components, hooks, or route UI.
- Load `rules/api-routes.md` for API-style route handlers and response shapes.
- Load `rules/db-ingest.md` for database-backed, analytics, ingest, or cron
  route behavior.
- Load `rules/playwright-visual.md` for rendered UI or styling changes where
  layout, interaction feedback, or responsive behavior could change.
