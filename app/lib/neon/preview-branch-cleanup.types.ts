export interface DeleteNeonPreviewBranchOptions {
  apiKey: string;
  projectId: string;
  branchName: string;
}

export interface DeleteNeonPreviewBranchDeleted {
  status: "deleted";
  branchName: string;
  branchId: string;
}

export interface DeleteNeonPreviewBranchNotFound {
  status: "not_found";
  branchName: string;
}

export type DeleteNeonPreviewBranchResult =
  DeleteNeonPreviewBranchDeleted | DeleteNeonPreviewBranchNotFound;
