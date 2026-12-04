import { buildAmazonAttributionMemberKey } from "~/lib/cro-split-tests/cro-split-test-validation";
import {
  addNullableToPresentTotal,
  divideNullableMetric,
  parseNullableNumber,
} from "~/lib/formatting/metrics";
import type {
  CroSplitTestAdGroupAnnotation,
  CroSplitTestAdGroupAnnotationsByKey,
  CroSplitTestCoverageMetadata,
  CroSplitTestDailyReportRow,
  CroSplitTestMemberDailyRevenue,
  CroSplitTestMemberReport,
  CroSplitTestReport,
  CroSplitTestReportBuildInput,
  CroSplitTestReportMemberRow,
  CroSplitTestReportRevenueRow,
  CroSplitTestReportSpendRow,
  CroSplitTestReportTestRow,
  CroSplitTestReportTotals,
} from "./cro-split-test-reporting.types";

interface MemberAccumulator {
  member: CroSplitTestReportMemberRow;
  dailyRows: Map<string, CroSplitTestMemberDailyRevenue>;
  revenueWithBrb: number;
  clickThroughs: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
}

interface SpendAccumulator {
  adSpend: number | null;
  impressions: number | null;
  adClicks: number | null;
}

function toNumber(value: string | null): number {
  return parseNullableNumber(value) ?? 0;
}

function addSpendMetric(
  target: SpendAccumulator,
  row: CroSplitTestReportSpendRow,
): void {
  target.adSpend = addNullableToPresentTotal(
    target.adSpend,
    parseNullableNumber(row.adSpend),
  );
  target.impressions = addNullableToPresentTotal(
    target.impressions,
    row.impressions,
  );
  target.adClicks = addNullableToPresentTotal(target.adClicks, row.clicks);
}

function findOrCreateMemberAccumulator(
  byMemberId: Map<string, MemberAccumulator>,
  member: CroSplitTestReportMemberRow,
): MemberAccumulator {
  const existing: MemberAccumulator | undefined = byMemberId.get(member.id);
  if (existing !== undefined) return existing;

  const created: MemberAccumulator = {
    member,
    dailyRows: new Map(),
    revenueWithBrb: 0,
    clickThroughs: 0,
    detailPageViews: 0,
    addToCarts: 0,
    purchases: 0,
    unitsSold: 0,
  };
  byMemberId.set(member.id, created);
  return created;
}

function findOrCreateMemberDailyRevenue(
  accumulator: MemberAccumulator,
  date: string,
): CroSplitTestMemberDailyRevenue {
  const existing: CroSplitTestMemberDailyRevenue | undefined =
    accumulator.dailyRows.get(date);
  if (existing !== undefined) return existing;

  const created: CroSplitTestMemberDailyRevenue = {
    date,
    revenueWithBrb: 0,
    clickThroughs: 0,
    detailPageViews: 0,
    addToCarts: 0,
    purchases: 0,
    unitsSold: 0,
  };
  accumulator.dailyRows.set(date, created);
  return created;
}

function sortedDailyRevenueRows(
  rows: Iterable<CroSplitTestMemberDailyRevenue>,
): ReadonlyArray<CroSplitTestMemberDailyRevenue> {
  return [...rows].sort(
    (
      a: CroSplitTestMemberDailyRevenue,
      b: CroSplitTestMemberDailyRevenue,
    ): number => {
      return a.date.localeCompare(b.date);
    },
  );
}

function buildMemberReport(
  accumulator: MemberAccumulator,
  test: CroSplitTestReportTestRow,
): CroSplitTestMemberReport {
  return {
    ...accumulator.member,
    isWinner: accumulator.member.id === test.winnerMemberId,
    revenueWithBrb: accumulator.revenueWithBrb,
    clickThroughs: accumulator.clickThroughs,
    detailPageViews: accumulator.detailPageViews,
    addToCarts: accumulator.addToCarts,
    purchases: accumulator.purchases,
    unitsSold: accumulator.unitsSold,
    dailyRows: sortedDailyRevenueRows(accumulator.dailyRows.values()),
  };
}

function isWithinTestWindow(
  date: string,
  test: CroSplitTestReportTestRow,
): boolean {
  if (date < test.startsOn) return false;
  if (test.endsOn !== null && date > test.endsOn) return false;
  return true;
}

