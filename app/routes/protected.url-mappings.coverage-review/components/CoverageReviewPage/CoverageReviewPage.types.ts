import type {
  MetaUrlCoverageReviewDetail,
  MetaUrlCoverageReviewFilters,
} from "~/lib/meta-url-coverage/meta-url-coverage.types";

export interface CoverageReviewPageProps {
  detail: MetaUrlCoverageReviewDetail | null;
  error: string | null;
  filters: MetaUrlCoverageReviewFilters;
  selectedKey: string | null;
}
