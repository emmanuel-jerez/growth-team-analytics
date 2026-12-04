import { mkdir } from "node:fs/promises";
import type { Locator, Page, Response } from "@playwright/test";

import { expect, test } from "./fixtures/e2e-test";

interface Viewport {
  height: number;
  label: string;
  width: number;
}

const viewports: ReadonlyArray<Viewport> = [
  { width: 1224, height: 768, label: "desktop-1224x768" },
  { width: 768, height: 900, label: "narrow-768x900" },
  { width: 390, height: 844, label: "mobile-390x844" },
];

function requireDocumentResponse(response: Response | null): Response {
  expect(response).not.toBeNull();
  if (response === null) throw new Error("Expected a document response.");
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  return response;
}

async function expectGridColumns(
  grid: Locator,
  expectedColumnCount: number,
): Promise<void> {
  await expect(grid).toBeVisible();
  const columnCount = await grid.evaluate((element): number => {
    const template = getComputedStyle(element).gridTemplateColumns;
    return template.split(" ").filter((value) => value.length > 0).length;
  });
  expect(columnCount).toBe(expectedColumnCount);
  expect(
    await grid.evaluate(
      (element): boolean => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
}

async function expectFullWidthLastCard(grid: Locator): Promise<void> {
  const children = grid.locator(":scope > *");
  const firstBox = await children.first().boundingBox();
  const lastBox = await children.last().boundingBox();
  expect(firstBox).not.toBeNull();
  expect(lastBox).not.toBeNull();
  if (firstBox === null || lastBox === null) {
    throw new Error("Expected summary card bounds.");
  }
  expect(lastBox.width).toBeGreaterThan(firstBox.width * 1.8);
}

async function expectPrimaryNavigation(page: Page): Promise<void> {
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(
    1,
  );
  await expect(page.getByRole("group", { name: "Analytics" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Operations" })).toBeVisible();
}

test("balances summary grids and clarifies navigation hierarchy", async ({
  e2eDb,
  page,
}) => {
  const evidenceDirectory =
    "test-results/ui-evidence/responsive-information-hierarchy";
  await mkdir(evidenceDirectory, { recursive: true });
  const consoleErrors: string[] = [];
  const failedSameOriginResponses: string[] = [];
  const failedSameOriginRequests: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.hostname === "127.0.0.1" && response.status() >= 400) {
      failedSameOriginResponses.push(`${response.status()} ${url.pathname}`);
    }
  });
  page.on("requestfailed", (request) => {
    const url = new URL(request.url());
    if (url.hostname === "127.0.0.1") {
      failedSameOriginRequests.push(
        `${url.pathname} ${request.failure()?.errorText ?? "unknown failure"}`,
      );
    }
  });

  const dashboard = await e2eDb.seedDashboardScenario();
  const products = await e2eDb.seedAttributionProductsScenario();
  await e2eDb.seedUrlMappingScenario();
  const productQuery = new URLSearchParams({
    from: products.dates[0],
    to: products.dates[2],
  });
  const coverageQuery = new URLSearchParams({
    coverageFrom: dashboard.dates[0],
    coverageTo: dashboard.dates[2],
  });
  const routes: ReadonlyArray<{ name: string; path: string }> = [
    { name: "revenue", path: "/" },
    { name: "attribution", path: "/attribution?month=2099-01" },
    {
      name: "attribution-products",
      path: `/attribution/products?${productQuery.toString()}`,
    },
    {
      name: "unit-demand",
      path: `/unit-demand?range=custom&from=${dashboard.dates[0]}&to=${dashboard.dates[2]}`,
    },
    {
      name: "url-mappings",
      path: `/admin/url-mappings?${coverageQuery.toString()}`,
    },
    { name: "intelligems", path: "/admin/intelligems-url-tests" },
  ];

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const route of routes) {
      requireDocumentResponse(await page.goto(route.path));
      await expectPrimaryNavigation(page);

      if (
        route.name === "attribution" ||
        route.name === "attribution-products" ||
        route.name === "unit-demand"
      ) {
        const grid = page.locator('[data-metric-summary-count="5"]');
        await expectGridColumns(grid, viewport.width === 390 ? 2 : 5);
        if (viewport.width === 390) await expectFullWidthLastCard(grid);
      }

      if (route.name === "url-mappings") {
        const grid = page.locator('[data-metric-summary-count="9"]');
        await expectGridColumns(grid, viewport.width === 390 ? 2 : 3);
        if (viewport.width === 390) await expectFullWidthLastCard(grid);
      }

      if (route.name === "attribution") {
        const selectedTable = page.getByRole("button", {
          name: "USA Overall Performance",
        });
        await expect(selectedTable).toHaveAttribute("aria-pressed", "true");
        const selectedTableBackground = await selectedTable.evaluate(
          (element): string => getComputedStyle(element).backgroundColor,
        );
        const activeNavigationBackground = await page
          .getByRole("link", { name: "Attribution" })
          .evaluate(
            (element): string => getComputedStyle(element).backgroundColor,
          );
        expect(selectedTableBackground).not.toBe(activeNavigationBackground);
        const tableToggles = page.getByRole("group", {
          name: "Toggle visible tables",
        });
        await expect(
          tableToggles.getByRole("button", { name: "All", exact: true }),
        ).toHaveCSS("border-top-style", "solid");
        await expect(
          tableToggles.getByRole("button", { name: "None", exact: true }),
        ).toHaveCSS("border-top-style", "solid");
      }

      await page.screenshot({
        caret: "initial",
        fullPage: true,
        path: `${evidenceDirectory}/${route.name}-${viewport.label}.png`,
      });
    }
  }

  expect(consoleErrors).toEqual([]);
  expect(failedSameOriginResponses).toEqual([]);
  expect(failedSameOriginRequests).toEqual([]);
});
