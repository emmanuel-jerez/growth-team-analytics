# Route cache policy

## Rule

Every route mounted under [`app/routes/protected.tsx`](../app/routes/protected.tsx)
must export a `headers` function that returns
`Cache-Control: private, no-store`.

- Omitting the `headers` export is **not** allowed — it leaves the route at
  the mercy of whatever default the framework or platform sets, which is
  exactly the failure mode MR !72 hit.
- Anything containing `s-maxage`, `public`, or `stale-while-revalidate` is
  forbidden on protected routes.

## Why

In MR
[!72](https://gitlab.com/beauty-co/growth-team-analytics/-/merge_requests/72)
we discovered that `/attribution` and `/` were returning
`Cache-Control: public, s-maxage=300, stale-while-revalidate=...`. Vercel's
edge cache happily stored the rendered HTML as a public asset and served it
to logged-out visitors — Clerk's middleware never ran for cache hits, so
authenticated content leaked.

The fix was to switch both routes to `private, no-store`. The lesson: any
public-cacheable directive on a protected route is a security bug, not a
performance optimization.

## Where caching is safe

Public routes that render no per-user data:

- `sign-in` and any other Clerk auth pages
- `robots.txt`
- Future fully-public marketing pages

These are the only places `s-maxage` / `public` / `stale-while-revalidate`
belong.

## Enforcement

A vitest guardrail at
[`app/routes/protected-route-cache.test.ts`](../app/routes/protected-route-cache.test.ts)
parses `app/routes.ts`, finds every route mounted under `protected.tsx`,
imports its module, and fails CI if the route omits a `headers` export or if
that export returns a public-cacheable `Cache-Control`. If you hit that
failure, this is the rule it's enforcing.
