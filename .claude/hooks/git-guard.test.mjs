import { execSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import process from "node:process";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const hookPath = fileURLToPath(new URL("./git-guard.mjs", import.meta.url));

// Git hooks (pre-commit, pre-push) export GIT_DIR pointing at the real
// repository; without stripping GIT_* here, the fixture `git init` calls
// reinitialize the real repo (setting core.bare=true) and the guard under
// test reads the real checkout instead of the fixture.
const hermeticEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
);

let mainRepo = "";
let featureRepo = "";

function runGuard(payload) {
  const result = spawnSync("node", [hookPath], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: hermeticEnv,
  });
  return { status: result.status, stderr: result.stderr };
}

function bashPayload(command, cwd = featureRepo) {
  return { tool_name: "Bash", cwd, tool_input: { command } };
}

beforeAll(() => {
  mainRepo = mkdtempSync(path.join(tmpdir(), "git-guard-main-"));
  execSync("git init --quiet -b main", { cwd: mainRepo, env: hermeticEnv });
  featureRepo = mkdtempSync(path.join(tmpdir(), "git-guard-feature-"));
  execSync("git init --quiet -b chore/feature", {
    cwd: featureRepo,
    env: hermeticEnv,
  });
});

afterAll(() => {
  rmSync(mainRepo, { recursive: true, force: true });
  rmSync(featureRepo, { recursive: true, force: true });
});

describe("git-guard push protection", () => {
  it.each([
    "git push origin main",
    "git push origin HEAD:main",
    "git push origin HEAD:refs/heads/main",
    "git push origin HEAD:heads/main",
    "git push origin +main",
    "git push origin refs/heads/main",
    "git push --force origin main",
    "echo hi && git push origin main",
    "git -C /somewhere/else push origin main",
    "git -c user.name=x push origin main",
  ])("blocks %s", (command) => {
    const { status, stderr } = runGuard(bashPayload(command));
    expect(status).toBe(2);
    expect(stderr).toContain("never push to origin/main");
  });

  it.each([
    "git push -u origin HEAD",
    "git push origin feature/main-page",
    "git push origin main:other-branch",
  ])("allows %s", (command) => {
    expect(runGuard(bashPayload(command)).status).toBe(0);
  });

  it("blocks git push --no-verify", () => {
    const { status, stderr } = runGuard(bashPayload("git push --no-verify"));
    expect(status).toBe(2);
    expect(stderr).toContain("must not bypass hooks");
  });

  it("blocks a subshell-wrapped push to main", () => {
    expect(runGuard(bashPayload("(git push origin main)")).status).toBe(2);
  });

  it.each([
    "git push",
    "git push origin HEAD",
    "git push -u origin HEAD",
    "git push -o ci.skip origin HEAD",
  ])(
    "blocks implicit current-branch push %s from a main checkout",
    (command) => {
      const { status, stderr } = runGuard(bashPayload(command, mainRepo));
      expect(status).toBe(2);
      expect(stderr).toContain("never push while on main");
    },
  );

  it("blocks checkout main followed by an implicit push", () => {
    const { status } = runGuard(
      bashPayload("git checkout main && git push origin HEAD"),
    );
    expect(status).toBe(2);
  });

  it("allows pushing a named feature branch from a main checkout", () => {
    const { status } = runGuard(
      bashPayload("git push origin chore/other-branch", mainRepo),
    );
    expect(status).toBe(0);
  });

  it("allows a push with value-taking options to a feature branch", () => {
    const { status } = runGuard(
      bashPayload("git push -o ci.skip origin chore/other-branch", mainRepo),
    );
    expect(status).toBe(0);
  });
});

describe("git-guard commit protection", () => {
  it.each(["git commit --no-verify -m x", "git commit -n -m x"])(
    "blocks hook bypass %s",
    (command) => {
      const { status, stderr } = runGuard(bashPayload(command));
      expect(status).toBe(2);
      expect(stderr).toContain("must not bypass hooks");
    },
  );

  it("allows commit on a feature branch", () => {
    expect(runGuard(bashPayload("git commit -m x")).status).toBe(0);
  });

  it("blocks commit when the session cwd is on main", () => {
    const { status, stderr } = runGuard(
      bashPayload("git commit -m x", mainRepo),
    );
    expect(status).toBe(2);
    expect(stderr).toContain("never commit directly on main");
  });

  it("blocks cd into a main checkout followed by commit", () => {
    const { status } = runGuard(
      bashPayload(`cd ${mainRepo} && git commit -m x`),
    );
    expect(status).toBe(2);
  });

  it("blocks git -C into a main checkout", () => {
    const { status } = runGuard(bashPayload(`git -C ${mainRepo} commit -m x`));
    expect(status).toBe(2);
  });

  it("blocks checkout main followed by commit", () => {
    const { status } = runGuard(
      bashPayload("git checkout main && git commit -m x"),
    );
    expect(status).toBe(2);
  });

  it("allows checkout of a feature branch followed by commit", () => {
    const { status } = runGuard(
      bashPayload("git checkout -b chore/next && git commit -m x"),
    );
    expect(status).toBe(0);
  });
});

describe("git-guard pass-through", () => {
  it.each([
    ["non-git command", bashPayload("pnpm test")],
    ["git read command", bashPayload("git log --oneline origin/main..HEAD")],
    [
      "non-Bash tool",
      { tool_name: "Read", cwd: "/tmp", tool_input: { file_path: "x" } },
    ],
    ["malformed JSON", "not json"],
  ])("exits 0 for %s", (_label, payload) => {
    expect(runGuard(payload).status).toBe(0);
  });
});
