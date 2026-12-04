import { describe, expect, it } from "vitest";

import { parseAgentToolDateRange, parseIsoDate } from "./date-range";

function params(entries: Record<string, string>): URLSearchParams {
  return new URLSearchParams(entries);
}

describe("parseAgentToolDateRange", () => {
  it("accepts a valid inclusive range and reports its day count", () => {
    const result = parseAgentToolDateRange(
      params({ since: "2026-07-01", until: "2026-07-07" }),
      92,
    );

    expect(result).toEqual({
      ok: true,
      range: { since: "2026-07-01", until: "2026-07-07", days: 7 },
    });
  });

  it("accepts a single-day range", () => {
    const result = parseAgentToolDateRange(
      params({ since: "2026-07-01", until: "2026-07-01" }),
      92,
    );

    expect(result).toEqual({
      ok: true,
      range: { since: "2026-07-01", until: "2026-07-01", days: 1 },
    });
  });

  it("rejects missing params", () => {
    const result = parseAgentToolDateRange(params({}), 92);
    expect(result.ok).toBe(false);
  });

  it("rejects malformed dates", () => {
    const result = parseAgentToolDateRange(
      params({ since: "2026-7-1", until: "2026-07-07" }),
      92,
    );
    expect(result.ok).toBe(false);
  });

  it("rejects impossible calendar dates", () => {
    const result = parseAgentToolDateRange(
      params({ since: "2026-02-30", until: "2026-03-01" }),
      92,
    );
    expect(result.ok).toBe(false);
  });

  it("rejects since after until", () => {
    const result = parseAgentToolDateRange(
      params({ since: "2026-07-08", until: "2026-07-07" }),
      92,
    );
    expect(result.ok).toBe(false);
  });

  it("rejects ranges above the endpoint bound", () => {
    const result = parseAgentToolDateRange(
      params({ since: "2026-01-01", until: "2026-12-31" }),
      92,
    );
    expect(result).toEqual({
      ok: false,
      error: "date range too large: 365 days requested, maximum is 92",
    });
  });
});

describe("parseIsoDate", () => {
  it("returns the value for a real ISO date", () => {
    expect(parseIsoDate("2026-07-14")).toBe("2026-07-14");
  });

  it("returns null for null, malformed, and impossible values", () => {
    expect(parseIsoDate(null)).toBeNull();
    expect(parseIsoDate("14-07-2026")).toBeNull();
    expect(parseIsoDate("2026-13-01")).toBeNull();
  });
});
