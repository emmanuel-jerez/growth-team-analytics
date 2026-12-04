// @vitest-environment jsdom

import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createMemoryRouter,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DestinationUrlMapping,
  DestinationUrlMappingSnapshot,
} from "~/lib/db/db.types";
import { emptyMetaUrlCoverageReview } from "~/lib/meta-url-coverage/coverage-review";
import type {
  MetaUrlCoverageAlertSummary,
  MetaUrlCoverageReview,
  MetaUrlCoverageReviewFilters,
  MetaUrlCoverageReviewRow,
} from "~/lib/meta-url-coverage/meta-url-coverage.types";
import { UrlMappingAdminView } from "./protected.url-mappings";
import { MappingWorkspace } from "./protected.url-mappings/components/UrlMappingAdminView/components/MappingWorkspace/MappingWorkspace";
import type {
  UrlMappingAdminActionData,
  UrlMappingAdminLoaderData,
  UrlMappingFilters,
} from "./protected.url-mappings.types";

vi.mock("@clerk/react-router/server", () => ({
  clerkClient: vi.fn(),
  getAuth: vi.fn(),
}));

vi.mock("~/lib/db", () => ({
  db: {},
}));

function renderRoute(
  loaderData: UrlMappingAdminLoaderData,
  initialUrl = "/admin/url-mappings",
): void {
  const router = createMemoryRouter(
    [
      {
        path: "/admin/url-mappings",
        element: <UrlMappingAdminView loaderData={loaderData} />,
      },
    ],
    { initialEntries: [initialUrl] },
  );

  render(<RouterProvider router={router} />);
}

function renderInteractiveRoute({
  loaderData,
  actionData,
  initialUrl = "/admin/url-mappings",
}: {
  loaderData: UrlMappingAdminLoaderData;
  actionData: UrlMappingAdminActionData;
  initialUrl?: string;
}): void {
  const router = createMemoryRouter(
    [
      {
        path: "/admin/url-mappings",
        loader: () => loaderData,
        action: () => actionData,
        element: <UrlMappingAdminRouteHarness />,
      },
    ],
    { initialEntries: [initialUrl] },
  );

  render(<RouterProvider router={router} />);
}

function renderMappingWorkspace({
  loaderData,
  actionData,
}: {
  loaderData: UrlMappingAdminLoaderData;
  actionData: UrlMappingAdminActionData;
}): void {
  const router = createMemoryRouter(
    [
      {
        path: "/admin/url-mappings",
        element: (
          <MappingWorkspace
            data={loaderData}
            actionData={actionData}
            isSubmitting={false}
          />
        ),
      },
    ],
    { initialEntries: ["/admin/url-mappings"] },
  );

  render(<RouterProvider router={router} />);
}

function UrlMappingAdminRouteHarness() {
  const loaderData = useLoaderData<UrlMappingAdminLoaderData>();
  return <UrlMappingAdminView loaderData={loaderData} />;
}

function expectFormControlValue(label: string, value: string): void {
  const control = screen.getByLabelText(label);
  if (
    control instanceof HTMLInputElement ||
    control instanceof HTMLSelectElement ||
    control instanceof HTMLTextAreaElement
  ) {
    expect(control.value).toBe(value);
    return;
  }

  throw new Error(`Expected ${label} to resolve to a form control.`);
}

function coverageTooltipText(): string {
  return Array.from(document.querySelectorAll('[role="tooltip"]'))
    .map((element): string => element.textContent ?? "")
    .join("\n");
}

function mapping(
  overrides: Partial<DestinationUrlMapping> = {},
): DestinationUrlMapping {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    destinationUrl: "https://www.amazon.com/dp/B0NECKCREAM",
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    label: "Meta USA Neck Cream",
    notes: "Primary launch URL",
    status: "active",
    version: 3,
    createdAt: new Date("2026-05-01T12:00:00Z"),
    updatedAt: new Date("2026-05-03T12:00:00Z"),
    createdByClerkUserId: "user_create",
    updatedByClerkUserId: "user_update",
    createdByEmail: "creator@example.com",
    updatedByEmail: "ops@example.com",
    ...overrides,
  };
}

