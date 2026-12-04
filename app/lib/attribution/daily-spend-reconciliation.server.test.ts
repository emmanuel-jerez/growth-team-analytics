import { describe, expect, it } from "vitest";

import { assertSpendCoverageBackfillTarget } from "./daily-spend-reconciliation.server";

describe("assertSpendCoverageBackfillTarget", () => {
  it("permits development runs and refuses production until its wrapper exists", () => {
    expect(() => assertSpendCoverageBackfillTarget("dev")).not.toThrow();
    expect(() => assertSpendCoverageBackfillTarget("prod")).toThrow(
      /development-database-only/,
    );
  });
});
