// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type {
  WideGridColumnGroup,
  WideGridRow,
} from "~/components/WideGrid/WideGrid.types";
import { SplitGrid } from "./SplitGrid";

const GROUPS: ReadonlyArray<WideGridColumnGroup> = [
  {
    id: "usa-overall",
    label: "USA Overall Performance",
    columns: [
      { key: "overall-revenue", label: "Amazon Revenue", align: "right" },
    ],
  },
];

function row(date: string, revenue: number): WideGridRow {
  return {
    date,
    dayOfWeek: "Monday",
    isWeekend: false,
    isPending: false,
    cells: {
      "overall-revenue": { display: `$${revenue}`, sortValue: revenue },
    },
  };
}

function panelDates(): ReadonlyArray<string> {
  const panel = screen.getByRole("region", { name: "USA Overall Performance" });
  return Array.from(panel.querySelectorAll("tbody tr")).map(
    (tableRow: Element) => tableRow.querySelector("td")?.textContent ?? "",
  );
}

afterEach(() => cleanup());

describe("SplitGrid", () => {
  it("keeps an active sort when the underlying rows are replaced", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <SplitGrid
        groups={GROUPS}
        rows={[row("5/1", 100), row("5/2", 300), row("5/3", 200)]}
        totals={null}
      />,
    );

    const panel = screen.getByRole("region", {
      name: "USA Overall Performance",
    });
    await user.click(
      within(panel).getByRole("button", { name: "Amazon Revenue" }),
    );
    expect(panelDates()).toEqual(["5/2", "5/3", "5/1"]);

    // Switching month or date range swaps rows without unmounting the panel,
    // so the sort must re-apply to the new data rather than silently reset.
    rerender(
      <SplitGrid
        groups={GROUPS}
        rows={[row("6/1", 500), row("6/2", 100), row("6/3", 900)]}
        totals={null}
      />,
    );

    expect(panelDates()).toEqual(["6/3", "6/1", "6/2"]);
  });
});
