import { describe, expect, it } from "vitest";
import {
  buildMonthDescriptorsForDateRange,
  groupMonthDescriptorsByYear,
  resolveMonth,
} from "./months";

describe("month descriptor generation", () => {
  it("builds one descriptor per month in an inclusive date range", () => {
    const months = buildMonthDescriptorsForDateRange(
      "2026-01-15",
      "2026-06-03",
    );

    expect(months.map((month) => month.key)).toEqual([
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
      "2026-05",
      "2026-06",
    ]);
    expect(months[5]).toEqual({
      key: "2026-06",
      label: "June",
      since: "2026-06-01",
      until: "2026-06-30",
    });
  });

  it("falls back to the latest generated month when no URL month matches", () => {
    const months = buildMonthDescriptorsForDateRange(
      "2026-04-01",
      "2026-06-03",
    );

    expect(resolveMonth(null, months)?.key).toBe("2026-06");
    expect(resolveMonth("2026-05", months)?.key).toBe("2026-05");
  });

  it("groups generated months by calendar year", () => {
    const months = buildMonthDescriptorsForDateRange(
      "2026-11-01",
      "2027-02-02",
    );

    expect(groupMonthDescriptorsByYear(months)).toEqual([
      {
        year: "2026",
        months: [
          {
            key: "2026-11",
            label: "November",
            since: "2026-11-01",
            until: "2026-11-30",
          },
          {
            key: "2026-12",
            label: "December",
            since: "2026-12-01",
            until: "2026-12-31",
          },
        ],
      },
      {
        year: "2027",
        months: [
          {
            key: "2027-01",
            label: "January",
            since: "2027-01-01",
            until: "2027-01-31",
          },
          {
            key: "2027-02",
            label: "February",
            since: "2027-02-01",
            until: "2027-02-28",
          },
        ],
      },
    ]);
  });
});
