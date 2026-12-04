import { mkdir } from "node:fs/promises";
import type { Response } from "@playwright/test";

import { expect, test } from "./fixtures/e2e-test";

function requireDocumentResponse(response: Response | null): Response {
  expect(response, "expected a document response").not.toBeNull();
  if (response === null) {
    throw new Error("Expected a document response.");
  }
  expect(response.ok()).toBe(true);
  return response;
}

test("renders and operates the protected Attribution Products report", async ({
  e2eDb,
  page,
}) => {
  const evidenceDirectory = "test-results/ui-evidence";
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

  const scenario = await e2eDb.seedAttributionProductsScenario();
  const query: URLSearchParams = new URLSearchParams({
    from: scenario.dates[0],
    to: scenario.dates[2],
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const response = requireDocumentResponse(
    await page.goto(`/attribution/products?${query.toString()}`),
  );
  expect(response.headers()["cache-control"]).toBe("private, no-store");

  await expect(
    page.getByRole("heading", { name: "Campaign product report" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Products" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator('select[name="campaign"]')).toContainText(
    scenario.campaignId,
  );
  const dateFilters = page.getByRole("form", { name: "Date filters" });
  await expect(dateFilters.locator('input[name="from"]')).toHaveValue(
    scenario.dates[0],
  );
  await expect(dateFilters.locator('input[name="to"]')).toHaveValue(
    scenario.dates[2],
  );
  await dateFilters.locator('input[name="to"]').fill(scenario.dates[1]);
  const campaignSearch = page.getByRole("combobox", {
    name: "Search campaigns",
  });
  await campaignSearch.fill("NECKCREAM");
  const campaignResults = page.getByRole("listbox");
  await expect(campaignResults).toBeVisible();
  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/attribution-products-search-desktop-1440x900.png`,
  });
  await campaignResults
    .getByRole("option", { name: new RegExp(scenario.campaignId) })
    .click();
  await expect(page).toHaveURL((url) =>
    (url.searchParams.get("campaign") ?? "").includes(scenario.campaignId),
  );
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("to") === scenario.dates[2],
  );
  await expect(dateFilters.locator('input[name="to"]')).toHaveValue(
    scenario.dates[1],
  );
  await expect(page.getByRole("button", { name: "Apply" })).toBeVisible();
  await expect(page.getByText("$169.95").first()).toBeVisible();
  await expect(page.getByText("E2E Neck Firming Cream")).toBeVisible();
  await expect(page.getByText("E2E Neck Cream Two Pack")).toBeVisible();
  await expect(page.getByText("Unmapped internal product")).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: "Daily Attribution Products count metrics",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Daily Attribution Products sales" }),
  ).toBeVisible();

  const addToCartsToggle = page.getByRole("button", {
    name: "Add-to-carts",
  });
  await addToCartsToggle.click();
  await expect(addToCartsToggle).toHaveAttribute("aria-pressed", "false");
  await addToCartsToggle.click();
  await expect(addToCartsToggle).toHaveAttribute("aria-pressed", "true");

  const search = page.getByRole("searchbox", {
    name: "Search attributed products",
  });
  await search.fill("ASIN002");
  await expect(page.getByText("E2E Neck Cream Two Pack")).toBeVisible();
  await expect(page.getByText("E2E Neck Firming Cream")).toHaveCount(0);
  await search.fill("");

  const productSort = page.getByRole("button", {
    name: "Product",
    exact: true,
  });
  await productSort.focus();
  await page.keyboard.press("Enter");
  await expect(productSort.locator("xpath=ancestor::th")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );

  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/attribution-products-desktop-1440x900.png`,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { name: "Campaign product report" }),
  ).toBeVisible();
  await expect(page.getByText(/E2E Long Unmapped Product Title/)).toBeVisible();
  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/attribution-products-mobile-390x844.png`,
  });

  expect(consoleErrors).toEqual([]);
  expect(failedSameOriginResponses).toEqual([]);
  expect(failedSameOriginRequests).toEqual([]);
});