function snapshot(): DestinationUrlMappingSnapshot {
  return {
    id: "22222222-2222-2222-2222-222222222222",
    mappingId: "11111111-1111-1111-1111-111111111111",
    mappingVersion: 2,
    operation: "update",
    snapshot: {},
    actorClerkUserId: "user_update",
    actorEmail: "ops@example.com",
    reason: "Corrected attribution URL.",
    createdAt: new Date("2026-05-02T12:00:00Z"),
  };
}

function loaderData(
  overrides: Partial<UrlMappingAdminLoaderData> = {},
): UrlMappingAdminLoaderData {
  const selectedMapping = mapping();
  return {
    mappings: [selectedMapping],
    selectedMapping,
    snapshots: [snapshot()],
    channels: [{ value: "meta", label: "Meta" }],
    countries: [{ value: "USA", label: "United States" }],
    products: [{ value: "neck_cream", label: "Neck Cream" }],
    filters: {
      view: "mappings",
      search: "",
      status: "all",
      channel: "",
      country: "",
      product: "",
      mode: "list",
      selectedId: selectedMapping.id,
      draftUrl: "",
    },
    coverageReview: emptyCoverageReview(),
    canMutate: true,
    schemaWarning: null,
    ...overrides,
  };
}

function coverageViewFilters(): UrlMappingFilters {
  return {
    view: "coverage",
    search: "",
    status: "all",
    channel: "",
    country: "",
    product: "",
    mode: "list",
    selectedId: null,
    draftUrl: "",
  };
}

afterEach(() => cleanup());

