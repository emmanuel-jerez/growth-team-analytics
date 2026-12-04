import { spawnSync } from "node:child_process";
import { fileURLToPath, URL } from "node:url";
import { describe, expect, it } from "vitest";

const hookPath = fileURLToPath(new URL("./bws-guard.mjs", import.meta.url));

function runGuard(payload) {
  const result = spawnSync("node", [hookPath], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
  });
  return { status: result.status, stderr: result.stderr };
}

function bashPayload(command) {
  return { tool_name: "Bash", tool_input: { command } };
}

describe("bws-guard unredirected output protection", () => {
  it.each([
    "bws run -- printenv",
    "bws run -- pnpm intelligems:sync 2>&1",
    "bws secret get META_TOKEN 2>/dev/null",
    "bws secret get META_TOKEN >&2",
    'bws run -- psql -c "select 1 where 2 > 1"',
    "bws run -- bash -c 'pnpm ingest > /tmp/log 2>&1'",
    "bws secret get X --note 'see > README.md'",
    "bws run -- ./x.sh > >(tee /tmp/log)",
    "bws -o json secret list",
    "bws --access-token abc run -- printenv",
    "/usr/local/bin/bws run -- printenv",
    "set -a && . ~/.config/bws/project.env && set +a && bws run -- ./w.sh",
    "echo hi > /tmp/a && bws run -- printenv",
    "bws secret get X & echo done > /tmp/log",
    "bws run -- printenv & echo started > /tmp/status.log",
    "bws \\\n  run -- printenv",
    "echo $(bws \\\n  secret get X)",
    'bash -c "bws run -- printenv"',
    "sh -c 'bws run -- ./x.sh'",
    "eval 'bws secret get META_TOKEN'",
    "bash -c 'bws run -- x > /tmp/log 2>&1'",
    "xargs -I{} bash -c 'bws secret get {}' < /tmp/names",
    "node -e \"require('node:child_process').execSync('bws secret get X',{stdio:'inherit'})\"",
    "python3 -c \"import subprocess; subprocess.run(['bws','run','--','printenv'])\"",
    "bws run -- echo \"can't\" 'x > /tmp/f'",
    "bws secret get X 1>&2",
    'bws run --shell /bin/bash -- curl -s -d "{\\"filter\\": \\"count > results.tmp\\"}" https://api.example.com',
    "bws run -- ./x.sh > /tmp/log 2>&1 && cat /tmp/log",
    "bws run -- ./x.sh > /tmp/log 2>&1; head -50 /tmp/log",
  ])("blocks %s", (command) => {
    const { status, stderr } = runGuard(bashPayload(command));
    expect(status).toBe(2);
    expect(stderr).toContain("bws-guard.mjs");
  });

  it.each([
    "bws run -- ./script.sh > /tmp/log 2>&1",
    "bws run -- ./script.sh >> /tmp/log 2>&1",
    "bws run -- ./script.sh &> /tmp/log",
    "bws run -- ./x.sh > /tmp/l 2>&1; echo done",
    "bws run -- ./x.sh > /tmp/l 2>&1 && grep -vE 'TOKEN|SECRET' /tmp/l",
    'bws run -- curl -s -d "{\\"a\\": \\"b\\"}" https://x > /tmp/out.json 2>&1',
    "bws run -- ./x.sh > /tmp/l 2>&1 &",
    "bws run -- bash -c 'a && b' > /tmp/log 2>&1",
    "bws run --shell /bin/bash -- 'curl -s url; echo done' > /tmp/out.json 2>&1",
    'set -a && . "$HOME/.config/bws/project.env" && set +a && bws run -- "$S/w.sh" > "$S/out.log" 2>&1',
  ])("allows redirected %s", (command) => {
    expect(runGuard(bashPayload(command)).status).toBe(0);
  });
});

describe("bws-guard pipe protection", () => {
  it.each([
    "bws run -- ./script.sh 2>&1 | grep -v TOKEN",
    "bws run -- ./script.sh > /tmp/log 2>&1 | tee /tmp/other",
    "bws secret get X | head -1",
    "bws run -- \"a'b\" | tee 'x > f'",
  ])("blocks piped %s", (command) => {
    const { status, stderr } = runGuard(bashPayload(command));
    expect(status).toBe(2);
    expect(stderr).toContain("never pipe");
  });
});

describe("bws-guard command substitution protection", () => {
  it.each([
    'TOKEN="$(bws secret get X)" && echo ok',
    "echo `bws secret get X`",
    'curl -H "Authorization: Bearer $(bws secret get GITLAB)" https://x',
    "cat <(bws secret get X)",
    "diff <(bws secret list) /tmp/expected",
  ])("blocks substitution %s", (command) => {
    const { status, stderr } = runGuard(bashPayload(command));
    expect(status).toBe(2);
    expect(stderr).toContain("substitution");
  });
});

describe("bws-guard pass-through", () => {
  it.each([
    "git status",
    "bws --version",
    "bws --help",
    "echo bws-notes.txt",
    "project-devctl pnpm dev",
    "echo 'the guard blocks bws run without a redirect'",
  ])("allows %s", (command) => {
    expect(runGuard(bashPayload(command)).status).toBe(0);
  });

  it("fails open on malformed hook input", () => {
    expect(runGuard("not json").status).toBe(0);
  });

  it("ignores non-Bash tools", () => {
    expect(
      runGuard({ tool_name: "Write", tool_input: { command: "bws run" } })
        .status,
    ).toBe(0);
  });
});
