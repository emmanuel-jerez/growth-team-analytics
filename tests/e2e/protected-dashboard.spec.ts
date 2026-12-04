import { mkdir } from "node:fs/promises";
import type { Response } from "@playwright/test";
import type { E2eDashboardScenario } from "./fixtures/e2e-database.types";
import { expect, test } from "./fixtures/e2e-test";

function requireDocumentResponse(response: Response | null): Response {
  expect(response, "expected a document response").not.toBeNull();
  if (response === null) {
    throw new Error("Expected a document response.");
  }
  expect(response.ok()).toBe(true);
  return response;
}

function expectPrivateNoStore(response: Response): void {
  expect(response.headers()["cache-control"]).toBe("private, no-store");
}

function monthParamForScenario(scenario: E2eDashboardScenario): string {
  return scenario.dates[0].slice(0, 7);
}

function firstCanonicalAdGroupKey(scenario: E2eDashboardScenario): string {
  const firstRow = scenario.adGroupPerformanceRows[0];
  if (firstRow === undefined) {
    throw new Error("Expected the dashboard fixture to seed an ad-group row.");
  }
  return firstRow.canonicalAdGroupKey;
}

function firstAdGroupName(scenario: E2eDashboardScenario): string {
  const adGroupName = scenario.attributionPerformanceRows[0]?.adGroupName;
  if (adGroupName === undefined || adGroupName === null) {
    throw new Error(
      "Expected the dashboard fixture to seed a named attribution row.",
    );
  }
  return adGroupName;
}

function monthDayLabel(isoDate: string): string {
  const [, month, day] = isoDate.split("-");
  if (month === undefined || day === undefined) {
    throw new Error(`Expected an ISO date, received ${isoDate}.`);
  }
  return `${Number.parseInt(month, 10)}/${Number.parseInt(day, 10)}`;
}

function reportingDateLabel(isoDate: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${isoDate}T00:00:00.000Z`));
}

function customRangeLabel(scenario: E2eDashboardScenario): string {
  return `${reportingDateLabel(scenario.dates[0])} - ${reportingDateLabel(scenario.dates[2])}`;
}

test("renders the protected Amazon revenue dashboard from seeded summary data", async ({
  e2eDb,
  page,
}) => {
  const scenario = await e2eDb.seedDashboardScenario();

  const response = requireDocumentResponse(await page.goto("/"));
  expectPrivateNoStore(response);

  await expect(
    page.getByRole("heading", { name: "Amazon Revenue" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Revenue" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("link", { name: "Attribution" })).toBeVisible();
  await expect(page.getByText("Amazon SP-API · daily_summary")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Daily revenue", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(monthDayLabel(scenario.dates[0])).first(),
  ).toBeVisible();
  await expect(page.getByText("$415").first()).toBeVisible();
});

test("renders the attribution summary dashboard and table visibility state", async ({
  e2eDb,
  page,
}) => {
  const scenario = await e2eDb.seedDashboardScenario();
  // A custom range scoped to this worker's reserved dates keeps the KPI
  // values deterministic while other workers seed the same fixture month.
  const windowLabel = customRangeLabel(scenario);

  const response = requireDocumentResponse(
    await page.goto(
      `/attribution?range=custom&from=${scenario.dates[0]}&to=${scenario.dates[2]}`,
    ),
  );
  expectPrivateNoStore(response);

  await expect(
    page.getByRole("heading", { name: `Attribution · ${windowLabel}` }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Attribution" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByText("Amazon Attribution")).toBeVisible();
  await expect(page.getByText("Amazon revenue").first()).toBeVisible();
  await expect(page.getByText("$1,236").first()).toBeVisible();
  await expect(page.getByText("Meta revenue with BRB")).toBeVisible();
  await expect(page.getByText("$130").first()).toBeVisible();
  await expect(page.getByText("TikTok revenue with BRB")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "TikTok USA · Neck Cream" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Daily Performance" }),
  ).toBeVisible();
  await expect(page.getByText(`${windowLabel} · 3 days`)).toBeVisible();
  await expect(page.locator('input[name="from"]')).toBeVisible();
  await expect(page.locator('input[name="to"]')).toBeVisible();
  await expect(page.locator('select[name="month"]')).toHaveCount(0);

  await page.locator('select[name="range"]').selectOption("month");
  await expect(page.locator('select[name="month"]')).toBeVisible();
  await expect(page.locator('input[name="from"]')).toHaveCount(0);

  await page.locator('select[name="range"]').selectOption("custom");
  await expect(page.locator('select[name="month"]')).toHaveCount(0);
  await expect(page.locator('input[name="from"]')).toBeVisible();
  await expect(page.locator('input[name="to"]')).toBeVisible();

  const summaryTrendChart = page.getByRole("img", {
    name: "Daily revenue, spend, and Attribution trend",
  });
  await expect(summaryTrendChart).toBeVisible();
  const metaRevenueToggle = page.getByRole("button", {
    name: "Meta Attribution revenue (BRB)",
  });
  await expect(
    page.getByRole("button", { name: "TikTok Attribution revenue (BRB)" }),
  ).toHaveCount(0);
  await expect(metaRevenueToggle).toHaveAttribute("aria-pressed", "true");
  // The aggregate Attribution line is intentionally omitted while it exactly
  // matches the Meta-only revenue in this fixture window.
  await expect(
    page.getByRole("button", {
      name: "Attribution revenue (BRB)",
      exact: true,
    }),
  ).toHaveCount(0);
  await metaRevenueToggle.click();
  await expect(metaRevenueToggle).toHaveAttribute("aria-pressed", "false");
  await metaRevenueToggle.click();
  await expect(metaRevenueToggle).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("img", {
      name: "Daily scoped efficiency and Attribution ROAS trend",
    }),
  ).toBeVisible();

  await summaryTrendChart.locator('circle[tabindex="0"]').first().hover();
  await expect(page.getByRole("tooltip")).toBeVisible();

  await page.getByRole("button", { name: "None", exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("tables"))
    .toBe("");
  await expect(
    page.getByRole("region", { name: "No tables selected" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("tables"))
    .toBeNull();
  await expect(
    page.getByRole("heading", { name: "Daily Performance" }),
  ).toBeVisible();
});

test("records the representative UI verification matrix", async ({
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

  const scenario = await e2eDb.seedDashboardScenario();
  const monthParam = monthParamForScenario(scenario);
  await page.setViewportSize({ width: 1440, height: 900 });

  const response = requireDocumentResponse(
    await page.goto(`/attribution?month=${monthParam}`),
  );
  expectPrivateNoStore(response);
  await expect(
    page.getByRole("heading", { name: "Attribution · January 2099" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "None", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "No tables selected" }),
  ).toBeVisible();
  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/attribution-desktop-1440x900.png`,
  });

  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Daily Performance" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { name: "Attribution · January 2099" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "None", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    fullPage: true,
    path: `${evidenceDirectory}/attribution-mobile-390x844.png`,
  });

  expect(consoleErrors).toEqual([]);
  expect(failedSameOriginResponses).toEqual([]);
  expect(failedSameOriginRequests).toEqual([]);
});

