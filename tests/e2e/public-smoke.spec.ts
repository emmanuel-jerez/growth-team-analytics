import { expect, test } from "@playwright/test";

test("serves the robots policy through the browser stack", async ({ page }) => {
  const response = await page.goto("/robots.txt");

  expect(response?.ok()).toBe(true);
  await expect(page.locator("body")).toContainText("User-agent: *");
  await expect(page.locator("body")).toContainText("Disallow: /");
});