describe("UrlMappingAdminRoute rendered workflows", () => {
  it("renders read-only schema readiness state for unauthorized or unready admins", () => {
    renderRoute(
      loaderData({
        mappings: [],
        selectedMapping: null,
        snapshots: [],
        canMutate: false,
        schemaWarning: "Run pnpm db:migrate before testing mappings.",
      }),
    );

    expect(screen.getByText("Read only")).not.toBeNull();
    expect(
      screen.getByText("Run pnpm db:migrate before testing mappings."),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Complete required fields" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("renders edit, disable, restore snapshot, and conflict cues for a selected mapping", () => {
    renderRoute(loaderData());

    expect(screen.getByText("Operations write access")).not.toBeNull();
    expect(screen.getByText("Meta USA Neck Cream")).not.toBeNull();
    expect(
      screen.getByDisplayValue("https://www.amazon.com/dp/B0NECKCREAM"),
    ).not.toBeNull();
    expect(screen.getByDisplayValue("Primary launch URL")).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "No changes" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "Add reason" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Restore" }).hasAttribute("disabled"),
    ).toBe(false);
    expect(screen.getByText("Corrected attribution URL.")).not.toBeNull();
  });

  it("renders create mode with an empty workspace and enabled lookup choices", () => {
    renderRoute(
      loaderData({
        selectedMapping: null,
        snapshots: [],
        filters: {
          view: "mappings",
          search: "",
          status: "all",
          channel: "",
          country: "",
          product: "",
          mode: "create",
          selectedId: null,
          draftUrl: "",
        },
      }),
    );

    expect(screen.getByText("Create mapping")).not.toBeNull();
    expect(
      screen.getByText("Select a mapping to review its recent changes."),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Complete required fields" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.getAllByRole("option", { name: "Meta" }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("option", { name: "United States" }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("option", { name: "Neck Cream" }).length,
    ).toBeGreaterThan(0);
  });

  it("clears the create form after a successful mapping post", async () => {
    const user = userEvent.setup();
    renderInteractiveRoute({
      loaderData: loaderData({
        selectedMapping: null,
        snapshots: [],
        filters: {
          view: "mappings",
          search: "",
          status: "all",
          channel: "",
          country: "",
          product: "",
          mode: "create",
          selectedId: null,
          draftUrl: "",
        },
      }),
      actionData: {
        status: "success",
        kind: "mapping",
        message: "Mapping created.",
        mappingId: "33333333-3333-3333-3333-333333333333",
      },
    });

    await user.type(
      await screen.findByLabelText("Destination URL"),
      "https://www.amazon.com/dp/B0NEWCREAM",
    );
    await user.selectOptions(screen.getByLabelText("Channel"), "meta");
    await user.selectOptions(screen.getByLabelText("Country"), "USA");
    await user.selectOptions(screen.getByLabelText("Product"), "neck_cream");
    await user.type(screen.getByLabelText("Label"), "New Meta URL");
    await user.type(screen.getByLabelText("Notes"), "Launch URL");

    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: "Create mapping" })
          .hasAttribute("disabled"),
      ).toBe(false);
    });

    await user.click(screen.getByRole("button", { name: "Create mapping" }));

    await waitFor(() => {
      expect(screen.getByText("Mapping created.")).not.toBeNull();
    });
    expectFormControlValue("Destination URL", "");
    expectFormControlValue("Channel", "");
    expectFormControlValue("Country", "");
    expectFormControlValue("Product", "");
    expectFormControlValue("Label", "");
    expectFormControlValue("Notes", "");
  });

  it("clears a coverage draft URL after a successful mapping post", async () => {
    const user = userEvent.setup();
    renderInteractiveRoute({
      loaderData: loaderData({
        selectedMapping: null,
        snapshots: [],
        filters: {
          view: "mappings",
          search: "",
          status: "all",
          channel: "",
          country: "",
          product: "",
          mode: "create",
          selectedId: null,
          draftUrl: "https://amazon.beautyco.example/eg10-5-reasons",
        },
      }),
      actionData: {
        status: "success",
        kind: "mapping",
        message: "Mapping created.",
        mappingId: "33333333-3333-3333-3333-333333333333",
      },
      initialUrl:
        "/admin/url-mappings?mode=create&draftUrl=https%3A%2F%2Famazon.beautyco.example%2Feg10-5-reasons",
    });

    const destinationUrlControl =
      await screen.findByLabelText("Destination URL");
    if (!(destinationUrlControl instanceof HTMLInputElement)) {
      throw new Error("Expected Destination URL to resolve to an input.");
    }
    expect(destinationUrlControl.value).toBe(
      "https://amazon.beautyco.example/eg10-5-reasons",
    );

    await user.selectOptions(screen.getByLabelText("Channel"), "meta");
    await user.selectOptions(screen.getByLabelText("Country"), "USA");
    await user.selectOptions(screen.getByLabelText("Product"), "neck_cream");
    await user.type(screen.getByLabelText("Label"), "New Meta URL");

    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: "Create mapping" })
          .hasAttribute("disabled"),
      ).toBe(false);
    });

    await user.click(screen.getByRole("button", { name: "Create mapping" }));

    await waitFor(() => {
      expect(screen.getByText("Mapping created.")).not.toBeNull();
    });
    expectFormControlValue("Destination URL", "");
  });

  it("keeps create-mode draft URL after a successful exception post", () => {
    renderMappingWorkspace({
      loaderData: loaderData({
        selectedMapping: null,
        snapshots: [],
        filters: {
          view: "mappings",
          search: "",
          status: "all",
          channel: "",
          country: "",
          product: "",
          mode: "create",
          selectedId: null,
          draftUrl: "https://amazon.beautyco.example/eg10-5-reasons",
        },
      }),
      actionData: {
        status: "success",
        kind: "exception",
        message: "Exception saved.",
        exceptionId: "33333333-3333-3333-3333-333333333333",
      },
    });

    expectFormControlValue(
      "Destination URL",
      "https://amazon.beautyco.example/eg10-5-reasons",
    );
  });

  it("renders coverage review rows with links into mapping workflow", () => {
    renderRoute(
      loaderData({
        filters: coverageViewFilters(),
        coverageReview: coverageReview({
          rows: [
            coverageRow({
              key: "https://amazon.beautyco.example/eg10",
              displayUrl: "https://amazon.beautyco.example/eg10",
              normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
              status: "mapped",
              statusLabel: "Mapped",
              matchedProductSlugs: ["eye_gel"],
              matchedCanonicalAdGroupKeys: [
                "EYEGEL_META_USA_20260324|TOF_ENGLISH",
              ],
            }),
            coverageRow({
              key: "https://amazon.beautyco.example/eg10-5-reasons",
              displayUrl: "https://amazon.beautyco.example/eg10-5-reasons",
              normalizedDestinationUrl:
                "https://amazon.beautyco.example/eg10-5-reasons",
              status: "unmapped",
              statusLabel: "Unmapped",
              reviewReasons: ["No active product mapping matched this URL."],
            }),
          ],
          totals: {
            urlCount: 2,
            adSpend: 12500,
            impressions: 1000,
            clicks: 100,
            outboundClicks: 80,
            landingPageViews: 72,
            mappedCount: 1,
            intentionallySeparateCount: 0,
            productMappedOnlyCount: 0,
            unmappedCount: 1,
            needsReviewCount: 0,
            exceptionCount: 0,
            adjustedExceptionCount: 0,
            excludedAdSpend: 0,
          },
        }),
      }),
    );

    const metricSummary = document.querySelector(
      '[data-metric-summary-count="9"]',
    );
    expect(metricSummary?.tagName).toBe("DL");
    expect(metricSummary?.children).toHaveLength(9);

    expect(screen.getByText("Meta destination URL coverage")).not.toBeNull();
    expect(screen.getByText("$12.5K")).not.toBeNull();
    expect(
      screen.getAllByText("https://amazon.beautyco.example/eg10").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("https://amazon.beautyco.example/eg10-5-reasons").length,
    ).toBeGreaterThan(0);
    expect(
      document.querySelectorAll(
        '[title="No active product mapping matched this URL."]',
      ).length,
    ).toBe(0);
    expect(coverageTooltipText()).toContain(
      "No active product mapping matched this URL.",
    );

    const createLink = screen.getByRole("link", { name: "Create" });
    const reviewLinks = screen.getAllByRole("link", { name: "Review" });
    expect(
      reviewLinks.some((link) =>
        link
          .getAttribute("href")
          ?.includes("coverageRow=https%3A%2F%2Famazon.beautyco.example%2Feg10"),
      ),
    ).toBe(true);
    expect(createLink.getAttribute("href")).toContain("mode=create");
    expect(createLink.getAttribute("href")).toContain("#url-mapping-workspace");
    expect(createLink.getAttribute("href")).toContain(
      "coverageFrom=2026-06-01",
    );
    expect(createLink.getAttribute("href")).toContain("coverageTo=2026-06-10");
    expect(createLink.getAttribute("href")).toContain(
      "draftUrl=https%3A%2F%2Famazon.beautyco.example%2Feg10-5-reasons",
    );
  });

  it("links coverage rows to their dedicated evidence pages", () => {
    renderRoute(
      loaderData({
        filters: coverageViewFilters(),
        coverageReview: coverageReview({ rows: [coverageRow()] }),
      }),
    );

    const reviewLink = screen.getByRole("link", { name: "Review" });
    expect(reviewLink.getAttribute("href")).toContain(
      "/admin/url-mappings/coverage-review?coverageFrom=2026-06-01",
    );
    expect(reviewLink.getAttribute("href")).toContain(
      "coverageRow=https%3A%2F%2Famazon.beautyco.example%2Feg10",
    );
  });

  it("renders coverage exception disclosures and resolver modal", async () => {
    const user = userEvent.setup();

    renderRoute(
      loaderData({
        filters: coverageViewFilters(),
        coverageReview: coverageReview({
          rows: [
            coverageRow({
              exceptionCount: 1,
              adjustedExceptionCount: 1,
              excludedAdSpend: 5,
              exceptions: [
                {
                  id: "33333333-3333-3333-3333-333333333333",
                  resolutionType: "exclude",
                  reason: "Test ad should not count in coverage.",
                  createdByEmail: "ops@example.com",
                  createdAt: "2026-06-11T12:00:00.000Z",
                  adSpend: 5,
                  firstDate: "2026-06-01",
                  lastDate: "2026-06-01",
                  adIds: ["ad_1"],
                  campaignNames: ["EYEGEL_META_USA_20260324"],
                  adSetNames: ["TOF English"],
                  overrideProductSlug: null,
                  overrideCanonicalAdGroupKey: null,
                },
              ],
            }),
          ],
          totals: {
            urlCount: 1,
            adSpend: 5,
            impressions: 1000,
            clicks: 100,
            outboundClicks: 80,
            landingPageViews: 72,
            mappedCount: 1,
            intentionallySeparateCount: 0,
            productMappedOnlyCount: 0,
            unmappedCount: 0,
            needsReviewCount: 0,
            exceptionCount: 1,
            adjustedExceptionCount: 1,
            excludedAdSpend: 5,
          },
        }),
      }),
    );

    expect(screen.getAllByText("Adjusted by 1 exception").length).toBe(1);
    expect(screen.getByText("Exclude / $5.00")).not.toBeNull();
    expect(
      screen.getByText("Test ad should not count in coverage."),
    ).not.toBeNull();
    const resolverButton = screen.getByRole("button", {
      name: "Resolve with exception",
    });
    expect(resolverButton).not.toBeNull();
    expect(
      document.querySelector('input[name="intent"][value="create-exception"]'),
    ).toBeNull();

    await user.click(resolverButton);

    const dialog = screen.getByRole("dialog", {
      name: "Resolve with exception",
    });
    const modal = within(dialog);
    expect(modal.getByLabelText("Resolution")).not.toBeNull();
    expect(modal.getByLabelText("Override product")).not.toBeNull();
    expect(modal.getByLabelText("Reason")).not.toBeNull();

    const intentInputs = dialog.querySelectorAll(
      'input[name="intent"][value="create-exception"]',
    );
    expect(intentInputs.length).toBe(1);
    expect(
      dialog.querySelector(
        'input[name="normalizedDestinationUrl"][value="https://amazon.beautyco.example/eg10"]',
      ),
    ).not.toBeNull();
    expect(
      dialog.querySelector('input[name="adId"][value="ad_1"]'),
    ).not.toBeNull();
  });

  it("renders coverage freshness and truncation disclosures", () => {
    renderRoute(
      loaderData({
        filters: coverageViewFilters(),
        coverageReview: coverageReview({
          rows: [coverageRow()],
          totals: {
            urlCount: 250,
            adSpend: 50000,
            impressions: 1000,
            clicks: 100,
            outboundClicks: 80,
            landingPageViews: 72,
            mappedCount: 250,
            intentionallySeparateCount: 0,
            productMappedOnlyCount: 0,
            unmappedCount: 0,
            needsReviewCount: 0,
            exceptionCount: 0,
            adjustedExceptionCount: 0,
            excludedAdSpend: 0,
          },
          isTruncated: true,
          isDiagnosticLimitReached: false,
          isRowLimitReached: true,
          displayedRowLimit: 200,
          latestRunStartedAt: "2026-06-11T12:00:00.000Z",
        }),
      }),
    );

    expect(screen.getAllByText("250").length).toBeGreaterThan(0);
    expect(
      screen.getByText("Latest Meta URL spend run: Jun 11, 5:00 AM"),
    ).not.toBeNull();
    expect(
      screen.getByText(
        "Showing first 200 of 250 URL rows; summary totals include all matching URL rows.",
      ),
    ).not.toBeNull();
  });

  it("renders coverage warning alerts for operator follow-up", () => {
    renderRoute(
      loaderData({
        filters: coverageViewFilters(),
        coverageReview: coverageReview({
          rows: [
            coverageRow({
              status: "unmapped",
              statusLabel: "Unmapped",
              reviewReasons: ["No active product mapping matched this URL."],
            }),
          ],
          totals: {
            urlCount: 1,
            adSpend: 250,
            impressions: 1000,
            clicks: 100,
            outboundClicks: 80,
            landingPageViews: 72,
            mappedCount: 0,
            intentionallySeparateCount: 0,
            productMappedOnlyCount: 0,
            unmappedCount: 1,
            needsReviewCount: 0,
            exceptionCount: 0,
            adjustedExceptionCount: 0,
            excludedAdSpend: 0,
          },
          coverageAlert: {
            status: "warning",
            totalWarningCount: 1,
            warnings: [
              {
                code: "unmapped_urls",
                severity: "critical",
                title: "Unmapped spend",
                message:
                  "Spend-bearing destination URLs have no active product mapping. Create or restore mappings, then rerun the smallest affected window.",
                count: 1,
              },
            ],
          },
        }),
      }),
    );

    expect(screen.getByRole("alert")).not.toBeNull();
    expect(screen.getByText("Coverage warnings need review")).not.toBeNull();
    expect(screen.getByText("Unmapped spend: 1")).not.toBeNull();
    expect(
      screen.getByText(
        "Spend-bearing destination URLs have no active product mapping. Create or restore mappings, then rerun the smallest affected window.",
      ),
    ).not.toBeNull();
  });

  it("prefills create mode with a draft URL from coverage review", () => {
    renderRoute(
      loaderData({
        selectedMapping: null,
        snapshots: [],
        filters: {
          view: "mappings",
          search: "",
          status: "all",
          channel: "",
          country: "",
          product: "",
          mode: "create",
          selectedId: null,
          draftUrl: "https://amazon.beautyco.example/eg10-5-reasons",
        },
      }),
      "/admin/url-mappings?mode=create&draftUrl=https%3A%2F%2Famazon.beautyco.example%2Feg10-5-reasons",
    );

    expectFormControlValue(
      "Destination URL",
      "https://amazon.beautyco.example/eg10-5-reasons",
    );
  });

  it("renders the create form over stale list-mode loader data after a suppressed navigation", () => {
    // A client-only navigation into create mode skips the loader, so the
    // loader snapshot still carries the previous list-mode selection and its
    // snapshots. The URL must win: create form, no edit form, no revert
    // history for the stale selection.
    renderRoute(
      loaderData(),
      "/admin/url-mappings?mode=create&draftUrl=https%3A%2F%2Famazon.beautyco.example%2Fnc10-launch",
    );

    expect(
      screen.getByRole("heading", { name: "Create mapping" }),
    ).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "Edit mapping" })).toBeNull();
    expectFormControlValue(
      "Destination URL",
      "https://amazon.beautyco.example/nc10-launch",
    );
    expect(
      screen.getByText("Select a mapping to review its recent changes."),
    ).not.toBeNull();
    expect(screen.queryByText("Corrected attribution URL.")).toBeNull();
  });

  it("defaults to the mappings editor view with coverage behind sub navigation", () => {
    renderRoute(loaderData());

    const nav = screen.getByRole("navigation", {
      name: "URL mapping admin views",
    });
    const editorTab = within(nav).getByRole("link", {
      name: "Mappings editor",
    });
    const coverageTab = within(nav).getByRole("link", {
      name: "Coverage review",
    });
    expect(editorTab.getAttribute("aria-current")).toBe("page");
    expect(coverageTab.getAttribute("aria-current")).toBeNull();
    expect(coverageTab.getAttribute("href")).toContain("view=coverage");
    expect(coverageTab.getAttribute("href")).toContain(
      "coverageFrom=2026-06-01",
    );

    expect(document.getElementById("url-mapping-workspace")).not.toBeNull();
    expect(screen.queryByText("Meta destination URL coverage")).toBeNull();
  });

  it("sorts mapping rows from each table column header", async () => {
    const user = userEvent.setup();
    renderRoute(
      loaderData({
        mappings: [
          mapping({
            id: "11111111-1111-1111-1111-111111111111",
            label: "Beta mapping",
            destinationUrl: "https://example.com/alpha",
            productSlug: "neck_cream",
            status: "active",
            updatedAt: new Date("2026-05-03T12:00:00Z"),
            version: 2,
          }),
          mapping({
            id: "22222222-2222-2222-2222-222222222222",
            label: "Alpha mapping",
            destinationUrl: "https://example.com/zulu",
            productSlug: "eye_gel",
            status: "disabled",
            updatedAt: new Date("2026-05-01T12:00:00Z"),
            version: 8,
          }),
        ],
      }),
    );

    const table = screen.getByRole("table");
    const rowLabels = (): string[] =>
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getByRole("link").textContent ?? "");

    expect(
      within(table)
        .getByRole("columnheader", { name: "Updated" })
        .getAttribute("aria-sort"),
    ).toBe("descending");
    expect(rowLabels()).toEqual(["Beta mapping", "Alpha mapping"]);

    await user.click(within(table).getByRole("button", { name: "URL" }));
    expect(rowLabels()).toEqual(["Beta mapping", "Alpha mapping"]);
    expect(
      within(table)
        .getByRole("columnheader", { name: "URL" })
        .getAttribute("aria-sort"),
    ).toBe("ascending");

    await user.click(within(table).getByRole("button", { name: "URL" }));
    expect(rowLabels()).toEqual(["Alpha mapping", "Beta mapping"]);
    expect(
      within(table)
        .getByRole("columnheader", { name: "URL" })
        .getAttribute("aria-sort"),
    ).toBe("descending");

    await user.click(within(table).getByRole("button", { name: "Bucket" }));
    expect(rowLabels()).toEqual(["Alpha mapping", "Beta mapping"]);

    await user.click(within(table).getByRole("button", { name: "Status" }));
    expect(rowLabels()).toEqual(["Beta mapping", "Alpha mapping"]);

    await user.click(within(table).getByRole("button", { name: "Updated" }));
    expect(rowLabels()).toEqual(["Beta mapping", "Alpha mapping"]);

    await user.click(within(table).getByRole("button", { name: "Version" }));
    expect(rowLabels()).toEqual(["Alpha mapping", "Beta mapping"]);
  });

  it("shows only the coverage review on the coverage sub view", () => {
    renderRoute(
      loaderData({
        filters: coverageViewFilters(),
        coverageReview: coverageReview({ rows: [coverageRow()] }),
      }),
    );

    const nav = screen.getByRole("navigation", {
      name: "URL mapping admin views",
    });
    const coverageTab = within(nav).getByRole("link", {
      name: "Coverage review",
    });
    expect(coverageTab.getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Meta destination URL coverage")).not.toBeNull();
    expect(document.getElementById("url-mapping-workspace")).toBeNull();
  });
});

