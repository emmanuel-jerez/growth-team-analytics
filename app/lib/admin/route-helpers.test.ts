import { describe, expect, it } from "vitest";

import {
  currentIsoDate,
  formatPacificDateTime,
  isAdminSchemaReadinessError,
  titleCase,
  toCodeOption,
  toSlugOption,
} from "./route-helpers";

describe("admin route helpers", () => {
  it("formats shared display values", () => {
    expect(titleCase("active")).toBe("Active");
    expect(titleCase("")).toBe("");
    expect(formatPacificDateTime("2026-01-02T20:05:00.000Z")).toBe(
      "Jan 2, 12:05 PM",
    );
  });

  it("builds lookup options from slug and code rows", () => {
    expect(toSlugOption({ slug: "meta", displayName: "Meta" })).toEqual({
      value: "meta",
      label: "Meta",
    });
    expect(toCodeOption({ code: "USA", displayName: "United States" })).toEqual(
      {
        value: "USA",
        label: "United States",
      },
    );
  });

  it("returns the current ISO date shape", () => {
    expect(currentIsoDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("recognizes schema readiness errors by message fragment and code", () => {
    expect(
      isAdminSchemaReadinessError(new Error('column "status" does not exist'), [
        'column "status"',
      ]),
    ).toBe(true);
    expect(
      isAdminSchemaReadinessError({ cause: { code: "42P01" } }, [
        "cro_split_tests",
      ]),
    ).toBe(true);
    expect(
      isAdminSchemaReadinessError(new Error("network failed"), [
        "cro_split_tests",
      ]),
    ).toBe(false);
  });
});
