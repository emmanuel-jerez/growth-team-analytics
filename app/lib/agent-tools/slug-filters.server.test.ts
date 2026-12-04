import { beforeEach, describe, expect, it, vi } from "vitest";

import { channels, countries, products } from "~/lib/db/schema";

import { validateSlugFilters } from "./slug-filters.server";

const { selectMock, fromMock } = vi.hoisted(() => ({
  selectMock: vi.fn(),
  fromMock: vi.fn(),
}));

vi.mock("~/lib/db", () => ({
  db: { select: selectMock },
}));

beforeEach(() => {
  selectMock.mockReset();
  fromMock.mockReset();
  selectMock.mockReturnValue({ from: fromMock });
  // Deliberately unsorted so the error message proves the sort is applied.
  fromMock.mockImplementation(async (table: unknown) => {
    if (table === channels) return [{ value: "tiktok" }, { value: "meta" }];
    if (table === countries) return [{ value: "USA" }, { value: "CAN" }];
    if (table === products) {
      return [{ value: "neck_cream" }, { value: "eye_gel" }];
    }
    throw new Error("unexpected lookup table");
  });
});

describe("validateSlugFilters", () => {
  it("runs no lookups when no filter is supplied", async () => {
    await expect(validateSlugFilters({})).resolves.toEqual({ ok: true });
    expect(selectMock).not.toHaveBeenCalled();
  });

  it("treats an explicitly undefined filter as absent", async () => {
    await expect(
      validateSlugFilters({
        channelSlug: undefined,
        countryCode: undefined,
        productSlug: undefined,
      }),
    ).resolves.toEqual({ ok: true });
    expect(selectMock).not.toHaveBeenCalled();
  });

  it("accepts known values and queries each lookup table once", async () => {
    await expect(
      validateSlugFilters({
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
      }),
    ).resolves.toEqual({ ok: true });
    expect(selectMock).toHaveBeenCalledTimes(3);
    expect(fromMock.mock.calls.map((call) => call[0])).toEqual([
      channels,
      countries,
      products,
    ]);
  });

  it("validates the channel against the slug column", async () => {
    await validateSlugFilters({ channelSlug: "meta" });

    expect(selectMock).toHaveBeenCalledWith({ value: channels.slug });
  });

  it("validates the country against the code column", async () => {
    await validateSlugFilters({ countryCode: "USA" });

    expect(selectMock).toHaveBeenCalledWith({ value: countries.code });
  });

  it("validates the product against the slug column", async () => {
    await validateSlugFilters({ productSlug: "neck_cream" });

    expect(selectMock).toHaveBeenCalledWith({ value: products.slug });
  });

  it("rejects an unknown channel with the sorted valid vocabulary", async () => {
    await expect(
      validateSlugFilters({ channelSlug: "facebook" }),
    ).resolves.toEqual({
      ok: false,
      error: 'unknown channel "facebook"; valid values: meta, tiktok',
    });
  });

  it("rejects the CANADA near-miss rather than returning an empty result", async () => {
    await expect(
      validateSlugFilters({ countryCode: "CANADA" }),
    ).resolves.toEqual({
      ok: false,
      error: 'unknown country "CANADA"; valid values: CAN, USA',
    });
  });

  it("rejects an unknown product slug", async () => {
    await expect(
      validateSlugFilters({ productSlug: "neck-cream" }),
    ).resolves.toEqual({
      ok: false,
      error: 'unknown product "neck-cream"; valid values: eye_gel, neck_cream',
    });
  });

  it("reports every unknown filter in one error, in channel/country/product order", async () => {
    await expect(
      validateSlugFilters({
        channelSlug: "facebook",
        countryCode: "CANADA",
        productSlug: "neck-cream",
      }),
    ).resolves.toEqual({
      ok: false,
      error: [
        'unknown channel "facebook"; valid values: meta, tiktok',
        'unknown country "CANADA"; valid values: CAN, USA',
        'unknown product "neck-cream"; valid values: eye_gel, neck_cream',
      ].join("; "),
    });
  });

  it("keeps a valid filter from masking an invalid one", async () => {
    await expect(
      validateSlugFilters({ channelSlug: "meta", countryCode: "CANADA" }),
    ).resolves.toEqual({
      ok: false,
      error: 'unknown country "CANADA"; valid values: CAN, USA',
    });
  });

  it("validates an empty-string filter instead of skipping it", async () => {
    await expect(validateSlugFilters({ channelSlug: "" })).resolves.toEqual({
      ok: false,
      error: 'unknown channel ""; valid values: meta, tiktok',
    });
  });
});