function emptyCoverageReview(): MetaUrlCoverageReview {
  return emptyMetaUrlCoverageReview(coverageFilters());
}

function coverageReview(
  overrides: Partial<MetaUrlCoverageReview> = {},
): MetaUrlCoverageReview {
  return {
    ...emptyCoverageReview(),
    hasDiagnostics: true,
    coverageAlert: clearCoverageAlert(),
    ...overrides,
  };
}

function clearCoverageAlert(): MetaUrlCoverageAlertSummary {
  return {
    status: "clear",
    warnings: [],
    totalWarningCount: 0,
  };
}

function coverageFilters(): MetaUrlCoverageReviewFilters {
  return {
    from: "2026-06-01",
    to: "2026-06-10",
    status: "all",
    search: "",
  };
}

function coverageRow(
  overrides: Partial<MetaUrlCoverageReviewRow> = {},
): MetaUrlCoverageReviewRow {
  return {
    key: "https://amazon.beautyco.example/eg10",
    normalizedDestinationUrl: "https://amazon.beautyco.example/eg10",
    rawDestinationUrlSample: "https://amazon.beautyco.example/eg10?utm=1",
    displayUrl: "https://amazon.beautyco.example/eg10",
    status: "mapped",
    statusLabel: "Mapped",
    reviewReasons: ["URL matched product and ad-group mappings."],
    firstDate: "2026-06-01",
    lastDate: "2026-06-02",
    adSpend: 10,
    impressions: 100,
    clicks: 10,
    outboundClicks: 8,
    landingPageViews: 7,
    adCount: 1,
    adIds: ["ad_1"],
    campaignNames: ["EYEGEL_META_USA_20260324"],
    adSetNames: ["TOF English"],
    adNames: ["EGTE4002"],
    matchedChannelSlugs: ["meta"],
    matchedCountryCodes: ["USA"],
    matchedProductSlugs: ["eye_gel"],
    matchedCanonicalAdGroupKeys: ["EYEGEL_META_USA_20260324|TOF"],
    exceptionCount: 0,
    adjustedExceptionCount: 0,
    excludedAdSpend: 0,
    exceptions: [],
    latestRunStartedAt: "2026-06-11T12:00:00.000Z",
    ...overrides,
  };
}
