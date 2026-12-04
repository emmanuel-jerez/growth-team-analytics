import assert from "node:assert/strict";
import os from "node:os";
import process from "node:process";
import { describe, it } from "node:test";

import { runCodexSubprocess } from "./review-rule-eval-environment.mjs";

describe("live Codex evaluation environment", () => {
  it("passes only the explicit runtime and authentication allowlist", () => {
    const result = runCodexSubprocess(
      process.execPath,
      [
        "-e",
        [
          "const present = (name) => process.env[name] !== undefined;",
          "process.stdout.write(JSON.stringify({",
          "path: present('PATH'),",
          "codexHome: present('CODEX_HOME'),",
          "openAiKey: present('OPENAI_API_KEY'),",
          "gitConfig: present('GIT_CONFIG'),",
          "gitConfigGlobal: process.env.GIT_CONFIG_GLOBAL,",
          "gitConfigNoSystem: process.env.GIT_CONFIG_NOSYSTEM,",
          "bws: present('BWS_ACCESS_TOKEN'),",
          "database: present('DATABASE_URL'),",
          "gitlab: present('GITLAB_TOKEN'),",
          "egress: present('CODEX_REVIEW_EVAL_EGRESS')",
          "}));",
        ].join(""),
      ],
      {
        environment: {
          PATH: process.env["PATH"],
          CODEX_HOME: "/tmp/codex-review-auth-sentinel",
          OPENAI_API_KEY: "approved-auth-sentinel",
          GIT_CONFIG: "/tmp/prohibited-git-config-sentinel",
          GIT_CONFIG_GLOBAL: "/tmp/prohibited-global-config-sentinel",
          GIT_CONFIG_NOSYSTEM: "0",
          BWS_ACCESS_TOKEN: "prohibited-secret-sentinel",
          DATABASE_URL: "prohibited-database-sentinel",
          GITLAB_TOKEN: "prohibited-gitlab-sentinel",
          CODEX_REVIEW_EVAL_EGRESS: "approved",
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      path: true,
      codexHome: true,
      openAiKey: true,
      gitConfig: false,
      gitConfigGlobal: os.devNull,
      gitConfigNoSystem: "1",
      bws: false,
      database: false,
      gitlab: false,
      egress: false,
    });
  });
});
