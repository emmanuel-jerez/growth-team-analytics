import { describe, expect, it } from "vitest";

import { assertProdSafety } from "./prod-safety.server";

describe("assertProdSafety", () => {
  it("does not suggest a production wrapper when the caller has none", async () => {
    await expect(
      assertProdSafety({
        databaseUrl: "postgresql://user:password@prod.example.test/database",
        target: "dev",
        unattended: false,
        window: { since: "2026-01-01", until: "2026-01-01" },
        isTty: true,
        prompt: async () => "WRITE PROD",
        prodHosts: ["prod.example.test"],
        prodCommand: null,
      }),
    ).rejects.toThrow(/does not support production writes/);
  });
});
