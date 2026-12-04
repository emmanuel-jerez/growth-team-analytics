import { describe, expect, it } from "vitest";
import {
  initialWideGridSortDirection,
  nextWideGridSortState,
  sortWideGridRows,
  WIDE_GRID_DATE_SORT_KEY,
} from "./WideGrid.sort";
import type {
  WideGridCell,
  WideGridColumnGroup,
  WideGridRow,
} from "./WideGrid.types";

const GROUP: WideGridColumnGroup = {
  id: "usa-overall",
  label: "USA Overall Performance",
  columns: [
    { key: "overall-spend", label: "Spend", align: "right" },
    { key: "overall-notes", label: "Notes", align: "left" },
  ],
};

function row(
  date: string,
  cells: Readonly<Record<string, WideGridCell>>,
): WideGridRow {
  return {
    date,
    dayOfWeek: "Monday",
    isWeekend: false,
    isPending: false,
    cells,
  };
}

const ROWS: ReadonlyArray<WideGridRow> = [
  row("5/1", {
    "overall-spend": { display: "$100", sortValue: 100 },
    "overall-notes": { display: "Launch day" },
  }),
  row("5/2", {
    "overall-spend": { display: "$90", sortValue: 90 },
    "overall-notes": { display: "" },
  }),
  row("5/3", {
    "overall-spend": { display: "—", sortValue: null },
    "overall-notes": { display: "Anomaly" },
  }),
  row("5/4", {
    "overall-spend": { display: "$1,000", sortValue: 1000 },
    "overall-notes": { display: "Best day" },
  }),
];

function dates(rows: ReadonlyArray<WideGridRow>): ReadonlyArray<string> {
  return rows.map((entry: WideGridRow) => entry.date);
}

describe("initialWideGridSortDirection", () => {
  it("starts numeric columns descending and text columns ascending", () => {
    expect(initialWideGridSortDirection(GROUP, "overall-spend")).toBe(
      "descending",
    );
    expect(initialWideGridSortDirection(GROUP, "overall-notes")).toBe(
      "ascending",
    );
  });

  it("starts the date column descending because rows arrive oldest first", () => {
    expect(initialWideGridSortDirection(GROUP, WIDE_GRID_DATE_SORT_KEY)).toBe(
      "descending",
    );
  });
});

describe("nextWideGridSortState", () => {
  it("cycles a column through both directions and back to unsorted", () => {
    const first = nextWideGridSortState(null, "overall-spend", "descending");
    expect(first).toEqual({ key: "overall-spend", direction: "descending" });

    const second = nextWideGridSortState(first, "overall-spend", "descending");
    expect(second).toEqual({ key: "overall-spend", direction: "ascending" });

    expect(
      nextWideGridSortState(second, "overall-spend", "descending"),
    ).toBeNull();
  });

  it("restarts the cycle when a different column is pressed", () => {
    expect(
      nextWideGridSortState(
        { key: "overall-spend", direction: "ascending" },
        "overall-notes",
        "ascending",
      ),
    ).toEqual({ key: "overall-notes", direction: "ascending" });
  });
});

describe("sortWideGridRows", () => {
  it("returns the loader ordering untouched when unsorted", () => {
    expect(sortWideGridRows(ROWS, null)).toBe(ROWS);
  });

  it("orders a numeric column by raw value, not formatted text", () => {
    // "$1,000" sorts below "$90" as text; the raw sortValue must win.
    expect(
      dates(
        sortWideGridRows(ROWS, {
          key: "overall-spend",
          direction: "descending",
        }),
      ),
    ).toEqual(["5/4", "5/1", "5/2", "5/3"]);
  });

  it("keeps missing metrics last in both directions", () => {
    expect(
      dates(
        sortWideGridRows(ROWS, {
          key: "overall-spend",
          direction: "ascending",
        }),
      ),
    ).toEqual(["5/2", "5/1", "5/4", "5/3"]);
  });

  it("compares display text for columns without a sort value", () => {
    expect(
      dates(
        sortWideGridRows(ROWS, {
          key: "overall-notes",
          direction: "ascending",
        }),
      ),
    ).toEqual(["5/3", "5/4", "5/1", "5/2"]);
  });

  it("sorts the date column by original row position", () => {
    expect(
      dates(
        sortWideGridRows(ROWS, {
          key: WIDE_GRID_DATE_SORT_KEY,
          direction: "descending",
        }),
      ),
    ).toEqual(["5/4", "5/3", "5/2", "5/1"]);
  });

  it("treats an unknown column as fully missing and preserves row order", () => {
    expect(
      dates(sortWideGridRows(ROWS, { key: "nope", direction: "ascending" })),
    ).toEqual(["5/1", "5/2", "5/3", "5/4"]);
  });
});
