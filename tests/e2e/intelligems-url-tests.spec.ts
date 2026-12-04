import type { Response } from "@playwright/test";
import { asc, eq } from "drizzle-orm";
import * as schema from "~/lib/db/schema";
import type { CroSplitTest, CroSplitTestMember } from "~/lib/db/db.types";
import type { E2eDatabase } from "./fixtures/e2e-database.types";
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

async function findCroSplitTestByName(
  e2eDb: E2eDatabase,
  name: string,
): Promise<CroSplitTest | null> {
  const rows = await e2eDb.db
    .select()
    .from(schema.croSplitTests)
    .where(eq(schema.croSplitTests.name, name))
    .limit(1);
  return rows[0] ?? null;
}

async function membersForCroSplitTest(
  e2eDb: E2eDatabase,
  testId: string,
): Promise<CroSplitTestMember[]> {
  return await e2eDb.db
    .select()
    .from(schema.croSplitTestMembers)
    .where(eq(schema.croSplitTestMembers.testId, testId))
    .orderBy(asc(schema.croSplitTestMembers.createdAt));
}

test("redirects the legacy CRO split tests URL with private, no-store", async ({
  page,
}) => {
  const finalResponse = requireDocumentResponse(
    await page.goto("/admin/cro-split-tests?q=legacy-cro-check"),
  );
  expectPrivateNoStore(finalResponse);

  const redirectResponse = await finalResponse
    .request()
    .redirectedFrom()
    ?.response();
  expect(redirectResponse, "expected a redirect response").not.toBeNull();
  expect(redirectResponse).not.toBeUndefined();
  if (redirectResponse === null || redirectResponse === undefined) {
    throw new Error("Expected the legacy CRO URL to respond with a redirect.");
  }
  expect(redirectResponse.status()).toBeGreaterThanOrEqual(300);
  expect(redirectResponse.status()).toBeLessThan(400);
  expectPrivateNoStore(redirectResponse);

  const finalUrl = new URL(page.url());
  expect(finalUrl.pathname).toBe("/admin/intelligems-url-tests");
  expect(finalUrl.searchParams.get("q")).toBe("legacy-cro-check");
  await expect(
    page.getByRole("heading", { name: "Intelligems URL tests" }),
  ).toBeVisible();
});

test("renders seeded Intelligems experiences and filters by search and status", async ({
  e2eDb,
  page,
}) => {
  const scenario = await e2eDb.seedIntelligemsReviewScenario();
  const search = encodeURIComponent(scenario.searchToken);

  const response = requireDocumentResponse(
    await page.goto(`/admin/intelligems-url-tests?q=${search}`),
  );
  expectPrivateNoStore(response);

  await expect(
    page.getByRole("heading", { name: "Intelligems URL tests" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: scenario.readyExperienceName }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: scenario.gapExperienceName }),
  ).toBeVisible();

  // Search narrows to one experience.
  await page.goto(
    `/admin/intelligems-url-tests?q=${encodeURIComponent(scenario.readyExperienceName)}`,
  );
  await expect(
    page.getByRole("heading", { name: scenario.readyExperienceName }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: scenario.gapExperienceName }),
  ).toHaveCount(0);

  // Status filter: only rows needing review.
  await page.goto(
    `/admin/intelligems-url-tests?q=${search}&status=needs_review`,
  );
  await expect(
    page.getByRole("heading", { name: scenario.gapExperienceName }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: scenario.readyExperienceName }),
  ).toHaveCount(0);

  // The unmapped variant surfaces its mapping mismatch in the details view.
  await page.getByRole("button", { name: "Review details" }).click();
  await expect(
    page.getByText(
      "No active product URL mapping matches this Intelligems destination URL.",
    ),
  ).toBeVisible();

  // Status filter: only rows that are ready.
  await page.goto(`/admin/intelligems-url-tests?q=${search}&status=ready`);
  await expect(
    page.getByRole("heading", { name: scenario.readyExperienceName }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: scenario.gapExperienceName }),
  ).toHaveCount(0);

  // A search with no matches shows the empty state.
  await page.goto(`/admin/intelligems-url-tests?q=${search}no-such-experience`);
  await expect(
    page.getByText("No synced Intelligems URL test rows match these filters."),
  ).toBeVisible();
});

test("reconciles a ready Intelligems experience into a CRO split test", async ({
  e2eDb,
  page,
}) => {
  const scenario = await e2eDb.seedIntelligemsReviewScenario();

  await page.goto(
    `/admin/intelligems-url-tests?q=${encodeURIComponent(scenario.readyExperienceName)}`,
  );
  await expect(page.getByText("Operations write access")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: scenario.readyExperienceName }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Review details" }).click();
  await expect(page.getByText("Outside initial rollout")).toBeVisible();
  await page.getByRole("button", { name: "Reconcile with Meta" }).click();

  const previewRegion = page.getByRole("region", {
    name: `Reconciliation preview for ${scenario.readyExperienceName}`,
  });
  await expect(previewRegion).toBeVisible();
  await expect(
    previewRegion.getByRole("heading", { name: "Confirm new CRO test" }),
  ).toBeVisible();

  await previewRegion.getByRole("button", { name: "Create CRO test" }).click();
  await expect(
    page.getByText("CRO split test inferred from synced Intelligems data."),
  ).toBeVisible();

  const createdTest = await findCroSplitTestByName(
    e2eDb,
    scenario.readyExperienceName,
  );
  expect(createdTest).not.toBeNull();
  if (createdTest === null) {
    throw new Error("Expected the reconciled CRO split test to be persisted.");
  }
  expect(createdTest.productSlug).toBe("neck_cream");
  expect(createdTest.channelSlug).toBe("meta");
  expect(createdTest.controlUrl).toBe(scenario.controlUrl);
  expect(createdTest.status).toBe("draft");
  expect(createdTest.version).toBe(1);
  expect(createdTest.createdByClerkUserId).toBe("local-dev");

  const members = await membersForCroSplitTest(e2eDb, createdTest.id);
  expect(members).toHaveLength(2);
  const controlMember = members.find((member) => member.role === "control");
  const variantMember = members.find((member) => member.role === "variant");
  expect(controlMember).toBeDefined();
  expect(variantMember).toBeDefined();
  if (controlMember === undefined || variantMember === undefined) {
    throw new Error("Expected control and variant reconciled members.");
  }
  expect(controlMember.destinationUrl).toBe(scenario.controlUrl);
  expect(controlMember.splitPercentage).toBe("50.00");
  expect(variantMember.destinationUrl).toBe(scenario.variantUrl);
  expect(variantMember.splitPercentage).toBe("50.00");
});
