// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  type RenderResult,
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  NOTICE_FADE_DURATION_MS,
  NOTICE_VISIBLE_DURATION_MS,
} from "~/components/AutoDismissNotice/hooks/useAutoDismiss";

import { UnitDemandDashboardView } from "./protected.unit-demand";
import type {
  UnitDemandDashboardLoaderData,
  UnitDemandFilters as UnitDemandFilterState,
  UnitDemandForecastActionData,
  UnitDemandMonthOption,
  UnitDemandProductFilter,
  UnitDemandProductOption,
} from "./protected.unit-demand.types";
import { UnitDemandBulkEditor } from "./protected.unit-demand/components/UnitDemandDashboardView/components/UnitDemandBulkEditor/UnitDemandBulkEditor";
import { UnitDemandFilters } from "./protected.unit-demand/components/UnitDemandDashboardView/components/UnitDemandFilters/UnitDemandFilters";
import {
  actualCoverageNotice,
  buildUnitDemandTrendlinePoints,
} from "./protected.unit-demand/components/UnitDemandDashboardView/components/UnitDemandTrendline/UnitDemandTrendline";

vi.mock("@clerk/react-router/server", () => ({
  getAuth: vi.fn(),
}));

vi.mock("~/lib/db", () => ({
  db: {},
}));

function renderDashboard(loaderData: UnitDemandDashboardLoaderData): void {
  const router = createMemoryRouter(
    [
      {
        path: "/unit-demand",
        element: <UnitDemandDashboardView loaderData={loaderData} />,
      },
    ],
    { initialEntries: ["/unit-demand"] },
  );

  render(<RouterProvider router={router} />);
}

