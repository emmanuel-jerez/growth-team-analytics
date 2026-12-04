import type { Database } from "../db";
import type { IntelligemsUrlMappingComparisonDataset } from "./comparison.server";

interface AnnotationInputCacheEntry {
  dataset: IntelligemsUrlMappingComparisonDataset;
  expiresAt: number;
}

// The underlying dataset only moves on the 6-hourly intelligems-sync cron, and
// every writer that touches it (the sync DAO, url-mapping admin mutations, CRO
// split-test admin mutations) calls invalidateAdGroupAnnotationInputCache. The
// TTL is therefore a backstop, not the freshness contract.
export const AD_GROUP_ANNOTATION_INPUT_CACHE_TTL_MS = 5 * 60 * 1000;

let cacheByDatabase = new WeakMap<Database, AnnotationInputCacheEntry>();
let promiseByDatabase = new WeakMap<
  Database,
  Promise<IntelligemsUrlMappingComparisonDataset>
>();
let cacheGeneration = 0;

export function invalidateAdGroupAnnotationInputCache(): void {
  cacheGeneration += 1;
  cacheByDatabase = new WeakMap<Database, AnnotationInputCacheEntry>();
  promiseByDatabase = new WeakMap<
    Database,
    Promise<IntelligemsUrlMappingComparisonDataset>
  >();
}

export async function fetchCachedAdGroupAnnotationInput(
  db: Database,
  loader: () => Promise<IntelligemsUrlMappingComparisonDataset>,
  now: number = Date.now(),
): Promise<IntelligemsUrlMappingComparisonDataset> {
  const cached: AnnotationInputCacheEntry | undefined = cacheByDatabase.get(db);
  if (cached !== undefined && cached.expiresAt > now) {
    return cached.dataset;
  }
  if (cached !== undefined) {
    cacheByDatabase.delete(db);
  }

  const pending: Promise<IntelligemsUrlMappingComparisonDataset> | undefined =
    promiseByDatabase.get(db);
  if (pending !== undefined) return pending;

  const loadGeneration = cacheGeneration;
  const loadPromise: Promise<IntelligemsUrlMappingComparisonDataset> =
    loader().then((dataset: IntelligemsUrlMappingComparisonDataset) => {
      if (loadGeneration === cacheGeneration) {
        cacheByDatabase.set(db, {
          dataset,
          expiresAt: now + AD_GROUP_ANNOTATION_INPUT_CACHE_TTL_MS,
        });
      }
      return dataset;
    });
  promiseByDatabase.set(db, loadPromise);

  try {
    return await loadPromise;
  } finally {
    if (promiseByDatabase.get(db) === loadPromise) {
      promiseByDatabase.delete(db);
    }
  }
}
