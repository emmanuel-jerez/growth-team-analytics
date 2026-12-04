import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteNeonPreviewBranch } from "./preview-branch-cleanup.server";

const OPTIONS = {
  apiKey: "neon-api-key",
  projectId: "project-1",
  branchName: "preview/fix/example",
};

describe("deleteNeonPreviewBranch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists branches, finds the preview branch by name, and deletes it by id", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          branches: [
            { id: "br-main", name: "main" },
            { id: "br-preview", name: OPTIONS.branchName },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ branch: { id: "br-preview" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await deleteNeonPreviewBranch(OPTIONS);

    expect(result).toEqual({
      status: "deleted",
      branchName: OPTIONS.branchName,
      branchId: "br-preview",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0].toString()).toBe(
      "https://console.neon.tech/api/v2/projects/project-1/branches",
    );
    expect(fetchMock.mock.calls[1]?.[0].toString()).toBe(
      "https://console.neon.tech/api/v2/projects/project-1/branches/br-preview",
    );
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("DELETE");
  });

  it("returns not_found when the named branch is absent", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({
        branches: [{ id: "br-main", name: "main" }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await deleteNeonPreviewBranch(OPTIONS);

    expect(result).toEqual({
      status: "not_found",
      branchName: OPTIONS.branchName,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a delete 404 as not_found", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          branches: [{ id: "br-preview", name: OPTIONS.branchName }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ message: "not found" }, { status: 404 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await deleteNeonPreviewBranch(OPTIONS);

    expect(result).toEqual({
      status: "not_found",
      branchName: OPTIONS.branchName,
    });
  });

  it("throws a sanitized error when Neon branch listing fails", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ message: "nope" }, { status: 503 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(deleteNeonPreviewBranch(OPTIONS)).rejects.toThrowError(
      "Neon branch list failed with HTTP 503",
    );
  });
});
