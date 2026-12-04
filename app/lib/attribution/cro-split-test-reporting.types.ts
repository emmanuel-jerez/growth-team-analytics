import type {
  CroSplitTestMemberRole,
  CroSplitTestStatus,
} from "~/lib/cro-split-tests/cro-split-test-validation.types";

export interface CroSplitTestReportingQuery {
  since: string;
  until: string;
  channelSlug?: "meta";
  statuses?: ReadonlyArray<Extract<CroSplitTestStatus, "active" | "completed">>;
}

export interface CroSplitTestReportingWindow {
  since: string;
  until: string;
}

export interface CroSplitTestReportTestRow {
  id: string;
  name: string;
  productSlug: string;
  channelSlug: string;
  controlUrl: string;
  startsOn: string;
  endsOn: string | null;
  splitNotes: string | null;
  notes: string | null;
  status: CroSplitTestStatus;
  winnerMemberId: string | null;
  winnerEffectiveDate: string | null;
  winnerChosenAt: string | null;
  winnerChosenByClerkUserId: string | null;
  winnerChosenByEmail: string | null;
}

export interface CroSplitTestReportMemberRow {
  id: string;
  testId: string;
  role: CroSplitTestMemberRole;
  destinationUrl: string;
  amazonAttributionCampaignName: string;
  amazonAttributionAdGroupName: string;
  amazonAttributionKey: string;
  canonicalAdGroupKey: string | null;
  splitPercentage: string | null;
  notes: string | null;
}

export interface CroSplitTestReportSpendRow {
  testId: string;
  date: string;
  adSpend: string | null;
  impressions: number | null;
  clicks: number | null;
}

export interface CroSplitTestReportRevenueRow {
  date: string;
  campaignName: string | null;
  adGroupName: string | null;
  canonicalAdGroupKey: string;
  clickThroughs: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
  revenueWithBrb: string | null;
}

export interface CroSplitTestMemberDailyRevenue {
  date: string;
  revenueWithBrb: number;
  clickThroughs: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
}

export interface CroSplitTestMemberReport extends CroSplitTestReportMemberRow {
  isWinner: boolean;
  revenueWithBrb: number;
  clickThroughs: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
  dailyRows: ReadonlyArray<CroSplitTestMemberDailyRevenue>;
}

export interface CroSplitTestDailyReportRow {
  date: string;
  adSpend: number | null;
  impressions: number | null;
  adClicks: number | null;
  revenueWithBrb: number;
  roas: number | null;
}

export interface CroSplitTestCoverageMetadata {
  testWindowDays: number;
  daysWithMatchedControlSpend: number;
  daysWithMatchedAttributionRevenue: number;
  datesMissingSpend: ReadonlyArray<string>;
  datesMissingRevenue: ReadonlyArray<string>;
}

export interface CroSplitTestReportTotals {
  adSpend: number | null;
  impressions: number | null;
  adClicks: number | null;
  revenueWithBrb: number;
  roas: number | null;
}

export interface CroSplitTestReport extends CroSplitTestReportTestRow {
  members: ReadonlyArray<CroSplitTestMemberReport>;
  dailyRows: ReadonlyArray<CroSplitTestDailyReportRow>;
  totals: CroSplitTestReportTotals;
  coverage: CroSplitTestCoverageMetadata;
}

export interface CroSplitTestAdGroupAnnotation {
  testId: string;
  testName: string;
  testStatus: CroSplitTestStatus;
  memberId: string;
  memberRole: CroSplitTestMemberRole;
  isWinner: boolean;
  winnerMemberId: string | null;
  winnerEffectiveDate: string | null;
  winnerChosenAt: string | null;
}

export type CroSplitTestAdGroupAnnotationsByKey = Readonly<
  Record<string, ReadonlyArray<CroSplitTestAdGroupAnnotation>>
>;

export interface CroSplitTestReportBuildInput {
  reportingWindow: CroSplitTestReportingWindow;
  tests: ReadonlyArray<CroSplitTestReportTestRow>;
  members: ReadonlyArray<CroSplitTestReportMemberRow>;
  spendRows: ReadonlyArray<CroSplitTestReportSpendRow>;
  revenueRows: ReadonlyArray<CroSplitTestReportRevenueRow>;
}