function loaderData(
  overrides: Partial<UnitDemandDashboardLoaderData> = {},
): UnitDemandDashboardLoaderData {
  return {
    filters: {
      range: "month",
      month: "2026-07",
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
      product: "all",
    },
    months: [
      {
        value: "2026-07",
        label: "July 2026",
        since: "2026-07-01",
        until: "2026-07-31",
      },
    ],
    products: [
      { value: "neck_cream", label: "Neck Cream" },
      { value: "eye_gel", label: "Eye Gel" },
    ],
    salesChannel: { slug: "amazon", label: "Amazon" },
    rows: [
      {
        date: "2026-07-06",
        dateLabel: "Jul 6",
        weekdayLabel: "Mon",
        productSlug: "neck_cream",
        productLabel: "Neck Cream",
        salesChannelSlug: "amazon",
        salesChannelLabel: "Amazon",
        forecastedUnits: 100,
        actualUnitsSold: 120,
        hasActualUnitsSold: true,
        varianceUnits: 20,
        hasForecast: true,
      },
      {
        date: "2026-07-06",
        dateLabel: "Jul 6",
        weekdayLabel: "Mon",
        productSlug: "eye_gel",
        productLabel: "Eye Gel",
        salesChannelSlug: "amazon",
        salesChannelLabel: "Amazon",
        forecastedUnits: null,
        actualUnitsSold: 12,
        hasActualUnitsSold: true,
        varianceUnits: null,
        hasForecast: false,
      },
    ],
    summary: {
      dateCount: 1,
      productCount: 2,
      rowCount: 2,
      forecastedUnits: 100,
      actualUnitsSold: 132,
      varianceUnits: 32,
      missingForecastCount: 1,
    },
    canMutate: false,
    schemaWarning: null,
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("UnitDemandDashboardView rendered states", () => {
  it("renders read-only daily forecasts for unauthorized users", () => {
    renderDashboard(loaderData());

    const metricSummary = document.querySelector(
      '[data-metric-summary-count="5"]',
    );
    expect(metricSummary?.tagName).toBe("DL");
    expect(metricSummary?.children).toHaveLength(5);

    expect(screen.getByRole("heading", { name: "Unit Demand" })).not.toBeNull();
    expect(
      screen.getByText(
        "Daily forecasted units, actual ordered units, and unit variance for all available products through December 31, 2026.",
      ),
    ).not.toBeNull();
    expect(
      screen.getByRole("img", {
        name: "Daily actual units versus forecasted units trendline",
      }),
    ).not.toBeNull();
    expect(screen.getByText("Daily unit trendline")).not.toBeNull();
    expect(
      screen.queryByLabelText("Neck Cream forecast for 2026-07-06"),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
    expect(screen.getByText("Read only")).not.toBeNull();
    expect(screen.getByText("+20")).not.toBeNull();
    expect(screen.getByText("Missing forecast")).not.toBeNull();
  });

  it("aggregates trendline points by day and omits incomplete forecast totals", () => {
    expect(buildUnitDemandTrendlinePoints(loaderData().rows)).toEqual([
      {
        date: "2026-07-06",
        dateLabel: "Jul 6",
        actualUnitsSold: 132,
        forecastedUnits: null,
        actualRowCount: 2,
        missingActualCount: 0,
        missingForecastCount: 1,
      },
    ]);
  });

  it("renders point tooltip labels with forecast, actual, and variance", () => {
    const row = requireDashboardRow(loaderData().rows[0]);

    const { container } = renderDashboardResult(
      loaderData({
        rows: [row],
      }),
    );

    const point = screen.getByLabelText(
      "2026-07-06: forecast 100, actual 120, variance +20",
    );
    expect(point).not.toBeNull();
    expect(trendlineTooltipCount(container)).toBe(0);

    fireEvent.focus(point);
    expect(trendlineTooltipCount(container)).toBe(1);

    fireEvent.blur(point);
    expect(trendlineTooltipCount(container)).toBe(0);
  });

  it("stops trendline actuals when visible rows have no sourced actual row", () => {
    const baseRow = requireDashboardRow(loaderData().rows[0]);

    expect(
      buildUnitDemandTrendlinePoints([
        {
          ...baseRow,
          date: "2026-07-06",
          dateLabel: "Jul 6",
          actualUnitsSold: 120,
          hasActualUnitsSold: true,
        },
        {
          ...baseRow,
          date: "2026-07-07",
          dateLabel: "Jul 7",
          actualUnitsSold: 0,
          hasActualUnitsSold: false,
        },
      ]),
    ).toEqual([
      {
        date: "2026-07-06",
        dateLabel: "Jul 6",
        actualUnitsSold: 120,
        forecastedUnits: 100,
        actualRowCount: 1,
        missingActualCount: 0,
        missingForecastCount: 0,
      },
      {
        date: "2026-07-07",
        dateLabel: "Jul 7",
        actualUnitsSold: null,
        forecastedUnits: 100,
        actualRowCount: 0,
        missingActualCount: 1,
        missingForecastCount: 0,
      },
    ]);
  });

  it("omits partial all-product actual totals when a reporting product has not landed for that day", () => {
    expect(
      buildUnitDemandTrendlinePoints([
        actualRow({
          date: "2026-07-06",
          productSlug: "neck_cream",
          units: 120,
        }),
        missingActualRow({ date: "2026-07-06", productSlug: "eye_gel" }),
        actualRow({
          date: "2026-07-07",
          productSlug: "neck_cream",
          units: 130,
        }),
        actualRow({ date: "2026-07-07", productSlug: "eye_gel", units: 15 }),
      ]),
    ).toEqual([
      {
        date: "2026-07-06",
        dateLabel: "Jul 6",
        actualUnitsSold: null,
        forecastedUnits: 200,
        actualRowCount: 1,
        missingActualCount: 1,
        missingForecastCount: 0,
      },
      {
        date: "2026-07-07",
        dateLabel: "Jul 7",
        actualUnitsSold: 145,
        forecastedUnits: 200,
        actualRowCount: 2,
        missingActualCount: 0,
        missingForecastCount: 0,
      },
    ]);
  });

  it("keeps daily actual totals when a product never reports actuals in the range", () => {
    expect(
      buildUnitDemandTrendlinePoints([
        actualRow({
          date: "2026-07-06",
          productSlug: "neck_cream",
          units: 120,
        }),
        missingActualRow({
          date: "2026-07-06",
          productSlug: "antiwrinkle_cream",
        }),
        actualRow({
          date: "2026-07-07",
          productSlug: "neck_cream",
          units: 130,
        }),
        missingActualRow({
          date: "2026-07-07",
          productSlug: "antiwrinkle_cream",
        }),
      ]),
    ).toEqual([
      {
        date: "2026-07-06",
        dateLabel: "Jul 6",
        actualUnitsSold: 120,
        forecastedUnits: 200,
        actualRowCount: 1,
        missingActualCount: 0,
        missingForecastCount: 0,
      },
      {
        date: "2026-07-07",
        dateLabel: "Jul 7",
        actualUnitsSold: 130,
        forecastedUnits: 200,
        actualRowCount: 1,
        missingActualCount: 0,
        missingForecastCount: 0,
      },
    ]);
  });

  it("reports no actual totals when nothing in the range has sourced actuals", () => {
    const rows = [
      missingActualRow({ date: "2026-07-06", productSlug: "neck_cream" }),
      missingActualRow({ date: "2026-07-06", productSlug: "eye_gel" }),
    ];

    expect(buildUnitDemandTrendlinePoints(rows)).toEqual([
      {
        date: "2026-07-06",
        dateLabel: "Jul 6",
        actualUnitsSold: null,
        forecastedUnits: 200,
        actualRowCount: 0,
        missingActualCount: 0,
        missingForecastCount: 0,
      },
    ]);
    expect(actualCoverageNotice(rows)).toBe(
      "No actual units are sourced for this product and range yet.",
    );
  });

  it("names only the products excluded from the actual series", () => {
    expect(
      actualCoverageNotice([
        actualRow({
          date: "2026-07-06",
          productSlug: "neck_cream",
          units: 120,
        }),
        missingActualRow({
          date: "2026-07-06",
          productSlug: "antiwrinkle_cream",
        }),
        missingActualRow({ date: "2026-07-06", productSlug: "eye_gel" }),
        actualRow({ date: "2026-07-07", productSlug: "eye_gel", units: 15 }),
      ]),
    ).toBe(
      "Actual units exclude Anti-Wrinkle Cream: no sourced units in this range.",
    );
  });

  it("adds no coverage notice when every visible product reports actuals", () => {
    expect(
      actualCoverageNotice([
        actualRow({
          date: "2026-07-06",
          productSlug: "neck_cream",
          units: 120,
        }),
        missingActualRow({ date: "2026-07-06", productSlug: "eye_gel" }),
        actualRow({ date: "2026-07-07", productSlug: "eye_gel", units: 15 }),
      ]),
    ).toBeNull();
  });

  it("discloses excluded products beneath the chart", () => {
    renderDashboard(
      loaderData({
        rows: [
          actualRow({
            date: "2026-07-06",
            productSlug: "neck_cream",
            units: 120,
          }),
          missingActualRow({
            date: "2026-07-06",
            productSlug: "antiwrinkle_cream",
          }),
        ],
      }),
    );

    expect(
      screen.getByText(
        "Actual units exclude Anti-Wrinkle Cream: no sourced units in this range.",
      ),
    ).not.toBeNull();
  });

  it("keeps isolated forecast points visible in dense ranges", () => {
    const { container } = renderDashboardResult(
      loaderData({
        rows: denseRowsWithOneForecast(),
      }),
    );

    expect(container.querySelectorAll('circle[fill="#4f46e5"]')).toHaveLength(
      1,
    );
  });

  it("keeps isolated actual points visible in dense ranges", () => {
    const { container } = renderDashboardResult(
      loaderData({
        rows: denseRowsWithOneActual(),
      }),
    );

    expect(container.querySelectorAll('circle[fill="#0f766e"]')).toHaveLength(
      1,
    );
  });

  it("keeps dense hover targets bounded to neighboring visible points", () => {
    const { container } = renderDashboardResult(
      loaderData({
        rows: denseRowsWithDailyActuals(365),
      }),
    );
    const hitTargets = [
      ...container.querySelectorAll(
        'g[role="listitem"] > rect[pointer-events="all"]',
      ),
    ];
    const targetWidths = hitTargets.map((target) =>
      svgNumberAttribute(target, "width"),
    );

    expect(hitTargets).toHaveLength(365);
    expect(Math.max(...targetWidths)).toBeLessThan(3);
  });

  it("renders inline and bulk forecast controls for authorized users", () => {
    renderDashboard(loaderData({ canMutate: true }));

    expect(
      screen.getByLabelText("Neck Cream forecast for 2026-07-06"),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Save Neck Cream forecast for 2026-07-06",
      }),
    ).not.toBeNull();
    expect(screen.getByRole("heading", { name: "View data" })).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: "Bulk forecast update" }),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Update view" })).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Apply forecast" }),
    ).not.toBeNull();
    expect(
      screen.getByText("Set one forecast value for every selected day."),
    ).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: "Upload forecast CSV" }),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Download template" })
        .getAttribute("href"),
    ).toBe("/templates/unit-demand-forecasts.csv");
    expect(screen.getByRole("button", { name: "Import CSV" })).not.toBeNull();
    expect(screen.getByLabelText("CSV file")).not.toBeNull();
    expect(screen.getByText("Forecast edits enabled")).not.toBeNull();
    expect(document.querySelectorAll('form[method="post"]')).toHaveLength(4);
  });

  it("enables bulk forecast submission only after a valid effect is visible", () => {
    renderDashboard(loaderData({ canMutate: true }));

    const applyButton = screen.getByRole("button", { name: "Apply forecast" });
    const bulkForm = applyButton.closest("form");
    if (bulkForm === null) throw new Error("Expected bulk forecast form.");
    expectButtonDisabled(applyButton, true);
    expect(
      screen.getByText(
        "Enter a valid date range, product, and non-negative whole-number forecast to preview the effect.",
      ),
    ).not.toBeNull();

    fireEvent.change(within(bulkForm).getByLabelText("Forecast"), {
      target: { value: "24" },
    });
    expect(
      screen.getByText("Effect: update 31 days for Neck Cream."),
    ).not.toBeNull();
    expectButtonDisabled(applyButton, false);

    fireEvent.change(within(bulkForm).getByLabelText("Range"), {
      target: { value: "custom" },
    });
    expectButtonDisabled(applyButton, false);

    fireEvent.change(within(bulkForm).getByLabelText("From"), {
      target: { value: "2026-08-01" },
    });
    expectButtonDisabled(applyButton, true);

    fireEvent.change(within(bulkForm).getByLabelText("From"), {
      target: { value: "2026-07-01" },
    });
    fireEvent.change(within(bulkForm).getByLabelText("Forecast"), {
      target: { value: "-1" },
    });
    expectButtonDisabled(applyButton, true);
  });

  it("enables CSV import only for a selected .csv file and reports the result", async () => {
    const importAction = vi.fn(() => ({
      status: "success" as const,
      message: "2 forecast rows imported.",
      forecast: null,
      savedCount: 2,
      importResult: {
        fileName: "forecasts.csv",
        savedCount: 2,
      },
    }));
    const router = createMemoryRouter(
      [
        {
          path: "/unit-demand",
          action: importAction,
          element: (
            <UnitDemandDashboardView
              loaderData={loaderData({ canMutate: true })}
            />
          ),
        },
      ],
      { initialEntries: ["/unit-demand"] },
    );
    render(<RouterProvider router={router} />);

    const fileInput = screen.getByLabelText("CSV file");
    const importButton = screen.getByRole("button", { name: "Import CSV" });
    expectButtonDisabled(importButton, true);

    await userEvent.upload(
      fileInput,
      new File(["Date,Product,Forecasted Units"], "forecasts.csv"),
    );
    expect(screen.getByText("forecasts.csv")).not.toBeNull();
    expectButtonDisabled(importButton, false);

    const formData = new FormData();
    formData.set("intent", "csv-import-forecasts");
    await act(async () => {
      await router.navigate("/unit-demand", {
        formData,
        formEncType: "multipart/form-data",
        formMethod: "post",
      });
    });
    expect(importAction).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("2 forecast rows imported.")).not.toBeNull();
    expect(
      screen
        .getAllByRole("status")
        .some(
          (status) =>
            status.textContent ===
            "Imported 2 forecast rows from forecasts.csv.",
        ),
    ).toBe(true);
  });

  it("keeps CSV import disabled for a selected non-CSV filename", () => {
    renderDashboard(loaderData({ canMutate: true }));

    const fileInput = screen.getByLabelText("CSV file");
    const importButton = screen.getByRole("button", { name: "Import CSV" });
    fireEvent.change(fileInput, {
      target: {
        files: [new File(["not csv"], "forecast.txt", { type: "text/plain" })],
      },
    });

    expect(screen.getByText("forecast.txt")).not.toBeNull();
    expectButtonDisabled(importButton, true);
  });

  it("keeps only the submitted inline forecast pending", async () => {
    const actionGate = deferredAction();
    const router = createMemoryRouter(
      [
        {
          path: "/unit-demand",
          action: async () => {
            await actionGate.promise;
            return { status: "success", message: "Saved forecast." };
          },
          element: (
            <UnitDemandDashboardView
              loaderData={loaderData({ canMutate: true })}
            />
          ),
        },
      ],
      { initialEntries: ["/unit-demand"] },
    );

    render(<RouterProvider router={router} />);

    const submittedSave = screen.getByRole("button", {
      name: "Save Neck Cream forecast for 2026-07-06",
    });
    const otherSave = screen.getByRole("button", {
      name: "Save Eye Gel forecast for 2026-07-06",
    });
    fireEvent.click(submittedSave);

    await waitFor(() => expectButtonDisabled(submittedSave, true));
    expectButtonDisabled(otherSave, false);

    actionGate.resolve();
    await waitFor(() => expectButtonDisabled(submittedSave, false));
  });

  it("renders month-sized controls unless the full year is selected", () => {
    const month = renderDashboardResult(
      loaderData({
        canMutate: true,
        rows: editableRowsForDays(30),
      }),
    );

    expect(month.container.querySelectorAll("form")).toHaveLength(63);
    cleanup();

    const fullYear = renderDashboardResult(
      loaderData({
        canMutate: true,
        filters: {
          range: "all",
          month: "2026-07",
          fromDate: "2026-01-01",
          toDate: "2026-12-31",
          product: "all",
        },
        rows: editableRowsForDays(365),
      }),
    );

    expect(fullYear.container.querySelectorAll("form")).toHaveLength(733);
  });

  it("surfaces schema readiness warnings above the table", () => {
    renderDashboard(
      loaderData({
        canMutate: false,
        schemaWarning: "Run pnpm db:migrate before viewing unit demand.",
      }),
    );

    expect(
      screen.getByText("Run pnpm db:migrate before viewing unit demand."),
    ).not.toBeNull();
  });

  it("keeps GET filter controls synchronized with same-route navigation", async () => {
    const router = createMemoryRouter(
      [
        {
          path: "/unit-demand",
          loader: ({ request }) => filterHarnessData(request),
          element: <FilterHarness />,
        },
      ],
      {
        initialEntries: ["/unit-demand?range=month&month=2026-07&product=all"],
      },
    );

    render(<RouterProvider router={router} />);

    await waitFor(() => expectSelectValue("Month", "2026-07"));
    expectSelectValue("Range", "month");
    expectSelectValue("Product", "all");

    await router.navigate(
      "/unit-demand?range=custom&month=2026-08&from=2026-08-03&to=2026-08-09&product=eye_gel",
    );

    await waitFor(() => expectSelectValue("Range", "custom"));
    expect(screen.queryByLabelText("Month")).toBeNull();
    expectSelectValue("Product", "eye_gel");
    expectInputValue("From", "2026-08-03");
    expectInputValue("To", "2026-08-09");
  });

  it("keeps the bulk editor synchronized with same-route filters", async () => {
    const router = createMemoryRouter(
      [
        {
          path: "/unit-demand",
          loader: ({ request }) => filterHarnessData(request),
          element: <BulkEditorHarness />,
        },
      ],
      {
        initialEntries: ["/unit-demand?range=month&month=2026-07&product=all"],
      },
    );

    render(<RouterProvider router={router} />);

    await waitFor(() => expectSelectValue("Product", "neck_cream"));
    expectSelectValue("Month", "2026-07");
    expectHiddenInputValue("fromDate", "2026-07-01");
    expectHiddenInputValue("toDate", "2026-07-31");

    await router.navigate(
      "/unit-demand?range=custom&month=2026-08&from=2026-08-03&to=2026-08-09&product=eye_gel",
    );

    await waitFor(() => expectSelectValue("Product", "eye_gel"));
    expectInputValue("From", "2026-08-03");
    expectInputValue("To", "2026-08-09");
  });

  it("renders only the date fields for the active range mode", () => {
    renderFilter({
      filters: {
        range: "all",
        month: "2026-07",
        fromDate: "2026-01-01",
        toDate: "2026-12-31",
        product: "neck_cream",
      },
      months: FILTER_MONTHS,
      products: FILTER_PRODUCTS,
    });

    expectSelectValue("Range", "all");
    expect(screen.queryByLabelText("Month")).toBeNull();
    expect(screen.queryByLabelText("From")).toBeNull();
    expect(screen.queryByLabelText("To")).toBeNull();

    fireEvent.change(screen.getByLabelText("Range"), {
      target: { value: "month" },
    });

    expectSelectValue("Month", "2026-07");
    expect(screen.queryByLabelText("From")).toBeNull();
    expect(screen.queryByLabelText("To")).toBeNull();
    expectHiddenInputValue("from", "2026-07-01");
    expectHiddenInputValue("to", "2026-07-31");

    fireEvent.change(screen.getByLabelText("Range"), {
      target: { value: "custom" },
    });

    expect(screen.queryByLabelText("Month")).toBeNull();
    expectInputValue("From", "2026-07-01");
    expectInputValue("To", "2026-07-31");
  });
});