function attributionRowMatchesMember(
  row: CroSplitTestReportRevenueRow,
  member: CroSplitTestReportMemberRow,
): boolean {
  if (row.campaignName !== null && row.adGroupName !== null) {
    const attributionKey: string = buildAmazonAttributionMemberKey({
      campaignName: row.campaignName,
      adGroupName: row.adGroupName,
    });
    if (attributionKey === member.amazonAttributionKey) return true;
  }

  return (
    member.canonicalAdGroupKey !== null &&
    row.canonicalAdGroupKey === member.canonicalAdGroupKey
  );
}

function emptySpendAccumulator(): SpendAccumulator {
  return {
    adSpend: null,
    impressions: null,
    adClicks: null,
  };
}

function sortMembers(
  members: ReadonlyArray<CroSplitTestMemberReport>,
): ReadonlyArray<CroSplitTestMemberReport> {
  return [...members].sort(
    (a: CroSplitTestMemberReport, b: CroSplitTestMemberReport): number => {
      if (a.role !== b.role) return a.role === "control" ? -1 : 1;
      return a.destinationUrl.localeCompare(b.destinationUrl);
    },
  );
}

function sortReports(
  reports: ReadonlyArray<CroSplitTestReport>,
): ReadonlyArray<CroSplitTestReport> {
  return [...reports].sort(
    (a: CroSplitTestReport, b: CroSplitTestReport): number => {
      if (a.startsOn !== b.startsOn) return a.startsOn < b.startsOn ? -1 : 1;
      return a.name.localeCompare(b.name);
    },
  );
}

function findOrCreateDateSet(
  byTestId: Map<string, Set<string>>,
  testId: string,
): Set<string> {
  const existing: Set<string> | undefined = byTestId.get(testId);
  if (existing !== undefined) return existing;
  const created: Set<string> = new Set();
  byTestId.set(testId, created);
  return created;
}

