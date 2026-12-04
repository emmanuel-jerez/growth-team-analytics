import { and, between, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import {
  buildCroSplitTestAdGroupAnnotations,
  buildCroSplitTestReports,
} from "~/lib/attribution/cro-split-test-reporting";
import {
  deleteCroSplitTestReportPromise,
  readCroSplitTestReportCache,
  readCroSplitTestReportPromise,
  writeCroSplitTestReportCache,
  writeCroSplitTestReportPromise,
} from "~/lib/attribution/cro-split-test-report-cache.server";
import { db } from "~/lib/db";
import {
  croSplitTestMembers,
  croSplitTests,
  dailyAdGroupPerformance,
  dailyAttributionRevenue,
  metaAdGroupUrlMappings,
} from "~/lib/db/schema";
import type {
  CroSplitTestAdGroupAnnotationsByKey,
  CroSplitTestReport,
  CroSplitTestReportMemberRow,
  CroSplitTestReportingQuery,
  CroSplitTestReportRevenueRow,
  CroSplitTestReportSpendRow,
  CroSplitTestReportTestRow,
} from "./cro-split-test-reporting.types";
import type {
  CroSplitTestMemberRole,
  CroSplitTestStatus,
} from "~/lib/cro-split-tests/cro-split-test-validation.types";

type SerializableTimestamp = Date | string | null;

const DEFAULT_REPORTING_STATUSES: ReadonlyArray<"active" | "completed"> = [
  "active",
  "completed",
];
const REPORTING_STATUSES: ReadonlySet<string> = new Set([
  "draft",
  "active",
  "completed",
  "archived",
]);
const REPORTING_MEMBER_ROLES: ReadonlySet<string> = new Set([
  "control",
  "variant",
]);

function isCroSplitTestStatus(value: string): value is CroSplitTestStatus {
  return REPORTING_STATUSES.has(value);
}

function isCroSplitTestMemberRole(
  value: string,
): value is CroSplitTestMemberRole {
  return REPORTING_MEMBER_ROLES.has(value);
}

function normalizeTestRows(
  rows: ReadonlyArray<
    Omit<CroSplitTestReportTestRow, "status" | "winnerChosenAt"> & {
      status: string;
      winnerChosenAt: SerializableTimestamp;
    }
  >,
): CroSplitTestReportTestRow[] {
  return rows.map(
    (
      row: Omit<CroSplitTestReportTestRow, "status" | "winnerChosenAt"> & {
        status: string;
        winnerChosenAt: SerializableTimestamp;
      },
    ): CroSplitTestReportTestRow => {
      if (!isCroSplitTestStatus(row.status)) {
        throw new Error(`Unknown CRO split-test status: ${row.status}`);
      }
      return {
        ...row,
        status: row.status,
        winnerChosenAt: serializeTimestamp(row.winnerChosenAt),
      };
    },
  );
}

function normalizeMemberRows(
  rows: ReadonlyArray<
    Omit<CroSplitTestReportMemberRow, "role"> & {
      role: string;
    }
  >,
): CroSplitTestReportMemberRow[] {
  return rows.map(
    (
      row: Omit<CroSplitTestReportMemberRow, "role"> & {
        role: string;
      },
    ): CroSplitTestReportMemberRow => {
      if (!isCroSplitTestMemberRole(row.role)) {
        throw new Error(`Unknown CRO split-test member role: ${row.role}`);
      }
      return {
        ...row,
        role: row.role,
      };
    },
  );
}

function serializeTimestamp(value: SerializableTimestamp): string | null {
  if (value === null) return null;
  if (typeof value === "string") return value;
  return value.toISOString();
}

function croSplitTestReportCacheKey(query: CroSplitTestReportingQuery): string {
  const channelSlug: "meta" = query.channelSlug ?? "meta";
  const statuses: ReadonlyArray<"active" | "completed"> =
    query.statuses ?? DEFAULT_REPORTING_STATUSES;
  const statusKey: string = [...statuses].sort().join(",");
  return `${channelSlug}:${query.since}:${query.until}:${statusKey}`;
}

async function loadCroSplitTestReportsFromDatabase(
  query: CroSplitTestReportingQuery,
): Promise<ReadonlyArray<CroSplitTestReport>> {
  const channelSlug: "meta" = query.channelSlug ?? "meta";
  const statuses: ReadonlyArray<"active" | "completed"> =
    query.statuses ?? DEFAULT_REPORTING_STATUSES;

  const testRows = await db
    .select({
      id: croSplitTests.id,
      name: croSplitTests.name,
      productSlug: croSplitTests.productSlug,
      channelSlug: croSplitTests.channelSlug,
      controlUrl: croSplitTests.controlUrl,
      startsOn: croSplitTests.startsOn,
      endsOn: croSplitTests.endsOn,
      splitNotes: croSplitTests.splitNotes,
      notes: croSplitTests.notes,
      status: croSplitTests.status,
      winnerMemberId: croSplitTests.winnerMemberId,
      winnerEffectiveDate: croSplitTests.winnerEffectiveDate,
      winnerChosenAt: croSplitTests.winnerChosenAt,
      winnerChosenByClerkUserId: croSplitTests.winnerChosenByClerkUserId,
      winnerChosenByEmail: croSplitTests.winnerChosenByEmail,
    })
    .from(croSplitTests)
    .where(
      and(
        eq(croSplitTests.channelSlug, channelSlug),
        inArray(croSplitTests.status, statuses),
        lte(croSplitTests.startsOn, query.until),
        or(
          isNull(croSplitTests.endsOn),
          gte(croSplitTests.endsOn, query.since),
        ),
      ),
    );
  const tests: ReadonlyArray<CroSplitTestReportTestRow> =
    normalizeTestRows(testRows);

  if (tests.length === 0) {
    return [];
  }

  const testIds: string[] = tests.map(
    (test: CroSplitTestReportTestRow): string => test.id,
  );

  const memberRows = await db
    .select({
      id: croSplitTestMembers.id,
      testId: croSplitTestMembers.testId,
      role: croSplitTestMembers.role,
      destinationUrl: croSplitTestMembers.destinationUrl,
      amazonAttributionCampaignName:
        croSplitTestMembers.amazonAttributionCampaignName,
      amazonAttributionAdGroupName:
        croSplitTestMembers.amazonAttributionAdGroupName,
      amazonAttributionKey: croSplitTestMembers.amazonAttributionKey,
      canonicalAdGroupKey: croSplitTestMembers.canonicalAdGroupKey,
      splitPercentage: croSplitTestMembers.splitPercentage,
      notes: croSplitTestMembers.notes,
    })
    .from(croSplitTestMembers)
    .where(inArray(croSplitTestMembers.testId, testIds));
  const members: ReadonlyArray<CroSplitTestReportMemberRow> =
    normalizeMemberRows(memberRows);

  if (members.length === 0) {
    return buildCroSplitTestReports({
      reportingWindow: query,
      tests,
      members,
      spendRows: [],
      revenueRows: [],
    });
  }

  const campaignNames: string[] = [
    ...new Set(
      members.map(
        (member: CroSplitTestReportMemberRow): string =>
          member.amazonAttributionCampaignName,
      ),
    ),
  ];
  const canonicalAdGroupKeys: string[] = [
    ...new Set(
      members.flatMap((member: CroSplitTestReportMemberRow): string[] => {
        return member.canonicalAdGroupKey === null
          ? []
          : [member.canonicalAdGroupKey];
      }),
    ),
  ];
  const attributionIdentityWhere =
    canonicalAdGroupKeys.length === 0
      ? inArray(dailyAttributionRevenue.campaignName, campaignNames)
      : or(
          inArray(dailyAttributionRevenue.campaignName, campaignNames),
          inArray(
            dailyAttributionRevenue.canonicalAdGroupKey,
            canonicalAdGroupKeys,
          ),
        );

  const [spendRows, revenueRows]: [
    ReadonlyArray<CroSplitTestReportSpendRow>,
    ReadonlyArray<CroSplitTestReportRevenueRow>,
  ] = await Promise.all([
    db
      .select({
        testId: croSplitTests.id,
        date: dailyAdGroupPerformance.date,
        adSpend: dailyAdGroupPerformance.adSpend,
        impressions: dailyAdGroupPerformance.impressions,
        clicks: dailyAdGroupPerformance.clicks,
      })
      .from(croSplitTests)
      .innerJoin(
        metaAdGroupUrlMappings,
        and(
          eq(croSplitTests.channelSlug, metaAdGroupUrlMappings.channelSlug),
          eq(croSplitTests.controlUrl, metaAdGroupUrlMappings.destinationUrl),
        ),
      )
      .innerJoin(
        dailyAdGroupPerformance,
        and(
          eq(
            dailyAdGroupPerformance.channelSlug,
            metaAdGroupUrlMappings.channelSlug,
          ),
          eq(
            dailyAdGroupPerformance.canonicalAdGroupKey,
            metaAdGroupUrlMappings.canonicalAdGroupKey,
          ),
        ),
      )
      .where(
        and(
          inArray(croSplitTests.id, testIds),
          between(dailyAdGroupPerformance.date, query.since, query.until),
          gte(dailyAdGroupPerformance.date, croSplitTests.startsOn),
          or(
            isNull(croSplitTests.endsOn),
            lte(dailyAdGroupPerformance.date, croSplitTests.endsOn),
          ),
        ),
      ),
    db
      .select({
        date: dailyAttributionRevenue.date,
        campaignName: dailyAttributionRevenue.campaignName,
        adGroupName: dailyAttributionRevenue.adGroupName,
        canonicalAdGroupKey: dailyAttributionRevenue.canonicalAdGroupKey,
        clickThroughs: dailyAttributionRevenue.clickThroughs,
        detailPageViews: dailyAttributionRevenue.detailPageViews,
        addToCarts: dailyAttributionRevenue.addToCarts,
        purchases: dailyAttributionRevenue.purchases,
        unitsSold: dailyAttributionRevenue.unitsSold,
        revenueWithBrb: dailyAttributionRevenue.revenueWithBrb,
      })
      .from(dailyAttributionRevenue)
      .where(
        and(
          between(dailyAttributionRevenue.date, query.since, query.until),
          attributionIdentityWhere,
        ),
      ),
  ]);

  return buildCroSplitTestReports({
    reportingWindow: query,
    tests,
    members,
    spendRows,
    revenueRows,
  });
}

export async function fetchCroSplitTestReports(
  query: CroSplitTestReportingQuery,
): Promise<ReadonlyArray<CroSplitTestReport>> {
  const cacheKey: string = croSplitTestReportCacheKey(query);
  const cachedReports: ReadonlyArray<CroSplitTestReport> | null =
    readCroSplitTestReportCache(cacheKey, Date.now());
  if (cachedReports !== null) {
    return cachedReports;
  }

  const pendingReports: Promise<ReadonlyArray<CroSplitTestReport>> | undefined =
    readCroSplitTestReportPromise(cacheKey);
  if (pendingReports !== undefined) {
    return pendingReports;
  }

  const reportsPromise: Promise<ReadonlyArray<CroSplitTestReport>> =
    loadCroSplitTestReportsFromDatabase(query).then(
      (reports: ReadonlyArray<CroSplitTestReport>) => {
        writeCroSplitTestReportCache(cacheKey, reports, Date.now());
        return reports;
      },
    );
  writeCroSplitTestReportPromise(cacheKey, reportsPromise);

  try {
    return await reportsPromise;
  } finally {
    deleteCroSplitTestReportPromise(cacheKey);
  }
}

export async function fetchCroSplitTestAdGroupAnnotations(
  query: CroSplitTestReportingQuery,
): Promise<CroSplitTestAdGroupAnnotationsByKey> {
  const reports: ReadonlyArray<CroSplitTestReport> =
    await fetchCroSplitTestReports(query);
  return buildCroSplitTestAdGroupAnnotations(reports);
}