interface FilterHarnessLoaderData {
  filters: UnitDemandFilterState;
  months: ReadonlyArray<UnitDemandMonthOption>;
  products: ReadonlyArray<UnitDemandProductOption>;
}

function requireDashboardRow(
  row: UnitDemandDashboardLoaderData["rows"][number] | undefined,
): UnitDemandDashboardLoaderData["rows"][number] {
  if (row === undefined) {
    throw new Error("Expected loader fixture to include at least one row.");
  }
  return row;
}

const TRENDLINE_PRODUCT_LABELS: Readonly<Record<string, string>> = {
  antiwrinkle_cream: "Anti-Wrinkle Cream",
  eye_gel: "Eye Gel",
  neck_cream: "Neck Cream",
};

function actualRow(input: {
  date: string;
  productSlug: string;
  units: number;
}): UnitDemandDashboardLoaderData["rows"][number] {
  return {
    ...trendlineRow(input.date, input.productSlug),
    actualUnitsSold: input.units,
    hasActualUnitsSold: true,
    varianceUnits: input.units - 100,
  };
}

function missingActualRow(input: {
  date: string;
  productSlug: string;
}): UnitDemandDashboardLoaderData["rows"][number] {
  return {
    ...trendlineRow(input.date, input.productSlug),
    actualUnitsSold: 0,
    hasActualUnitsSold: false,
    varianceUnits: -100,
  };
}

