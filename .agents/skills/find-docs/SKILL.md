---
name: find-docs
description: "Library, framework, SDK, external API, CLI, or cloud-service questions: syntax, configuration, setup, migrations, version-specific behavior, documentation, and library-specific debugging. Excludes business-logic debugging, general programming concepts, refactoring, and code review unrelated to an external technology contract."
---

# Find Current Documentation

Use Context7 before answering from memory. This repository is pnpm-only, so
run the CLI through `pnpm dlx`; never use `npm`, `npx`, `yarn`, or `bun`.

## Lookup Workflow

Run Context7 outside Codex's default sandbox because documentation lookup needs
network access. Use no more than three Context7 commands per user question.

1. Resolve the official library ID unless the user supplied an exact
   `/org/project` or `/org/project/version` ID:

   ```sh
   pnpm dlx ctx7@latest library "<official library name>" "<full user question>"
   ```

2. Choose the best result by exact name, relevant description, source
   reputation, documentation coverage, and benchmark score. Prefer an official
   source and use a listed version-specific ID when the user names a version.

3. Fetch documentation with the selected ID:

   ```sh
   pnpm dlx ctx7@latest docs <library-id> "<full user question>"
   ```

Use the fetched documentation in the answer. Prefer Context7 over web search
for developer documentation unless Context7 cannot cover the requested source.

## Query And Failure Rules

- Use the user's full question or an equally specific query; never send secrets,
  personal data, or proprietary code.
- Try one alternate library name or refined query only when the first resolution
  has no credible match, keeping the total at three commands or fewer.
- If the CLI fails with DNS, host-resolution, or fetch errors inside a sandbox,
  rerun it outside the sandbox.
- If the quota is exhausted, tell the user Context7 was unavailable and suggest
  `pnpm dlx ctx7@latest login` for higher limits. Do not silently substitute
  possibly stale training knowledge.

## Authentication

Authentication is optional. If higher limits are needed, use Context7 login or
an OS-keychain/BWS-injected `CONTEXT7_API_KEY`. Never write the key to this
repository, `.env` files, command arguments, logs, or documentation examples.
