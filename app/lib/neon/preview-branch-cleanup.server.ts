import type {
  DeleteNeonPreviewBranchOptions,
  DeleteNeonPreviewBranchResult,
} from "./preview-branch-cleanup.types";

interface NeonBranch {
  id: string;
  name: string;
}

const NEON_API_BASE_URL = "https://console.neon.tech/api/v2";

export async function deleteNeonPreviewBranch(
  options: DeleteNeonPreviewBranchOptions,
): Promise<DeleteNeonPreviewBranchResult> {
  const branches = await listProjectBranches(options);
  const branch = branches.find(
    (candidate) => candidate.name === options.branchName,
  );

  if (branch === undefined) {
    return { status: "not_found", branchName: options.branchName };
  }

  const deleteUrl = new URL(
    `${NEON_API_BASE_URL}/projects/${encodeURIComponent(options.projectId)}/branches/${encodeURIComponent(branch.id)}`,
  );
  const response = await fetch(deleteUrl, {
    method: "DELETE",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${options.apiKey}`,
    },
  });

  if (response.status === 404) {
    return { status: "not_found", branchName: options.branchName };
  }

  if (!response.ok) {
    throw new Error(
      `Neon branch delete failed with HTTP ${String(response.status)}`,
    );
  }

  return {
    status: "deleted",
    branchName: options.branchName,
    branchId: branch.id,
  };
}

async function listProjectBranches(
  options: DeleteNeonPreviewBranchOptions,
): Promise<NeonBranch[]> {
  const listUrl = new URL(
    `${NEON_API_BASE_URL}/projects/${encodeURIComponent(options.projectId)}/branches`,
  );
  const response = await fetch(listUrl, {
    headers: {
      accept: "application/json",
      authorization: `Bearer ${options.apiKey}`,
    },
  });

  if (!response.ok) {
    throw new Error(
      `Neon branch list failed with HTTP ${String(response.status)}`,
    );
  }

  const json: unknown = await response.json();
  return parseBranches(json);
}

function parseBranches(value: unknown): NeonBranch[] {
  if (typeof value !== "object" || value === null || !("branches" in value)) {
    throw new Error("Neon branch list response was missing branches");
  }

  const branches: unknown = value.branches;
  if (!Array.isArray(branches)) {
    throw new Error("Neon branch list response branches was not an array");
  }

  return branches.flatMap((branch): NeonBranch[] => {
    if (typeof branch !== "object" || branch === null) return [];
    if (!("id" in branch) || !("name" in branch)) return [];

    const id: unknown = branch.id;
    const name: unknown = branch.name;
    if (typeof id !== "string" || typeof name !== "string") return [];

    return [{ id, name }];
  });
}
