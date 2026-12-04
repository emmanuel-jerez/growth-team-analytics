import { mkdir } from "node:fs/promises";
import type { Response } from "@playwright/test";

import { expect, test } from "./fixtures/e2e-test";

function requireDocumentResponse(response: Response | null): Response {
  expect(response).not.toBeNull();
  if (response === null) throw new Error("Expected a document response.");
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  return response;
}

test("keeps theme fallback, wrapped tabs, and count axes correct", async ({
  e2eDb,
  page,
}) => {
  const evidenceDirectory = "test-results/ui-evidence/theme-tabs-chart";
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
  await page.addInitScript(() => {
    const originalGetItem = Storage.prototype.getItem;
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.getItem = function (key: string): string | null {
      if (key === "theme-preference") throw new Error("theme storage denied");
      return originalGetItem.call(this, key);
    };
    Storage.prototype.setItem = function (key: string, value: string): void {
      if (key === "theme-preference") throw new Error("theme storage denied");
      originalSetItem.call(this, key, value);
    };
  });

  const scenario = await e2eDb.seedAttributionProductsScenario();
  await page.setViewportSize({ width: 1224, height: 768 });
  requireDocumentResponse(await page.goto("/"));
  await expect(
    page.getByRole("heading", { name: "Amazon Revenue" }),
  ).toBeVisible();
  const activeMonth = page.getByRole("tab", { selected: true });
  await expect(activeMonth).toBeVisible();
  await expect(activeMonth).toHaveCSS("flex-grow", "0");
  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/revenue-desktop-1224x768.png`,
  });

  const themePage = await page.context().newPage();
  const themeConsoleErrors: string[] = [];
  const themeFailedResponses: string[] = [];
  const themeFailedRequests: string[] = [];
  themePage.on("console", (message) => {
    if (message.type() === "error") themeConsoleErrors.push(message.text());
  });
  themePage.on("response", (response) => {
    const url = new URL(response.url());
    if (url.hostname === "127.0.0.1" && response.status() >= 400) {
      themeFailedResponses.push(`${response.status()} ${url.pathname}`);
    }
  });
  themePage.on("requestfailed", (request) => {
    const url = new URL(request.url());
    if (url.hostname === "127.0.0.1") {
      themeFailedRequests.push(
        `${url.pathname} ${request.failure()?.errorText ?? "unknown failure"}`,
      );
    }
  });
  await themePage.setViewportSize({ width: 1224, height: 768 });
  requireDocumentResponse(await themePage.goto("/"));
  await themePage.evaluate(() =>
    localStorage.setItem("theme-preference", "dark"),
  );
  requireDocumentResponse(await themePage.reload());
  await expect(themePage.locator("html")).toHaveClass(/dark/);
  await themePage.evaluate(() =>
    localStorage.setItem("theme-preference", "light"),
  );
  requireDocumentResponse(await themePage.reload());
  await expect(themePage.locator("html")).not.toHaveClass(/dark/);
  await themePage.close();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(activeMonth).toHaveCSS("flex-grow", "0");
  const tabBox = await activeMonth.boundingBox();
  const panelBox = await page.getByRole("tabpanel").boundingBox();
  expect(tabBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  if (tabBox === null || panelBox === null) {
    throw new Error("Expected active Revenue tab and panel bounds.");
  }
  expect(panelBox.y - (tabBox.y + tabBox.height + 5)).toBeGreaterThan(8);
  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/revenue-mobile-390x844.png`,
  });

  const query = new URLSearchParams({
    from: scenario.dates[0],
    to: scenario.dates[2],
  });
  await page.setViewportSize({ width: 1224, height: 768 });
  requireDocumentResponse(
    await page.goto(`/attribution/products?${query.toString()}`),
  );
  await page.getByRole("button", { name: "Detail-page views" }).click();
  await page.getByRole("button", { name: "Add-to-carts" }).click();
  const countChart = page.getByRole("img", {
    name: "Daily Attribution Products count metrics",
  });
  const numericLabels = (await countChart.locator("text").allTextContents())
    .filter((label) => /^\d+$/.test(label))
    .map(Number);
  expect(numericLabels).toEqual([0, 1, 2, 3]);
  expect(new Set(numericLabels).size).toBe(numericLabels.length);
  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/products-count-desktop-1224x768.png`,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(countChart).toBeVisible();
  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/products-count-mobile-390x844.png`,
  });

  expect(consoleErrors).toEqual([]);
  expect(failedSameOriginResponses).toEqual([]);
  expect(failedSameOriginRequests).toEqual([]);
  expect(themeConsoleErrors).toEqual([]);
  expect(themeFailedResponses).toEqual([]);
  expect(themeFailedRequests).toEqual([]);
});
