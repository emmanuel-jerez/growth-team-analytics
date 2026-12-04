import os from "node:os";
import process from "node:process";
import { spawnSync } from "node:child_process";

const codexEnvironmentAllowlist = [
  "CODEX_HOME",
  "HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "NODE_EXTRA_CA_CERTS",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_ORGANIZATION",
  "OPENAI_PROJECT",
  "PATH",
  "SSL_CERT_DIR",
  "SSL_CERT_FILE",
  "TERM",
  "TMP",
  "TMPDIR",
  "TEMP",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_RUNTIME_DIR",
];

export function buildCodexEnvironment(environment) {
  const allowed = {
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: "1",
  };
  for (const variable of codexEnvironmentAllowlist) {
    if (environment[variable] !== undefined) {
      allowed[variable] = environment[variable];
    }
  }
  return allowed;
}

export function runCodexSubprocess(command, args, options = {}) {
  const { environment = process.env, ...spawnOptions } = options;
  return spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    ...spawnOptions,
    env: buildCodexEnvironment(environment),
  });
}
