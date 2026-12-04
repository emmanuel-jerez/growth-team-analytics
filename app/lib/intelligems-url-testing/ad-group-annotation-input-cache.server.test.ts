import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "../db";
import type { IntelligemsUrlMappingComparisonDataset } from "./comparison.server";
import {
  AD_GROUP_ANNOTATION_INPUT_CACHE_TTL_MS,
  fetchCachedAdGroupAnnotationInput,
  invalidateAdGroupAnnotationInputCache,
} from "./ad-group-annotation-input-cache.server";

vi.mock("../db", () => ({ db: {} }));

const EMPTY_DATASET: IntelligemsUrlMappingComparisonDataset = {
  comparison: {
    experiences: [],
    rows: [],
    totals: {
      experienceCount: 0,
      rowCount: 0,
      mismatchedRowCount: 0,
      suggestedActionCount: 0,
    },
  },
  metaAdGroupUrlMappings: [],
};

beforeEach(() => {
  invalidateAdGroupAnnotationInputCache();
});

describe("fetchCachedAdGroupAnnotationInput", () => {
  it("shares one in-flight load and reuses the result within the TTL", async () => {
    const loader = vi.fn(async () => EMPTY_DATASET);

    const [first, second] = await Promise.all([
      fetchCachedAdGroupAnnotationInput(db, loader, 1_000),
      fetchCachedAdGroupAnnotationInput(db, loader, 1_000),
    ]);
    const cached = await fetchCachedAdGroupAnnotationInput(
      db,
      loader,
      1_000 + AD_GROUP_ANNOTATION_INPUT_CACHE_TTL_MS - 1,
    );

    expect(first).toBe(EMPTY_DATASET);
    expect(second).toBe(EMPTY_DATASET);
    expect(cached).toBe(EMPTY_DATASET);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("reloads after expiry or explicit invalidation", async () => {
    const loader = vi.fn(async () => EMPTY_DATASET);

    await fetchCachedAdGroupAnnotationInput(db, loader, 1_000);
    await fetchCachedAdGroupAnnotationInput(
      db,
      loader,
      1_000 + AD_GROUP_ANNOTATION_INPUT_CACHE_TTL_MS,
    );
    invalidateAdGroupAnnotationInputCache();
    await fetchCachedAdGroupAnnotationInput(db, loader, 2_000);

    expect(loader).toHaveBeenCalledTimes(3);
  });

  it("does not let an invalidated in-flight load overwrite newer inputs", async () => {
    let resolveFirstLoad:
      ((dataset: IntelligemsUrlMappingComparisonDataset) => void) | undefined;
    const firstDatasetPromise =
      new Promise<IntelligemsUrlMappingComparisonDataset>((resolve) => {
        resolveFirstLoad = resolve;
      });
    const replacementDataset: IntelligemsUrlMappingComparisonDataset = {
      ...EMPTY_DATASET,
      metaAdGroupUrlMappings: [
        {
          channelSlug: "meta",
          destinationUrl: "https://example.com/replacement",
          effectiveFrom: "2026-07-10",
          campaignName: "NECKCREAM_META_USA_20260710",
          adGroupName: "Replacement",
          canonicalAdGroupKey: "NECKCREAM_META_USA_20260710|REPLACEMENT",
          productSlug: "neck_cream",
          countryCode: "USA",
          label: null,
          uniqueUrlId: null,
        },
      ],
    };
    const loader = vi
      .fn<() => Promise<IntelligemsUrlMappingComparisonDataset>>()
      .mockReturnValueOnce(firstDatasetPromise)
      .mockResolvedValueOnce(replacementDataset);

    const firstLoad = fetchCachedAdGroupAnnotationInput(db, loader, 1_000);
    invalidateAdGroupAnnotationInputCache();
    const replacementLoad = fetchCachedAdGroupAnnotationInput(
      db,
      loader,
      1_001,
    );
    expect(await replacementLoad).toBe(replacementDataset);

    if (resolveFirstLoad === undefined) {
      throw new Error("Expected the first cache load to start.");
    }
    resolveFirstLoad(EMPTY_DATASET);
    expect(await firstLoad).toBe(EMPTY_DATASET);
    expect(await fetchCachedAdGroupAnnotationInput(db, loader, 1_002)).toBe(
      replacementDataset,
    );
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