function trendlineRow(
  date: string,
  productSlug: string,
): UnitDemandDashboardLoaderData["rows"][number] {
  return {
    date,
    dateLabel: `Jul ${Number(date.slice(-2))}`,
    weekdayLabel: "Mon",
    productSlug,
    productLabel: TRENDLINE_PRODUCT_LABELS[productSlug] ?? productSlug,
    salesChannelSlug: "amazon",
    salesChannelLabel: "Amazon",
    forecastedUnits: 100,
    actualUnitsSold: 0,
    hasActualUnitsSold: false,
    varianceUnits: -100,
    hasForecast: true,
  };
}

function renderDashboardResult(
  loaderData: UnitDemandDashboardLoaderData,
): RenderResult {
  const router = createMemoryRouter(
    [
      {
        path: "/unit-demand",
        element: <UnitDemandDashboardView loaderData={loaderData} />,
      },
    ],
    { initialEntries: ["/unit-demand"] },
  );

  return render(<RouterProvider router={router} />);
}

function denseRowsWithOneForecast(): UnitDemandDashboardLoaderData["rows"] {
  return Array.from({ length: 46 }, (_, index) => {
    const day = String(index + 1).padStart(2, "0");
    const date = `2026-07-${day}`;
    const hasForecast = index === 22;
    const forecastedUnits = hasForecast ? 100 : null;
    return {
      date,
      dateLabel: `Jul ${index + 1}`,
      weekdayLabel: "Wed",
      productSlug: "neck_cream",
      productLabel: "Neck Cream",
      salesChannelSlug: "amazon",
      salesChannelLabel: "Amazon",
      forecastedUnits,
      actualUnitsSold: index,
      hasActualUnitsSold: true,
      varianceUnits: forecastedUnits === null ? null : index - forecastedUnits,
      hasForecast,
    };
  });
}