function dateRange(since: string, until: string): ReadonlyArray<string> {
  const startMs: number = Date.parse(`${since}T00:00:00.000Z`);
  const endMs: number = Date.parse(`${until}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    return [];
  }

  const dates: string[] = [];
  const oneDayMs = 86_400_000;
  for (let currentMs = startMs; currentMs <= endMs; currentMs += oneDayMs) {
    dates.push(new Date(currentMs).toISOString().slice(0, 10));
  }
  return dates;
}

function maxIsoDate(a: string, b: string): string {
  return a >= b ? a : b;
}

function minIsoDate(a: string, b: string): string {
  return a <= b ? a : b;
}

function buildCoverageMetadata(input: {
  test: CroSplitTestReportTestRow;
  reportingWindow: { since: string; until: string };
  spendByTestDate: ReadonlyMap<string, SpendAccumulator>;
  revenueDates: ReadonlySet<string>;
}): CroSplitTestCoverageMetadata {
  const since: string = maxIsoDate(
    input.reportingWindow.since,
    input.test.startsOn,
  );
  const until: string = minIsoDate(
    input.reportingWindow.until,
    input.test.endsOn ?? input.reportingWindow.until,
  );
  const testWindowDates: ReadonlyArray<string> = dateRange(since, until);
  const datesMissingSpend: string[] = [];
  const datesMissingRevenue: string[] = [];
  let daysWithMatchedControlSpend = 0;
  let daysWithMatchedAttributionRevenue = 0;

  for (const date of testWindowDates) {
    const spend: SpendAccumulator | undefined = input.spendByTestDate.get(
      `${input.test.id}\0${date}`,
    );
    if (spend !== undefined && spend.adSpend !== null) {
      daysWithMatchedControlSpend += 1;
    } else {
      datesMissingSpend.push(date);
    }

    if (input.revenueDates.has(date)) {
      daysWithMatchedAttributionRevenue += 1;
    } else {
      datesMissingRevenue.push(date);
    }
  }

  return {
    testWindowDays: testWindowDates.length,
    daysWithMatchedControlSpend,
    daysWithMatchedAttributionRevenue,
    datesMissingSpend,
    datesMissingRevenue,
  };
}

export function buildCroSplitTestAdGroupAnnotations(
  reports: ReadonlyArray<CroSplitTestReport>,
): CroSplitTestAdGroupAnnotationsByKey {
  const byCanonicalKey: Record<string, CroSplitTestAdGroupAnnotation[]> = {};

  for (const report of reports) {
    for (const member of report.members) {
      if (member.canonicalAdGroupKey === null) continue;

      const annotations: CroSplitTestAdGroupAnnotation[] =
        byCanonicalKey[member.canonicalAdGroupKey] ?? [];
      annotations.push({
        testId: report.id,
        testName: report.name,
        testStatus: report.status,
        memberId: member.id,
        memberRole: member.role,
        isWinner: member.isWinner,
        winnerMemberId: report.winnerMemberId,
        winnerEffectiveDate: report.winnerEffectiveDate,
        winnerChosenAt: report.winnerChosenAt,
      });
      byCanonicalKey[member.canonicalAdGroupKey] = annotations;
    }
  }

  return byCanonicalKey;
}

export function buildCroSplitTestReports(
  input: CroSplitTestReportBuildInput,
): ReadonlyArray<CroSplitTestReport> {
  const testsById: Map<string, CroSplitTestReportTestRow> = new Map();
  const membersByTestId: Map<string, CroSplitTestReportMemberRow[]> = new Map();
  const memberAccumulatorsByTestId: Map<
    string,
    Map<string, MemberAccumulator>
  > = new Map();
  const membersByExactKey: Map<string, CroSplitTestReportMemberRow[]> =
    new Map();
  const membersByCanonicalKey: Map<string, CroSplitTestReportMemberRow[]> =
    new Map();
  const spendByTestDate: Map<string, SpendAccumulator> = new Map();
  const revenueByTestDate: Map<string, number> = new Map();
  const revenueDatesByTestId: Map<string, Set<string>> = new Map();
  const countedRevenueRows: Set<string> = new Set();

  for (const test of input.tests) {
    testsById.set(test.id, test);
    membersByTestId.set(test.id, []);
    memberAccumulatorsByTestId.set(test.id, new Map());
  }

  for (const member of input.members) {
    const test: CroSplitTestReportTestRow | undefined = testsById.get(
      member.testId,
    );
    if (test === undefined) continue;

    const testMembers: CroSplitTestReportMemberRow[] | undefined =
      membersByTestId.get(member.testId);
    if (testMembers !== undefined) {
      testMembers.push(member);
    }

    const exactMembers: CroSplitTestReportMemberRow[] =
      membersByExactKey.get(member.amazonAttributionKey) ?? [];
    exactMembers.push(member);
    membersByExactKey.set(member.amazonAttributionKey, exactMembers);

    if (member.canonicalAdGroupKey !== null) {
      const canonicalMembers: CroSplitTestReportMemberRow[] =
        membersByCanonicalKey.get(member.canonicalAdGroupKey) ?? [];
      canonicalMembers.push(member);
      membersByCanonicalKey.set(member.canonicalAdGroupKey, canonicalMembers);
    }
  }

  for (const spendRow of input.spendRows) {
    const test: CroSplitTestReportTestRow | undefined = testsById.get(
      spendRow.testId,
    );
    if (test === undefined || !isWithinTestWindow(spendRow.date, test)) {
      continue;
    }

    const key: string = `${spendRow.testId}\0${spendRow.date}`;
    const accumulator: SpendAccumulator =
      spendByTestDate.get(key) ?? emptySpendAccumulator();
    addSpendMetric(accumulator, spendRow);
    spendByTestDate.set(key, accumulator);
  }

  input.revenueRows.forEach((row, rowIndex) => {
    const exactKey: string | null =
      row.campaignName !== null && row.adGroupName !== null
        ? buildAmazonAttributionMemberKey({
            campaignName: row.campaignName,
            adGroupName: row.adGroupName,
          })
        : null;
    const candidates: CroSplitTestReportMemberRow[] = [
      ...(exactKey === null ? [] : (membersByExactKey.get(exactKey) ?? [])),
      ...(membersByCanonicalKey.get(row.canonicalAdGroupKey) ?? []),
    ];
    const matchedMemberIds: Set<string> = new Set();
    const matchedTestIds: Set<string> = new Set();
    const revenueWithBrb: number = toNumber(row.revenueWithBrb);

    for (const member of candidates) {
      if (matchedMemberIds.has(member.id)) continue;
      if (!attributionRowMatchesMember(row, member)) continue;

      const test: CroSplitTestReportTestRow | undefined = testsById.get(
        member.testId,
      );
      if (test === undefined || !isWithinTestWindow(row.date, test)) continue;

      const memberAccumulators: Map<string, MemberAccumulator> | undefined =
        memberAccumulatorsByTestId.get(member.testId);
      if (memberAccumulators === undefined) continue;

      if (!matchedTestIds.has(member.testId)) {
        const testDateKey: string = `${member.testId}\0${row.date}`;
        const rowMatchKey: string = `${testDateKey}\0${rowIndex}`;
        findOrCreateDateSet(revenueDatesByTestId, member.testId).add(row.date);
        if (!countedRevenueRows.has(rowMatchKey)) {
          revenueByTestDate.set(
            testDateKey,
            (revenueByTestDate.get(testDateKey) ?? 0) + revenueWithBrb,
          );
          countedRevenueRows.add(rowMatchKey);
        }
        matchedTestIds.add(member.testId);
      }

      matchedMemberIds.add(member.id);
      const accumulator: MemberAccumulator = findOrCreateMemberAccumulator(
        memberAccumulators,
        member,
      );
      const daily: CroSplitTestMemberDailyRevenue =
        findOrCreateMemberDailyRevenue(accumulator, row.date);

      accumulator.revenueWithBrb += revenueWithBrb;
      accumulator.clickThroughs += row.clickThroughs;
      accumulator.detailPageViews += row.detailPageViews;
      accumulator.addToCarts += row.addToCarts;
      accumulator.purchases += row.purchases;
      accumulator.unitsSold += row.unitsSold;

      daily.revenueWithBrb += revenueWithBrb;
      daily.clickThroughs += row.clickThroughs;
      daily.detailPageViews += row.detailPageViews;
      daily.addToCarts += row.addToCarts;
      daily.purchases += row.purchases;
      daily.unitsSold += row.unitsSold;
    }
  });

  const reports: CroSplitTestReport[] = [];
  for (const test of testsById.values()) {
    const memberAccumulators: Map<string, MemberAccumulator> =
      memberAccumulatorsByTestId.get(test.id) ?? new Map();
    const members: CroSplitTestMemberReport[] = [];
    const testMembers: ReadonlyArray<CroSplitTestReportMemberRow> =
      membersByTestId.get(test.id) ?? [];

    for (const member of testMembers) {
      const accumulator: MemberAccumulator = findOrCreateMemberAccumulator(
        memberAccumulators,
        member,
      );
      members.push(buildMemberReport(accumulator, test));
    }

    let totalRevenue: number = 0;
    const revenueByDate: Map<string, number> = new Map();
    for (const [key, revenue] of revenueByTestDate) {
      const [testId, date] = key.split("\0");
      if (testId !== test.id || date === undefined) continue;
      revenueByDate.set(date, revenue);
      totalRevenue += revenue;
    }

    const allDates: Set<string> = new Set(revenueByDate.keys());
    let totalSpend: SpendAccumulator = emptySpendAccumulator();
    for (const [key, spend] of spendByTestDate) {
      const [testId, date] = key.split("\0");
      if (testId !== test.id || date === undefined) continue;
      allDates.add(date);
      totalSpend = {
        adSpend: addNullableToPresentTotal(totalSpend.adSpend, spend.adSpend),
        impressions: addNullableToPresentTotal(
          totalSpend.impressions,
          spend.impressions,
        ),
        adClicks: addNullableToPresentTotal(
          totalSpend.adClicks,
          spend.adClicks,
        ),
      };
    }

    const dailyRows: CroSplitTestDailyReportRow[] = [...allDates]
      .sort((a: string, b: string): number => a.localeCompare(b))
      .map((date: string): CroSplitTestDailyReportRow => {
        const spend: SpendAccumulator =
          spendByTestDate.get(`${test.id}\0${date}`) ?? emptySpendAccumulator();
        const revenueWithBrb: number = revenueByDate.get(date) ?? 0;
        return {
          date,
          adSpend: spend.adSpend,
          impressions: spend.impressions,
          adClicks: spend.adClicks,
          revenueWithBrb,
          roas: divideNullableMetric(revenueWithBrb, spend.adSpend),
        };
      });

    const totals: CroSplitTestReportTotals = {
      adSpend: totalSpend.adSpend,
      impressions: totalSpend.impressions,
      adClicks: totalSpend.adClicks,
      revenueWithBrb: totalRevenue,
      roas: divideNullableMetric(totalRevenue, totalSpend.adSpend),
    };

    reports.push({
      ...test,
      members: sortMembers(members),
      dailyRows,
      totals,
      coverage: buildCoverageMetadata({
        test,
        reportingWindow: input.reportingWindow,
        spendByTestDate,
        revenueDates: revenueDatesByTestId.get(test.id) ?? new Set<string>(),
      }),
    });
  }

  return sortReports(reports);
}
