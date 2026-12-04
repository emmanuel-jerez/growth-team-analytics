import type {
  MetaUrlCoverageReviewDetail,
  MetaUrlCoverageReviewFilters,
} from "~/lib/meta-url-coverage/meta-url-coverage.types";

export interface CoverageReviewPageLoaderData {
  detail: MetaUrlCoverageReviewDetail | null;
  error: string | null;
  filters: MetaUrlCoverageReviewFilters;
  selectedKey: string | null;
}
