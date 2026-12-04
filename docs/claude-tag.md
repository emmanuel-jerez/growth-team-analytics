# Claude Tag ad-hoc Q&A (Slack Access bundle)

Setup for answering ad-hoc growth-analytics questions in Slack with **Claude
Tag**, backed by the read-only agent tool endpoints (`docs/agent-tools.md`).
This is the ad-hoc Q&A deliverable of the Claude agents initiative — a lookup
surface for agent-tool figures, scoped to one private analytics channel. The
scheduled briefing and watchdog are separate Anthropic Managed Agents; see
[`docs/managed-agents.md`](./managed-agents.md).

**Provisioned live on 2026-08-03**: the `growth-analytics-qa` bundle carries
the `growth-agent-tools` connection and the domain skill, attached to the
private `#growth-app` channel (`C0EXAMPLE05`). The verification checks below were run the same day against the live
endpoints: every quoted figure matched exactly, the spend/MER limitation was
disclosed rather than answered, `CANADA` was corrected to `CAN`, and the
freshness answer reflected `ingest-health`.

> Console labels, menu paths, and doc URLs below are from Anthropic's Claude Tag
> docs as read on 2026-07-31, while the feature is in public beta. Treat them as
> a strong guide and confirm against the live console — verify wording before
> relying on an exact label. Starting points:
> [overview](https://claude.com/docs/claude-tag/overview.md),
> [setup](https://claude.com/docs/claude-tag/admins/setup-overview.md),
> [connections](https://claude.com/docs/claude-tag/admins/add-connections.md),
> [custom APIs](https://claude.com/docs/claude-tag/admins/connections/custom.md),
> [per-channel scope](https://claude.com/docs/claude-tag/admins/attach-to-scope.md).

## What this provisions

Claude Tag is a team-scoped agent identity that responds to `@Claude` in the
channels an owner grants it. Access to a custom API is granted through an
**Access bundle** — a named set of **connections** (one credential each) and
instructions — attached to a **scope** (organization-wide, workspace, or a
single channel). We attach a bundle carrying:

1. A **custom HTTP API connection** to the agent tool endpoints, authenticated
   with the `AGENT_TOOLS_TOKEN_SLACK` bearer token, restricted to the
   production host and to `GET` requests under `/api/agent-tools/`.
2. The domain **skill** in
   [`agent-definitions/claude-tag-analytics-skill.md`](../agent-definitions/claude-tag-analytics-skill.md),
   which teaches MER, BRB-inclusive ROAS, the `(channel, country, product)`
   grain, which endpoint answers which question, and the response caveats that
   keep an answer honest.

The bundle is attached to **one private analytics channel**. Channel membership
is the access-control boundary for revenue data, so this is a security choice,
not a convenience one (see "Scope" below).

## Current metric scope

`daily-summary` applies the dashboard's read-time reconciliation, so its spend
and MER match the dashboard — but on a scoped basis: **mapped Meta/USA ad
spend**, which excludes TikTok, Canada, and unmapped Meta spend. The endpoint
names that basis in `spendScope.label`, and the checked-in Claude Tag skill
requires it to be quoted alongside every spend or efficiency figure, so an
answer can never read as unqualified cross-channel MER. Do not remove that
scope-labeling rule when loading the skill into the Access bundle. See
[`docs/agent-tools.md`](./agent-tools.md) for the availability labels and the
matched-dates window totals.

## Prerequisites

- The Claude app is installed in the Slack workspace, and the workspace is
  paired to the organization once from the Claude Tag admin settings
  (`https://claude.ai/admin-settings/claude-tag`). The Slack app already exists
  from unrelated work; no new app is created here.
- `AGENT_TOOLS_TOKEN_SLACK` exists in Bitwarden Secrets Manager and in the
  Vercel project env, and the app is deployed with it (minted 2026-08-03
  during the first provisioning — it did not pre-exist the code merge, so a
  re-provision on a fresh stack must mint it too). The endpoint auth guard
  already accepts this token per consumer
  (`app/lib/agent-tools/auth.server.ts`); no app change is needed for MR 4.
- The private Slack channel to scope the bundle to, and its channel ID.

## Setup steps

1. **Create the Access bundle** in the Claude Tag admin settings (for example,
   name it `growth-analytics-qa`).

2. **Add the custom HTTP API connection.** In the bundle's **Credentials** tab,
   choose **Connect another tool** → a custom/other service, and set:
   - **Credential type:** Bearer.
   - **Token value:** the `AGENT_TOOLS_TOKEN_SLACK` value from Bitwarden Secrets
     Manager. Paste it into the console only — never into this repo, an `.env`
     file, an MR description, or a Slack message.
   - **Allowed websites:** the production host only —
     `growth-team-amazon-meta-analytics.vercel.app`. A Bearer credential is only
     ever sent to hosts listed here, so this is what stops the token leaving for
     any other destination.
   - **Path / method restriction:** after saving, edit the connection to allow
     **`GET` only** and restrict the path prefix to `/api/agent-tools/`. The
     endpoints are read-only by construction, but this is defense in depth at
     the credential layer.

3. **Load the domain skill.** Add the contents of
   [`agent-definitions/claude-tag-analytics-skill.md`](../agent-definitions/claude-tag-analytics-skill.md)
   to the bundle as its skill / custom instructions. Keep the checked-in file as
   the source of truth: edit it in the repo (its guardrail test pins the
   endpoint paths, range caps, and base URL to code) and re-paste, rather than
   editing only in the console.

4. **Attach the bundle to the one private channel.** In the **Slack** tab, find
   the workspace, **Add channel**, paste the private channel's ID, and select
   the `growth-analytics-qa` bundle for that channel scope. Do **not** attach it
   to the workspace or Default Slack access scope — that would widen revenue-data
   access beyond the intended channel.

5. **Set the spend limit.** Fund the organization balance and set a spend limit
   from the usage settings (`https://claude.ai/admin-settings/usage/claude-tag`).
   Spend limits are organization/scope-level, not per-connection, so size the
   limit for this channel's expected ad-hoc use.

## Scope is the access boundary

Access is scoped to channels and workspaces, not individual users; Claude Tag
has no per-user restriction. For a **private** channel, membership is therefore
the effective boundary: members can query revenue data through `@Claude`,
non-members cannot. Never attach this bundle to a **public** channel — in most
workspaces anyone can join a public channel, which would make the join policy
the only thing standing between the org and its revenue figures. Keep the bundle
in the private-channel scope.

## Data exposed to the channel (reviewed)

The MR 1 carried gate — confirming what the endpoint responses expose before
granting a broader Slack audience the `AGENT_TOOLS_TOKEN_SLACK` — was
re-checked against current responses on 2026-07-31:

- **Operator `notes` are exposed** on `daily-summary` (per-day) and
  `channel-targets` (per target row). These are hand-entered business
  annotations, already visible on the dashboard and already served to the
  Managed Agents and the Codex MCP adapter. Exposing them to this private
  analytics channel is **acceptable** — it is the same audience seeing the same
  annotations. Residual guidance: operators must not paste secrets, credentials,
  or personal data into a `notes` field, since that free text reaches every
  authorized consumer.
- **Ingest error text is not exposed.** `ingest_runs.error_message` is captured
  in the database but deliberately omitted from the `ingest-health` summary,
  and endpoint error responses return a generic `error` string while the real
  message is logged server-side only. No stack traces, tokens, or upstream
  payloads reach the channel.

Re-run this check if the endpoint response shapes change, especially if a future
field carries free-form upstream text.

## Verification

After attaching the bundle, confirm from within the scoped private channel:

- **Known-answer ROAS matches the dashboard.** Ask for the BRB-inclusive ROAS
  of a specific `(channel, country, product)` cell against its target, and
  confirm it matches what the dashboard shows for the same dates.
- **Resolved spend matches the dashboard, with its scope stated.** Ask for
  total ad spend or efficiency over a fixed date range and confirm both match
  the dashboard for those dates, and that Claude Tag names the basis (**mapped
  Meta/USA ad spend**, **Amazon revenue ÷ mapped Meta/USA spend**) rather than
  calling it unqualified cross-channel MER. Ask about a trailing day whose
  spend has not landed and confirm it reads as unavailable, never as zero.
- **Freshness gating works.** Ask "can I trust today's numbers?" and confirm the
  answer reflects `ingest-health` rather than reporting figures blindly.
- **Vocabulary correction works.** Ask about `CANADA` and confirm Claude Tag
  corrects to `CAN` (the endpoint returns a 400 listing the valid vocabulary)
  rather than reporting "no data".
- **A non-covered channel gets no answer.** From a channel without the bundle,
  confirm `@Claude` cannot reach the API — access is bundle-scoped.

## Rotation and revocation

`AGENT_TOOLS_TOKEN_SLACK` rotates independently of the other consumers'
tokens. The full procedure — generate, update Bitwarden Secrets Manager, update
the Vercel env and redeploy, update the connection's credential in the Access
bundle, verify old token 401s and new token succeeds — lives in
[`docs/agent-tools.md`](./agent-tools.md#rotation-procedure). To revoke Claude
Tag entirely, remove `AGENT_TOOLS_TOKEN_SLACK` from the Vercel env and Bitwarden
Secrets Manager (the guard only accepts configured tokens) and detach the bundle
from the channel.
