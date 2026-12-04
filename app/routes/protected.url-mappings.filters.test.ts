import { describe, expect, it } from "vitest";

import {
  decodeUrlMappingFilters,
  overlayClientOnlyUrlMappingFilters,
} from "./protected.url-mappings.filters";

describe("overlayClientOnlyUrlMappingFilters", () => {
  it("refreshes mode and draftUrl from the live URL after a skipped loader run", () => {
    const loaderFilters = decodeUrlMappingFilters(
      new URLSearchParams("status=active&id=mapping-1"),
    );

    const overlaid = overlayClientOnlyUrlMappingFilters(
      loaderFilters,
      new URLSearchParams(
        "status=active&id=mapping-1&mode=create&draftUrl=https%3A%2F%2Fa.example",
      ),
    );

    expect(overlaid.mode).toBe("create");
    expect(overlaid.draftUrl).toBe("https://a.example");
  });

  it("clears a stale create mode when the live URL dropped it", () => {
    const loaderFilters = decodeUrlMappingFilters(
      new URLSearchParams("mode=create&draftUrl=https%3A%2F%2Fa.example"),
    );

    const overlaid = overlayClientOnlyUrlMappingFilters(
      loaderFilters,
      new URLSearchParams(""),
    );

    expect(overlaid.mode).toBe("list");
    expect(overlaid.draftUrl).toBe("");
  });

  it("keeps every server-derived filter from the loader", () => {
    const loaderFilters = decodeUrlMappingFilters(
      new URLSearchParams("view=coverage&q=neck&status=active&id=mapping-1"),
    );

    const overlaid = overlayClientOnlyUrlMappingFilters(
      loaderFilters,
      new URLSearchParams("mode=create"),
    );

    expect(overlaid).toEqual({ ...loaderFilters, mode: "create" });
  });
});