function denseRowsWithOneActual(): UnitDemandDashboardLoaderData["rows"] {
  return Array.from({ length: 46 }, (_, index) => {
    const day = String(index + 1).padStart(2, "0");
    const date = `2026-07-${day}`;
    const hasActualUnitsSold = index === 22;
    return {
      date,
      dateLabel: `Jul ${index + 1}`,
      weekdayLabel: "Wed",
      productSlug: "neck_cream",
      productLabel: "Neck Cream",
      salesChannelSlug: "amazon",
      salesChannelLabel: "Amazon",
      forecastedUnits: null,
      actualUnitsSold: hasActualUnitsSold ? 40 : 0,
      hasActualUnitsSold,
      varianceUnits: null,
      hasForecast: false,
    };
  });
}

function denseRowsWithDailyActuals(
  count: number,
): UnitDemandDashboardLoaderData["rows"] {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, index + 1));
    const isoDate = date.toISOString().slice(0, 10);

    return {
      date: isoDate,
      dateLabel: `Day ${index + 1}`,
      weekdayLabel: "Wed",
      productSlug: "neck_cream",
      productLabel: "Neck Cream",
      salesChannelSlug: "amazon",
      salesChannelLabel: "Amazon",
      forecastedUnits: 100,
      actualUnitsSold: index,
      hasActualUnitsSold: true,
      varianceUnits: index - 100,
      hasForecast: true,
    };
  });
}

