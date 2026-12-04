import type { CroSplitTestReport } from "./cro-split-test-reporting.types";

interface CroSplitTestReportCacheEntry {
  expiresAt: number;
  reports: ReadonlyArray<CroSplitTestReport>;
}

export const CRO_SPLIT_TEST_REPORT_CACHE_TTL_MS = 5 * 60 * 1000;

const croSplitTestReportCache: Map<string, CroSplitTestReportCacheEntry> =
  new Map();
const croSplitTestReportPromises: Map<
  string,
  Promise<ReadonlyArray<CroSplitTestReport>>
> = new Map();

export function invalidateCroSplitTestReportCache(): void {
  croSplitTestReportCache.clear();
  croSplitTestReportPromises.clear();
}

export function readCroSplitTestReportCache(
  key: string,
  now: number,
): ReadonlyArray<CroSplitTestReport> | null {
  const cached: CroSplitTestReportCacheEntry | undefined =
    croSplitTestReportCache.get(key);
  if (cached !== undefined && cached.expiresAt > now) {
    return cached.reports;
  }
  if (cached !== undefined) {
    croSplitTestReportCache.delete(key);
  }
  return null;
}

export function writeCroSplitTestReportCache(
  key: string,
  reports: ReadonlyArray<CroSplitTestReport>,
  now: number,
): void {
  croSplitTestReportCache.set(key, {
    expiresAt: now + CRO_SPLIT_TEST_REPORT_CACHE_TTL_MS,
    reports,
  });
}

export function readCroSplitTestReportPromise(
  key: string,
): Promise<ReadonlyArray<CroSplitTestReport>> | undefined {
  return croSplitTestReportPromises.get(key);
}

export function writeCroSplitTestReportPromise(
  key: string,
  reportsPromise: Promise<ReadonlyArray<CroSplitTestReport>>,
): void {
  croSplitTestReportPromises.set(key, reportsPromise);
}

export function deleteCroSplitTestReportPromise(key: string): void {
  croSplitTestReportPromises.delete(key);
}
