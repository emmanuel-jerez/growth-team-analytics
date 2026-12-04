export interface GitLabNeonPreviewCleanupDeleted {
  ok: true;
  status: "deleted";
  branchName: string;
  sourceBranch: string;
  targetBranch: string;
}

export interface GitLabNeonPreviewCleanupNotFound {
  ok: true;
  status: "not_found";
  branchName: string;
  sourceBranch: string;
  targetBranch: string;
}

export interface GitLabNeonPreviewCleanupIgnored {
  ok: true;
  status: "ignored";
  reason: string;
}

export interface GitLabNeonPreviewCleanupFailure {
  ok: false;
  error: string;
}

export type GitLabNeonPreviewCleanupResponse =
  | GitLabNeonPreviewCleanupDeleted
  | GitLabNeonPreviewCleanupNotFound
  | GitLabNeonPreviewCleanupIgnored
  | GitLabNeonPreviewCleanupFailure;