function editableRowsForDays(
  dayCount: number,
): UnitDemandDashboardLoaderData["rows"] {
  return Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, index + 1));
    const isoDate = date.toISOString().slice(0, 10);
    return [
      {
        date: isoDate,
        dateLabel: `Day ${index + 1}`,
        weekdayLabel: "Wed",
        productSlug: "neck_cream",
        productLabel: "Neck Cream",
        salesChannelSlug: "amazon",
        salesChannelLabel: "Amazon",
        forecastedUnits: 100,
        actualUnitsSold: 100,
        hasActualUnitsSold: true,
        varianceUnits: 0,
        hasForecast: true,
      } satisfies UnitDemandDashboardLoaderData["rows"][number],
      {
        date: isoDate,
        dateLabel: `Day ${index + 1}`,
        weekdayLabel: "Wed",
        productSlug: "eye_gel",
        productLabel: "Eye Gel",
        salesChannelSlug: "amazon",
        salesChannelLabel: "Amazon",
        forecastedUnits: 100,
        actualUnitsSold: 100,
        hasActualUnitsSold: true,
        varianceUnits: 0,
        hasForecast: true,
      } satisfies UnitDemandDashboardLoaderData["rows"][number],
    ];
  }).flat();
}

function svgNumberAttribute(element: Element, attribute: string): number {
  const value = element.getAttribute(attribute);
  if (value === null) {
    throw new Error(`Missing SVG attribute: ${attribute}`);
  }
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid SVG number attribute: ${attribute}=${value}`);
  }
  return parsed;
}

function trendlineTooltipCount(container: Element): number {
  return container.querySelectorAll('svg rect[width="156"][height="78"]')
    .length;
}

const FILTER_MONTHS: ReadonlyArray<UnitDemandMonthOption> = [
  {
    value: "2026-07",
    label: "July 2026",
    since: "2026-07-01",
    until: "2026-07-31",
  },
  {
    value: "2026-08",
    label: "August 2026",
    since: "2026-08-01",
    until: "2026-08-31",
  },
];

const FILTER_PRODUCTS: ReadonlyArray<UnitDemandProductOption> = [
  { value: "neck_cream", label: "Neck Cream" },
  { value: "eye_gel", label: "Eye Gel" },
];

function FilterHarness() {
  const data = useLoaderData<FilterHarnessLoaderData>();
  return (
    <UnitDemandFilters
      filters={data.filters}
      months={data.months}
      products={data.products}
    />
  );
}

function BulkEditorHarness() {
  const data = useLoaderData<FilterHarnessLoaderData>();
  return (
    <UnitDemandBulkEditor
      canMutate
      filters={data.filters}
      months={data.months}
      products={data.products}
      salesChannel={{ slug: "amazon", label: "Amazon" }}
    />
  );
}

function renderFilter(loaderData: FilterHarnessLoaderData): void {
  const router = createMemoryRouter(
    [
      {
        path: "/unit-demand",
        element: (
          <UnitDemandFilters
            filters={loaderData.filters}
            months={loaderData.months}
            products={loaderData.products}
          />
        ),
      },
    ],
    { initialEntries: ["/unit-demand"] },
  );

  render(<RouterProvider router={router} />);
}

function deferredAction(): { promise: Promise<void>; resolve: () => void } {
  let resolve: (() => void) | undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  if (resolve === undefined) {
    throw new Error("Expected deferred action resolver.");
  }
  return { promise, resolve };
}

function filterHarnessData(request: Request): FilterHarnessLoaderData {
  const url = new URL(request.url);
  return {
    filters: {
      range: filterRange(url.searchParams.get("range")),
      month: url.searchParams.get("month") ?? "2026-07",
      fromDate: url.searchParams.get("from") ?? "2026-07-01",
      toDate: url.searchParams.get("to") ?? "2026-07-31",
      product: filterProduct(url.searchParams.get("product")),
    },
    months: FILTER_MONTHS,
    products: FILTER_PRODUCTS,
  };
}

function filterRange(value: string | null): UnitDemandFilterState["range"] {
  if (value === "month" || value === "custom" || value === "all") {
    return value;
  }
  return "all";
}

function filterProduct(value: string | null): UnitDemandProductFilter {
  if (value === "neck_cream" || value === "eye_gel") {
    return value;
  }
  return "all";
}

function expectSelectValue(label: string, value: string): void {
  const control = screen.getByLabelText(label);
  if (!(control instanceof HTMLSelectElement)) {
    throw new Error(`Expected ${label} to resolve to a select control.`);
  }
  expect(control.value).toBe(value);
}

function expectInputValue(label: string, value: string): void {
  const control = screen.getByLabelText(label);
  if (!(control instanceof HTMLInputElement)) {
    throw new Error(`Expected ${label} to resolve to an input control.`);
  }
  expect(control.value).toBe(value);
}

function expectHiddenInputValue(name: string, value: string): void {
  const control = document.querySelector(
    `input[type="hidden"][name="${name}"]`,
  );
  if (!(control instanceof HTMLInputElement)) {
    throw new Error(`Expected a hidden input named ${name}.`);
  }
  expect(control.value).toBe(value);
}

function expectButtonDisabled(button: HTMLElement, disabled: boolean): void {
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error("Expected a button.");
  }
  expect(button.disabled).toBe(disabled);
}

describe("UnitDemandDashboardView action banner dismissal", () => {
  const PAST_THE_WINDOW_MS =
    NOTICE_VISIBLE_DURATION_MS + NOTICE_FADE_DURATION_MS;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function submitForecast(
    actionData: UnitDemandForecastActionData,
  ): Promise<void> {
    const router = createMemoryRouter(
      [
        {
          path: "/unit-demand",
          action: () => actionData,
          element: (
            <UnitDemandDashboardView
              loaderData={loaderData({ canMutate: true })}
            />
          ),
        },
      ],
      { initialEntries: ["/unit-demand"] },
    );
    render(<RouterProvider router={router} />);

    const formData = new FormData();
    formData.set("intent", "save-forecast");
    await act(async () => {
      await router.navigate("/unit-demand", { formData, formMethod: "post" });
    });
  }

  it("dismisses a save confirmation once the hold window elapses", async () => {
    await submitForecast({
      status: "success",
      message: "1 forecast row saved.",
      forecast: null,
      savedCount: 1,
    });
    expect(screen.getByText("1 forecast row saved.")).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(PAST_THE_WINDOW_MS);
    });
    expect(screen.queryByText("1 forecast row saved.")).toBeNull();
  });

  it("keeps an invalid-forecast banner on screen", async () => {
    await submitForecast({
      status: "invalid",
      errors: ["Forecasted units must be a whole number."],
      draft: null,
    });

    act(() => {
      vi.advanceTimersByTime(PAST_THE_WINDOW_MS * 4);
    });
    expect(
      screen.getByText("Forecasted units must be a whole number."),
    ).not.toBeNull();
  });
});