test("expands the sole selected summary chart to the available width", async ({
  e2eDb,
  page,
}) => {
  const scenario = await e2eDb.seedDashboardScenario();
  const monthParam = monthParamForScenario(scenario);

  await page.goto(`/attribution?month=${monthParam}`);
  await page
    .getByRole("button", { name: "Amazon revenue ÷ mapped Meta/USA spend" })
    .click();
  await page
    .getByRole("button", { name: "Meta Attribution ROAS (BRB)" })
    .click();

  const summaryTrendChart = page.getByRole("img", {
    name: "Daily revenue, spend, and Attribution trend",
  });
  const chartCard = summaryTrendChart.locator("xpath=ancestor::section[1]");
  const chartBounds = await chartCard.boundingBox();
  const viewport = page.viewportSize();
  expect(chartBounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  if (chartBounds === null || viewport === null) {
    throw new Error("Expected a rendered chart card and browser viewport.");
  }
  expect(chartBounds.width).toBeGreaterThan(viewport.width * 0.8);
});

test("hides disabled TikTok dashboard surfaces", async ({ e2eDb, page }) => {
  const scenario = await e2eDb.seedDashboardScenario();
  const monthParam = monthParamForScenario(scenario);

  await page.goto(`/attribution?month=${monthParam}`);
  await expect(page.getByText("TikTok revenue with BRB")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "TikTok Attribution revenue (BRB)" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "TikTok USA · Neck Cream" }),
  ).toHaveCount(0);

  await page.goto(
    `/attribution?month=${monthParam}&level=adgroups&table=tiktok-usa-eye-gel`,
  );
  await expect(
    page.getByRole("heading", { name: "Meta USA · Neck Cream" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "TikTok USA · Eye Gel" }),
  ).toHaveCount(0);
});

test("renders the attribution ad-group view from search params", async ({
  e2eDb,
  page,
}) => {
  const scenario = await e2eDb.seedDashboardScenario();
  const monthParam = monthParamForScenario(scenario);
  const canonicalAdGroupKey = firstCanonicalAdGroupKey(scenario);

  const response = requireDocumentResponse(
    await page.goto(
      `/attribution?month=${monthParam}&level=adgroups&table=meta-usa-neck&adgroup=${encodeURIComponent(
        canonicalAdGroupKey,
      )}`,
    ),
  );
  expectPrivateNoStore(response);

  await expect
    .poll(() => new URL(page.url()).searchParams.get("adgroup"))
    .toBe(canonicalAdGroupKey);
  await expect(page.getByRole("tab", { name: "Ad groups" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Meta USA · Neck Cream" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: firstAdGroupName(scenario) }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("$78 spend").first()).toBeVisible();
  await expect(page.getByText("48 clicks").first()).toBeVisible();
  await expect(page.getByText("$130 rev").first()).toBeVisible();
  const trendChart = page.getByRole("img", {
    name: "Daily ad group spend and Attribution revenue trend",
  });
  await expect(trendChart).toBeVisible();

  // Re-enter the point on retry: a hover that lands before hydration emits no
  // pointerenter again while the mouse stays put.
  await expect(async () => {
    await page.mouse.move(0, 0);
    await trendChart.locator('circle[tabindex="0"]').first().hover();
    await expect(page.getByRole("tooltip")).toBeVisible({ timeout: 1000 });
  }).toPass();

  const spendToggle = page.getByRole("button", { name: "Ad spend" });
  await expect(spendToggle).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Attribution clicks" }).click();
  await expect(
    page.getByRole("img", { name: "Daily ad group Attribution funnel trend" }),
  ).toBeVisible();
  await spendToggle.click();
  await expect(spendToggle).toHaveAttribute("aria-pressed", "false");
});
