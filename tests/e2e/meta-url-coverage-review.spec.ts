import { eq } from "drizzle-orm";
import * as schema from "~/lib/db/schema";
import { META_ADS_SOURCE } from "~/lib/ingest/meta-url-matched-spend.types";
import { expect, test } from "./fixtures/e2e-test";

test("opens persisted Meta URL coverage evidence on its dedicated page", async ({
  e2eDb,
  page,
}) => {
  const mapping = await e2eDb.seedUrlMappingScenario();
  const date = e2eDb.dateRange.since;
  let runId: string | undefined;

  try {
    const [run] = await e2eDb.db
      .insert(schema.ingestRuns)
      .values({
        source: META_ADS_SOURCE,
        windowStart: date,
        windowEnd: date,
        startedAt: new Date(`${date}T12:00:00.000Z`),
        finishedAt: new Date(`${date}T12:05:00.000Z`),
        status: "succeeded",
        rowsWritten: 1,
        errorMessage: `${e2eDb.prefix}coverage evidence`,
      })
      .returning({ id: schema.ingestRuns.id });
    if (run === undefined) {
      throw new Error("Expected an E2E Meta ingest run.");
    }
    runId = run.id;

    await e2eDb.db.insert(schema.metaUrlSpendCoverageDiagnostics).values(
      Array.from({ length: 501 }, (_, index) => ({
        ingestRunId: run.id,
        date,
        normalizedDestinationUrl: mapping.row.destinationUrl,
        rawDestinationUrlSample: `${mapping.row.destinationUrl}?utm_source=meta`,
        destinationUrlIndex: 0,
        destinationUrlCount: 1,
        campaignId: `${e2eDb.prefix}campaign`,
        campaignName: `${e2eDb.prefix}Campaign`,
        adSetId: `${e2eDb.prefix}ad-set`,
        adSetName: `${e2eDb.prefix}Ad set`,
        adId: `${e2eDb.prefix}ad-${String(index).padStart(3, "0")}`,
        adName: `${e2eDb.prefix}Ad ${String(index).padStart(3, "0")}`,
        adSpend: "12.00",
        impressions: 120,
        clicks: 12,
        outboundClicks: 10,
        landingPageViews: 8,
        matchStatus: "product_only" as const,
        matchedChannelSlug: "meta",
        matchedCountryCode: "USA",
        matchedProductSlug: "neck_cream",
        matchedCanonicalAdGroupKey: null,
        productMatchCandidates: [
          {
            mappingId: mapping.id,
            channelSlug: "meta",
            countryCode: "USA",
            productSlug: "neck_cream",
            label: mapping.row.label,
          },
        ],
        adGroupMatchCandidates: [],
        reviewReason:
          "The destination URL matches a product mapping but no Attribution ad-group mapping.",
      })),
    );

    const response = await page.goto(
      `/admin/url-mappings?coverageFrom=${date}&coverageTo=${date}&coverageQ=${encodeURIComponent(mapping.row.destinationUrl)}`,
    );
    expect(response?.ok()).toBe(true);
    expect(response?.headers()["cache-control"]).toBe("private, no-store");

    await page.getByRole("link", { name: "Review" }).click();
    await expect(page).toHaveURL(/\/admin\/url-mappings\/coverage-review\?/);
    await expect(
      page.getByRole("heading", { name: "Coverage evidence" }),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Judgement summary")).toBeVisible();
    await expect(page.getByText("Current-state check")).toBeVisible();
    const evidenceDetail = page.getByLabel("Scrollable evidence detail");
    await expect(evidenceDetail).toBeVisible();
    expect(
      await evidenceDetail.evaluate(
        (element): boolean => element.scrollHeight > element.clientHeight,
      ),
    ).toBe(true);
    await expect(page.getByText("501 affected ads")).toBeVisible();
    await expect(
      page.getByText(
        "All affected ads are counted. Spend, clicks, and impressions reflect the first 500 evidence rows; narrow the coverage window for complete metrics.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Find a specific ad" }).click();
    await expect(
      page.getByText("Type at least 3 characters to search 501 affected ads."),
    ).toBeVisible();
    await page
      .getByRole("searchbox", { name: "Search affected ad IDs" })
      .fill(`${e2eDb.prefix}ad-500`);
    await expect(
      page.getByRole("link", {
        name: `Open ad ${e2eDb.prefix}ad-500 in Meta Ads Manager`,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: mapping.row.label, exact: false }),
    ).toBeVisible();
    await expect(
      page.getByText("Would now resolve as product only", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("searchbox", { name: "Search affected ad IDs" }),
    ).toBeFocused();

    await page.getByRole("link", { name: "Back to coverage review" }).click();
    await expect(page).toHaveURL(/\/admin\/url-mappings\?/);
    await expect(page.getByRole("link", { name: "Review" })).toBeVisible();
  } finally {
    if (runId !== undefined) {
      await e2eDb.db
        .delete(schema.ingestRuns)
        .where(eq(schema.ingestRuns.id, runId));
    }
  }
});
