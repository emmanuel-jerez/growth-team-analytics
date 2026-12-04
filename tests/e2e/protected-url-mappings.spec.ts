import type { Response } from "@playwright/test";
import { asc, eq } from "drizzle-orm";
import * as schema from "~/lib/db/schema";
import type { DestinationUrlMapping } from "~/lib/db/db.types";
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

async function findMappingByUrl(
  e2eDb: E2eDatabase,
  destinationUrl: string,
): Promise<DestinationUrlMapping | null> {
  const rows = await e2eDb.db
    .select()
    .from(schema.destinationUrlMappings)
    .where(eq(schema.destinationUrlMappings.destinationUrl, destinationUrl))
    .limit(1);
  return rows[0] ?? null;
}

async function snapshotOperationsForMapping(
  e2eDb: E2eDatabase,
  mappingId: string,
): Promise<string[]> {
  const rows = await e2eDb.db
    .select({ operation: schema.destinationUrlMappingSnapshots.operation })
    .from(schema.destinationUrlMappingSnapshots)
    .where(eq(schema.destinationUrlMappingSnapshots.mappingId, mappingId))
    .orderBy(asc(schema.destinationUrlMappingSnapshots.mappingVersion));
  return rows.map((row): string => row.operation);
}

test("creates and updates a destination URL mapping through the admin UI", async ({
  e2eDb,
  page,
}) => {
  const label = `${e2eDb.prefix}URL mapping create`;
  const updatedLabel = `${e2eDb.prefix}URL mapping updated`;
  const destinationUrl = `https://e2e.example.test/${e2eDb.prefix}url-mapping-create`;
  const createNotes = `${e2eDb.prefix}created from Playwright`;
  const updateNotes = `${e2eDb.prefix}updated from Playwright`;
  const search = encodeURIComponent(e2eDb.prefix);

  const response = requireDocumentResponse(
    await page.goto(`/admin/url-mappings?mode=create&q=${search}`),
  );
  expectPrivateNoStore(response);

  await expect(
    page.getByRole("heading", { name: "Destination URL mappings" }),
  ).toBeVisible();
  await expect(page.getByText("Operations write access")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Create mapping" }),
  ).toBeVisible();

  const mappingsTable = page.getByRole("table");
  await expect(
    mappingsTable.getByRole("columnheader", { name: "Updated" }),
  ).toHaveAttribute("aria-sort", "descending");
  for (const column of ["URL", "Bucket", "Status", "Updated", "Version"]) {
    await mappingsTable.getByRole("button", { name: column }).click();
    await expect(
      mappingsTable.getByRole("columnheader", { name: column }),
    ).not.toHaveAttribute("aria-sort", "none");
  }

  const createForm = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Create mapping" }),
  });

  await createForm.getByLabel("Destination URL").fill(destinationUrl);
  await createForm.getByLabel("Channel").selectOption("meta");
  await createForm.getByLabel("Country").selectOption("USA");
  await createForm.getByLabel("Product").selectOption("neck_cream");
  await createForm.getByLabel("Label").fill(label);
  await createForm.getByLabel("Notes").fill(createNotes);
  await createForm
    .getByLabel("Change reason")
    .fill(`${e2eDb.prefix}initial URL mapping coverage`);

  await page.getByRole("button", { name: "Create mapping" }).click();

  await expect(page.getByText("Mapping created.")).toBeVisible();
  await expect(page.getByRole("link", { name: label })).toBeVisible();

  const createdMapping = await findMappingByUrl(e2eDb, destinationUrl);
  expect(createdMapping).not.toBeNull();
  if (createdMapping === null) {
    throw new Error("Expected created URL mapping to be persisted.");
  }
  expect(createdMapping.label).toBe(label);
  expect(createdMapping.notes).toBe(createNotes);
  expect(createdMapping.channelSlug).toBe("meta");
  expect(createdMapping.countryCode).toBe("USA");
  expect(createdMapping.productSlug).toBe("neck_cream");
  expect(createdMapping.status).toBe("active");
  expect(createdMapping.version).toBe(1);

  await page.getByRole("link", { name: label }).click();
  await expect(
    page.getByRole("heading", { name: "Edit mapping" }),
  ).toBeVisible();
  const editForm = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Edit mapping" }),
  });
  await expect(editForm.getByLabel("Destination URL")).toHaveValue(
    destinationUrl,
  );
  await expect(page.getByRole("button", { name: "No changes" })).toBeDisabled();

  await editForm.getByLabel("Label").fill(updatedLabel);
  await editForm.getByLabel("Notes").fill(updateNotes);
  await editForm
    .getByLabel("Change reason")
    .fill(`${e2eDb.prefix}verify URL mapping update coverage`);
  await page.getByRole("button", { name: "Save changes" }).click();

  await expect(page.getByText("Mapping updated.")).toBeVisible();
  await expect(page.getByRole("link", { name: updatedLabel })).toBeVisible();
  await expect(page.getByText("Version 2").first()).toBeVisible();
  await expect(page.getByText("local-dev@beautyco.local").first()).toBeVisible();

  const updatedMapping = await findMappingByUrl(e2eDb, destinationUrl);
  expect(updatedMapping).not.toBeNull();
  if (updatedMapping === null) {
    throw new Error("Expected updated URL mapping to be persisted.");
  }
  expect(updatedMapping.id).toBe(createdMapping.id);
  expect(updatedMapping.label).toBe(updatedLabel);
  expect(updatedMapping.notes).toBe(updateNotes);
  expect(updatedMapping.version).toBe(2);
  expect(updatedMapping.updatedByClerkUserId).toBe("local-dev");
  expect(updatedMapping.updatedByEmail).toBe("local-dev@beautyco.local");

  await expect
    .poll(() => snapshotOperationsForMapping(e2eDb, createdMapping.id))
    .toEqual(["create", "update"]);
});
