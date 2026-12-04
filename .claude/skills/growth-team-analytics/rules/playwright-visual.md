# Playwright Visual Verification

Use this rule for frontend work that changes rendered UI, layout, styling,
interaction behavior, or client-side visual feedback.

## When To Use Playwright

After implementing frontend changes, use Playwright to inspect the affected UI
when the change impacts:

- Routes, components, dashboards, forms, tables, charts, cards, menus, tabs, or
  modals.
- Tailwind classes, layout, spacing, color, typography, responsive behavior, or
  hover/focus states.
- Client interactions where visual feedback matters.

Do not use Playwright for purely server-side changes, data-only changes,
copy-only changes with no layout risk, or non-rendered tests/helpers unless the
user asks for visual validation.

## Workflow

1. Start or reuse the local dev server with `pnpm`. If the route needs
   database-backed loaders, use `bws-env` and run the dev server with the
   BWS-injected dev `DATABASE_URL` instead of a dummy or unit-test fallback.
2. Open the affected route in Playwright.
3. Capture at least one desktop screenshot.
4. Capture a mobile-width screenshot when the UI is responsive or
   layout-sensitive.
5. Interact with changed controls, menus, tabs, filters, or forms.
6. Check for visual regressions: overlap, clipping, unreadable text, broken
   spacing, invisible states, layout shift, console errors, and failed network
   requests.
7. Fix issues found by inspection and repeat until the changed surface looks
   correct.

## Expectations

- Prefer visual inspection over assuming JSX/CSS is correct.
- Treat screenshots as feedback, not as proof by themselves.
- For dashboards and data-heavy views, verify dense states and
  empty/loading/error states when practical.
- The BWS-backed dev database is available for route rendering and can be reset
  from production. Use it liberally before declaring database-backed visual
  inspection blocked.
- If authentication, missing seed data, or another non-database issue blocks
  inspection after using the dev database where appropriate, report that
  clearly and run the best available fallback verification.
- Include the Playwright route, viewport, and any limitations in the final
  response.

## Commands

Use project scripts if available. Otherwise inspect the repo-local Playwright
setup with:

```sh
pnpm exec playwright --help
```
