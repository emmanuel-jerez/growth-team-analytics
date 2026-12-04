// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AmazonRevenueDashboardView } from "./home";
import type { AmazonRevenueLoaderData, MonthData } from "./home.types";

vi.mock("~/lib/db", () => ({
  db: {},
}));

vi.mock("~/lib/ingest/last-ingest-run.server", () => ({
  formatLastUpdatedLabel: vi.fn(),
  getLastSuccessfulIngestRun: vi.fn(),
}));

function renderDashboard(loaderData: AmazonRevenueLoaderData): void {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <AmazonRevenueDashboardView loaderData={loaderData} />,
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);
}

function emptyMonth(): MonthData {
  return {
    month: {
      key: "2026-01",
      label: "January",
      since: "2026-01-01",
      until: "2026-01-31",
    },
    rows: [],
    summary: {
      totalRevenue: 0,
      dailyAverage: 0,
      peakDay: { date: "", revenue: 0 },
      lowestDay: { date: "", revenue: 0 },
      daysCount: 0,
      pendingDaysCount: 0,
    },
  };
}

function populatedMonth(): MonthData {
  return {
    month: {
      key: "2026-05",
      label: "May",
      since: "2026-05-01",
      until: "2026-05-31",
    },
    rows: [
      {
        date: "2026-05-01",
        dayOfWeek: "Friday",
        totalRevenue: 1250,
        isPending: false,
      },
      {
        date: "2026-05-02",
        dayOfWeek: "Saturday",
        totalRevenue: 950,
        isPending: true,
      },
    ],
    summary: {
      totalRevenue: 2200,
      dailyAverage: 1100,
      peakDay: { date: "2026-05-01", revenue: 1250 },
      lowestDay: { date: "2026-05-02", revenue: 950 },
      daysCount: 2,
      pendingDaysCount: 1,
    },
  };
}

afterEach(() => cleanup());

describe("AmazonRevenueDashboard rendered month states", () => {
  it("renders empty month guidance without showing pending copy", () => {
    renderDashboard({
      months: [emptyMonth()],
      activeMonthKey: "2026-01",
      lastUpdatedLabel: null,
    });

    expect(
      screen.getByText("No data available for January 2026 yet."),
    ).not.toBeNull();
    expect(screen.queryByText(/still pending/)).toBeNull();
  });

  it("renders populated revenue totals and pending day state", () => {
    renderDashboard({
      months: [populatedMonth()],
      activeMonthKey: "2026-05",
      lastUpdatedLabel: "10 minutes ago",
    });

    expect(
      screen.getByText(/2\s+days across\s+1\s+month in\s+1\s+year/),
    ).not.toBeNull();
    expect(screen.getByText(/Last updated\s+10 minutes ago/)).not.toBeNull();
    expect(screen.getAllByText("$2,200").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("img", { name: "Daily Amazon revenue trend" }),
    ).not.toBeNull();
    expect(screen.getByText(/1 day still pending/)).not.toBeNull();
    expect(screen.getByText("Pending")).not.toBeNull();
  });

  it("renders gaps for non-consecutive revenue days", () => {
    const firstRow = populatedMonth().rows[0];
    if (firstRow === undefined) {
      throw new Error("Expected a populated revenue fixture row.");
    }
    renderDashboard({
      months: [
        {
          ...populatedMonth(),
          rows: [
            firstRow,
            {
              ...firstRow,
              date: "2026-05-31",
              totalRevenue: 800,
            },
          ],
        },
      ],
      activeMonthKey: "2026-05",
      lastUpdatedLabel: null,
    });

    const chart = screen.getByRole("img", {
      name: "Daily Amazon revenue trend",
    });
    const revenueLine: SVGPathElement | null = chart.querySelector(
      'path[stroke="#0f766e"]',
    );
    if (revenueLine === null) {
      throw new Error("Expected the Amazon revenue series path to render.");
    }

    expect(revenueLine.getAttribute("d")).not.toContain("L");
  });

  it("shows the hovered revenue point's details in a tooltip", () => {
    renderDashboard({
      months: [populatedMonth()],
      activeMonthKey: "2026-05",
      lastUpdatedLabel: null,
    });

    fireEvent.pointerEnter(screen.getByLabelText("5/1, Amazon revenue, $1.3K"));

    expect(screen.getByRole("tooltip").textContent).toContain("5/1");
    expect(screen.getByRole("tooltip").textContent).toContain(
      "Amazon revenue: $1.3K",
    );

    fireEvent.pointerLeave(screen.getByLabelText("5/1, Amazon revenue, $1.3K"));
    fireEvent.focus(screen.getByLabelText("5/1, Amazon revenue, $1.3K"));

    expect(screen.getByRole("tooltip").textContent).toContain(
      "Amazon revenue: $1.3K",
    );
  });

  it("does not pre-highlight weekend revenue rows", () => {
    renderDashboard({
      months: [populatedMonth()],
      activeMonthKey: "2026-05",
      lastUpdatedLabel: null,
    });

    const weekendRow = screen.getByText("Saturday").closest("tr");

    expect(weekendRow).not.toBeNull();
    expect(weekendRow?.className).toContain("hover:bg-accent/50");
    expect(weekendRow?.className).not.toContain("bg-muted/30");
  });

  it("groups month tabs by year", () => {
    renderDashboard({
      months: [
        populatedMonth(),
        {
          ...populatedMonth(),
          month: {
            key: "2027-01",
            label: "January",
            since: "2027-01-01",
            until: "2027-01-31",
          },
          rows: [],
        },
      ],
      activeMonthKey: "2027-01",
      lastUpdatedLabel: null,
    });

    expect(screen.getByText("2026")).not.toBeNull();
    expect(screen.getByText("2027")).not.toBeNull();
    const mayTab = screen.getByRole("tab", { name: /May\s*2d/ });
    expect(mayTab.className).toContain("flex-none");
    expect(mayTab.className).not.toContain("flex-1");
    const tabsListClassName = mayTab.closest(
      '[data-slot="tabs-list"]',
    )?.className;
    expect(tabsListClassName).toContain("flex-wrap");
    expect(tabsListClassName).toContain("group-data-horizontal/tabs:h-auto");
    expect(
      screen.getByRole("heading", { name: "Amazon Revenue" }),
    ).not.toBeNull();
    expect(screen.queryByRole("heading", { name: /2026/ })).toBeNull();
  });
});
