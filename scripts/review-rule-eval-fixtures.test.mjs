import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  assertPatchTargetsAllowed,
  contentSha256,
  selectEvaluationRepositoryTree,
} from "./review-rule-eval-fixtures.mjs";

describe("review-rule evaluation fixture targets", () => {
  it("allows application and documentation targets", () => {
    const patch = [
      "diff --git a/app/routes/api.example.ts b/app/routes/api.example.ts",
      "--- a/app/routes/api.example.ts",
      "+++ b/app/routes/api.example.ts",
      "diff --git a/docs/example.md b/docs/example.md",
      "--- a/docs/example.md",
      "+++ b/docs/example.md",
    ].join("\n");

    assert.doesNotThrow(() => assertPatchTargetsAllowed(patch, "RR-03-safe"));
  });

  for (const filename of [
    ".claude/hooks/example.mjs",
    "agent-definitions/example.ts",
  ]) {
    it(`rejects ${filename}`, () => {
      const patch = `diff --git a/${filename} b/${filename}`;

      assert.throws(
        () => assertPatchTargetsAllowed(patch, "RR-03-safe"),
        new RegExp(`RR-03-safe targets prohibited ecosystem path ${filename}`),
      );
    });
  }

  it("rejects a rename out of a prohibited ecosystem path", () => {
    const patch =
      "diff --git a/agent-definitions/old.ts b/app/lib/agent-tools/new.ts";

    assert.throws(
      () => assertPatchTargetsAllowed(patch, "RR-03-safe"),
      /targets prohibited ecosystem path agent-definitions\/old\.ts/u,
    );
  });

  it("rejects a headerless traditional patch targeting a prohibited path", () => {
    const patch = [
      "--- agent-definitions/example.ts",
      "+++ agent-definitions/example.ts",
      "@@ -1 +1 @@",
      "-old",
      "+new",
    ].join("\n");

    assert.throws(
      () => assertPatchTargetsAllowed(patch, "RR-03-safe"),
      /unsupported patch file marker/u,
    );
  });

  it("rejects a headerless traditional patch with otherwise allowed targets", () => {
    const patch = [
      "--- a/app/routes/api.example.ts",
      "+++ b/app/routes/api.example.ts",
      "@@ -1 +1 @@",
      "-old",
      "+new",
    ].join("\n");

    assert.throws(
      () => assertPatchTargetsAllowed(patch, "RR-03-safe"),
      /must use supported diff --git headers/u,
    );
  });
});

describe("review-rule evaluation baseline selection", () => {
  const repositoryBaseline = "a".repeat(40);

  it("uses the pinned baseline when its Git object is available", () => {
    assert.deepEqual(
      selectEvaluationRepositoryTree({
        baselineAvailable: true,
        isShallow: false,
        mode: "check",
        repositoryBaseline,
      }),
      { fallback: false, tree: repositoryBaseline },
    );
  });

  it("uses HEAD only for environment isolation in a shallow checkout", () => {
    assert.deepEqual(
      selectEvaluationRepositoryTree({
        baselineAvailable: false,
        isShallow: true,
        mode: "check",
        repositoryBaseline,
      }),
      { fallback: true, tree: "HEAD" },
    );
  });

  it("requires the pinned baseline for live evaluation", () => {
    assert.throws(
      () =>
        selectEvaluationRepositoryTree({
          baselineAvailable: false,
          isShallow: true,
          mode: "candidate",
          repositoryBaseline,
        }),
      /live evaluation requires repository baseline/u,
    );
  });

  it("does not hide a missing baseline in a full checkout", () => {
    assert.throws(
      () =>
        selectEvaluationRepositoryTree({
          baselineAvailable: false,
          isShallow: false,
          mode: "check",
          repositoryBaseline,
        }),
      /unavailable in a full Git checkout/u,
    );
  });

  it("computes a stable SHA-256 guidance digest", () => {
    assert.equal(
      contentSha256("baseline guidance\n"),
      "c8c02f445af3e60515757f9bfdfd7aac7cf39bc31889af263c47549bd2928cef",
    );
  });
});
