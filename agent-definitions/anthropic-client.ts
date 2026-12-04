/**
 * Minimal Anthropic Managed Agents API client for the sync script.
 *
 * Deliberately dependency-free (global `fetch` + `zod`, which the repo
 * already pins): `docs/dependency-policy.md` makes adding `@anthropic-ai/sdk`
 * for a dev-only script disproportionate. Now that MR 3 has grown the surface
 * to environments, vaults, and deployments, that trade-off is worth
 * re-checking if a fourth resource type appears.
 *
 * The agent methods and the provisioning methods are deliberately reachable
 * from different CLIs. `sync.ts` calls only the `/v1/agents` methods, so
 * `managed-agents:sync` still cannot create or activate a schedule; `deploy.ts`
 * owns everything that can cause an agent to actually run.
 *
 * Version handling is defensive rather than currently necessary. Anthropic's
 * docs implied remote agent versions were numeric timestamps larger than
 * `Number.MAX_SAFE_INTEGER` (~1.8e18), which a plain `JSON.parse` would
 * round — corrupting the optimistic lock echoed back on update. Observed
 * live values are small integers (`1`), but the guard is kept because a
 * rounded lock would fail silently: the client parses responses with a
 * reviver that captures unsafe integers from the raw source text as decimal
 * strings, carries `version` as a string end-to-end, and serializes it back
 * as a raw JSON number via `JSON.rawJSON`. Node 24 supports both; the ES2024
 * TS lib does not yet declare them, hence the module-local typed bindings
 * below.
 */

import { z } from "zod";

import type { ManagedAgentDefinition } from "./managed-agents.types";
import { canonicalModel } from "./sync-plan";
import type { RemoteAgent } from "./sync-plan";

/**
 * Module-local typed bindings for the JSON source-text-access API that the
 * Node 24 runtime implements but the ES2024 TS lib does not yet declare
 * (reviver `context.source` + `JSON.rawJSON`). Plain assignments — no type
 * assertions, no global augmentation that could leak into app code. Remove
 * once the repo's tsconfig lib ships these declarations.
 */
type JsonReviverWithContext = (
  this: unknown,
  key: string,
  value: unknown,
  context?: { source?: string },
) => unknown;

const parseWithSourceAccess: (
  text: string,
  reviver: JsonReviverWithContext,
) => unknown = JSON.parse;

function rawJsonNumber(text: string): unknown {
  const candidate: unknown = Reflect.get(JSON, "rawJSON");
  if (typeof candidate !== "function") {
    throw new Error(
      "This runtime lacks JSON.rawJSON (Node >= 21 required); cannot serialize the agent version losslessly",
    );
  }
  return candidate.call(JSON, text);
}

const ANTHROPIC_API_BASE_URL = "https://api.anthropic.com";
const ANTHROPIC_VERSION = "2023-06-01";
const MANAGED_AGENTS_BETA = "managed-agents-2026-04-01";
const LIST_PAGE_LIMIT = 100;

const versionSchema = z.union([
  z.number().int().refine(Number.isSafeInteger, "unsafe integer version"),
  z.string().regex(/^\d+$/),
]);

const remoteAgentSchema = z.object({
  id: z.string(),
  version: versionSchema,
  name: z.string(),
  description: z.string().nullable().optional(),
  model: z.union([z.string(), z.looseObject({ id: z.string() })]),
  system: z.string().nullable().optional(),
  tools: z.array(z.unknown()).nullable().optional(),
});

const listAgentsResponseSchema = z.object({
  data: z.array(remoteAgentSchema),
  next_page: z.string().nullable().optional(),
});

const mutateAgentResponseSchema = z.object({
  id: z.string(),
  version: versionSchema,
});

export interface MutatedAgent {
  id: string;
  /** Decimal string, for the same reason as `RemoteAgent.version`. */
  version: string;
}

const namedResourceSchema = z.object({ id: z.string(), name: z.string() });
const namedListSchema = z.looseObject({
  data: z.array(namedResourceSchema),
  next_page: z.string().nullable().optional(),
});
export type NamedResource = z.infer<typeof namedResourceSchema>;

const vaultResourceSchema = z.object({
  id: z.string(),
  display_name: z.string(),
});
const vaultListSchema = z.looseObject({
  data: z.array(vaultResourceSchema),
  next_page: z.string().nullable().optional(),
});
export type VaultResource = z.infer<typeof vaultResourceSchema>;

const credentialResourceSchema = z.object({
  id: z.string(),
  auth: z.looseObject({
    type: z.string(),
    secret_name: z.string().nullable().optional(),
  }),
});
const credentialListSchema = z.looseObject({
  data: z.array(credentialResourceSchema),
  next_page: z.string().nullable().optional(),
});
export type CredentialResource = z.infer<typeof credentialResourceSchema>;

const deploymentResourceSchema = z.object({
  id: z.string(),
  // `name` and `status` are required in the documented list projection, and
  // both are parsed strictly on purpose. Reconciliation matches deployments by
  // name, so a name-less record would be read as "does not exist" and planned
  // as a create — a second armed deployment double-posting to the executive
  // channel. Failing at parse time turns that into a loud contract error.
  name: z.string(),
  status: z.enum(["active", "paused"]),
  // Documented as non-null exactly when `status` is `paused`. Still optional
  // here so a projection change surfaces as a refusal to activate rather than
  // a parse failure that would also break the --pause kill switch.
  paused_reason: z.unknown().nullable().optional(),
  // The pinned agent reference (`{id, version}`) and the kickoff turn, both
  // read only by the drift audit. Carried as `unknown` and narrowed there, for
  // the same reason `paused_reason` above is: this schema is shared with the
  // lifecycle commands, so a beta API that changes either shape must not be
  // able to take out `--pause`, the reversible kill switch. Narrowing at the
  // point of use keeps that blast radius inside the audit, which reports an
  // unreadable field as a finding rather than as a match.
  //
  // `agent.version` is what a deployment pins at creation and never advances —
  // see "A deployment pins its agent version" in `docs/managed-agents.md`.
  agent: z.unknown().nullable().optional(),
  initial_events: z.unknown().nullable().optional(),
  schedule: z
    .looseObject({
      expression: z.string().nullable().optional(),
      timezone: z.string().nullable().optional(),
      upcoming_runs_at: z.array(z.string()).nullable().optional(),
    })
    .nullable()
    .optional(),
});
const deploymentListSchema = z.object({
  data: z.array(deploymentResourceSchema),
  next_page: z.string().nullable().optional(),
});
export type DeploymentResource = z.infer<typeof deploymentResourceSchema>;

/**
 * Provisioning lookups reconcile by name against the first page only. A second
 * page means an unseen resource could share the name we are about to create, so
 * fail loudly instead: a duplicate environment or deployment is confusing to
 * unpick, and a duplicate credential `secret_name` is rejected with a 409
 * anyway. These collections hold single digits of records in this workspace, so
 * paging is a contract change worth noticing rather than absorbing.
 */
/**
 * Warns about top-level response keys the client does not know about.
 *
 * `assertSinglePage` is only a real guard if the cursor is actually named
 * `next_page`. Anthropic documents `page`/`next_page` across the Managed
 * Agents list endpoints, so it is a real guard on the environment, vault,
 * and credential lists rather than the silent no-op it might have been. This
 * warning stays as the drift detector for that: a beta API that renamed or
 * added a top-level key would otherwise turn the guard back into a no-op
 * without anyone noticing.
 */
export function warnUnknownListKeys(
  body: Record<string, unknown>,
  resource: string,
  warn: (message: string) => void = console.warn,
): void {
  const unknown = Object.keys(body).filter(
    (key) => key !== "data" && key !== "next_page",
  );
  if (unknown.length > 0) {
    warn(
      `[managed-agents] ${resource} list returned unrecognized top-level key(s): ${unknown.join(", ")}. If one of these is a pagination cursor, the single-page guard is not protecting this list — update the client and plan §3.`,
    );
  }
}

function assertSinglePage(
  nextPage: string | null | undefined,
  resource: string,
): void {
  if (typeof nextPage === "string" && nextPage !== "") {
    throw new Error(
      `Anthropic API returned more than one page of ${resource}; reconciling by name against a partial list is unsafe — extend the client to follow cursors before provisioning`,
    );
  }
}

export class AnthropicManagedAgentsClient {
  readonly #apiKey: string;

  constructor(apiKey: string) {
    this.#apiKey = apiKey;
  }

  /** Lists every agent in the workspace, following `next_page` cursors. */
  async listAgents(): Promise<RemoteAgent[]> {
    const agents: RemoteAgent[] = [];
    let page: string | null = null;
    do {
      const params = new URLSearchParams({ limit: String(LIST_PAGE_LIMIT) });
      if (page !== null) {
        params.set("page", page);
      }
      const body = await this.#request("GET", `/v1/agents?${params}`);
      const parsed = listAgentsResponseSchema.parse(body);
      for (const agent of parsed.data) {
        agents.push(normalizeRemoteAgent(agent));
      }
      if (
        parsed.next_page === undefined &&
        parsed.data.length === LIST_PAGE_LIMIT
      ) {
        // Verified against the live API (2026-07-23): a final/short page
        // omits the next_page field entirely (an empty workspace returns
        // just {"data": []}), so absence alone is normal termination. A
        // FULL page without any cursor is still treated as drift — failing
        // loudly beats silently planning against a truncated agent list
        // (a create could duplicate a name we never saw, and remote
        // archival is permanent).
        throw new Error(
          "Anthropic API GET /v1/agents returned a full page without a next_page field; verify the pagination contract before syncing",
        );
      }
      page = parsed.next_page ?? null;
    } while (page !== null);
    return agents;
  }

  async createAgent(definition: ManagedAgentDefinition): Promise<MutatedAgent> {
    const body = await this.#request(
      "POST",
      "/v1/agents",
      definitionToRequestBody(definition),
    );
    return normalizeMutatedAgent(mutateAgentResponseSchema.parse(body));
  }

  async updateAgent(
    agentId: string,
    currentVersion: string,
    definition: ManagedAgentDefinition,
  ): Promise<MutatedAgent> {
    const body = await this.#request(
      "POST",
      `/v1/agents/${agentId}`,
      updateRequestBody(definition, currentVersion),
    );
    return normalizeMutatedAgent(mutateAgentResponseSchema.parse(body));
  }

  // --- Provisioning (MR 3). Only `deploy.ts` reaches these. ---

  /** Lists non-archived environments. */
  async listEnvironments(): Promise<NamedResource[]> {
    const body = await this.#request("GET", "/v1/environments");
    const parsed = namedListSchema.parse(body);
    warnUnknownListKeys(parsed, "environments");
    assertSinglePage(parsed.next_page, "environments");
    return parsed.data;
  }

  /**
   * Creates a cloud environment with a `limited` egress allowlist. Package
   * managers and MCP servers stay disabled: these agents only need curl to
   * three known hosts, and the sandbox image already ships python3.
   */
  async createEnvironment(
    name: string,
    allowedHosts: readonly string[],
  ): Promise<NamedResource> {
    const body = await this.#request(
      "POST",
      "/v1/environments",
      environmentRequestBody(allowedHosts, name),
    );
    return namedResourceSchema.parse(body);
  }

  /**
   * Updates an existing environment's allowlist in place. Omitted `config`
   * fields preserve their existing value, so this sends `networking` only.
   * Config changes apply to new containers, and every session gets a fresh
   * container, so no recreate is needed for these agents.
   */
  async updateEnvironment(
    environmentId: string,
    allowedHosts: readonly string[],
  ): Promise<NamedResource> {
    const body = await this.#request(
      "POST",
      `/v1/environments/${environmentId}`,
      environmentRequestBody(allowedHosts),
    );
    return namedResourceSchema.parse(body);
  }

  /** Retrieves one environment, for drift checking against the allowlist. */
  async getEnvironment(environmentId: string): Promise<unknown> {
    return this.#request("GET", `/v1/environments/${environmentId}`);
  }

  async listVaults(): Promise<VaultResource[]> {
    const body = await this.#request("GET", "/v1/vaults");
    const parsed = vaultListSchema.parse(body);
    warnUnknownListKeys(parsed, "vaults");
    assertSinglePage(parsed.next_page, "vaults");
    return parsed.data;
  }

  async createVault(displayName: string): Promise<VaultResource> {
    const body = await this.#request("POST", "/v1/vaults", {
      display_name: displayName,
    });
    return vaultResourceSchema.parse(body);
  }

  /**
   * Lists a vault's credentials. Secret values are write-only and never
   * returned, so existence is the only thing that can be reconciled — a
   * rotation has to be an explicit, separate act.
   */
  async listCredentials(vaultId: string): Promise<CredentialResource[]> {
    const body = await this.#request(
      "GET",
      `/v1/vaults/${vaultId}/credentials`,
    );
    const parsed = credentialListSchema.parse(body);
    warnUnknownListKeys(parsed, "vault credentials");
    assertSinglePage(parsed.next_page, "vault credentials");
    return parsed.data;
  }

  /**
   * Creates a header-only `environment_variable` credential scoped to one
   * host. Header-only is the narrow choice: a request body is assembled from
   * content the agent is working with, so body substitution is a wider
   * exposure surface than these agents need.
   */
  async createEnvironmentVariableCredential(input: {
    vaultId: string;
    displayName: string;
    secretName: string;
    secretValue: string;
    allowedHosts: readonly string[];
  }): Promise<CredentialResource> {
    const body = await this.#request(
      "POST",
      `/v1/vaults/${input.vaultId}/credentials`,
      credentialRequestBody(input),
    );
    return credentialResourceSchema.parse(body);
  }

  async listDeployments(): Promise<DeploymentResource[]> {
    const body = await this.#request(
      "GET",
      `/v1/deployments?${new URLSearchParams({ limit: String(LIST_PAGE_LIMIT) })}`,
    );
    const parsed = deploymentListSchema.parse(body);
    assertSinglePage(parsed.next_page, "deployments");
    return parsed.data;
  }

  async createDeployment(input: {
    name: string;
    agentId: string;
    environmentId: string;
    vaultIds: readonly string[];
    kickoffMessage: string;
    cronExpression: string;
    timezone: string;
  }): Promise<DeploymentResource> {
    const body = await this.#request(
      "POST",
      "/v1/deployments",
      deploymentRequestBody(input),
    );
    return deploymentResourceSchema.parse(body);
  }

  /** Suppresses future triggers. Reversible, unlike archive. */
  async pauseDeployment(deploymentId: string): Promise<DeploymentResource> {
    const body = await this.#request(
      "POST",
      `/v1/deployments/${deploymentId}/pause`,
    );
    return deploymentResourceSchema.parse(body);
  }

  async unpauseDeployment(deploymentId: string): Promise<DeploymentResource> {
    const body = await this.#request(
      "POST",
      `/v1/deployments/${deploymentId}/unpause`,
    );
    return deploymentResourceSchema.parse(body);
  }

  /**
   * Triggers one run outside the schedule. Permitted while paused, which is
   * what makes a pre-activation smoke test possible.
   */
  async runDeployment(deploymentId: string): Promise<unknown> {
    return this.#request("POST", `/v1/deployments/${deploymentId}/run`);
  }

  async #request(
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>,
  ): Promise<unknown> {
    const response = await fetch(`${ANTHROPIC_API_BASE_URL}${path}`, {
      method,
      headers: {
        "x-api-key": this.#apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "anthropic-beta": MANAGED_AGENTS_BETA,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Anthropic API ${method} ${path} failed with ${response.status}: ${text}`,
      );
    }
    return parseJsonLossless(text);
  }
}

/**
 * `JSON.parse` with a reviver that returns the raw source text (a decimal
 * string) for integers that would lose precision as `number` — agent
 * versions in particular. The `versionSchema` union accepts either shape;
 * its safe-integer refinement fails loudly if a runtime without reviver
 * source access ever lets a rounded version through.
 */
export function parseJsonLossless(text: string): unknown {
  return parseWithSourceAccess(text, (_key, value, context) => {
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      !Number.isSafeInteger(value) &&
      typeof context?.source === "string" &&
      /^\d+$/.test(context.source)
    ) {
      return context.source;
    }
    return value;
  });
}

/**
 * Wire body for create/update. Schedules are intentionally excluded — they
 * belong to scheduled deployments, which this repo never creates from sync.
 * Exported so a unit test can pin the exact key set.
 */
export function definitionToRequestBody(
  definition: ManagedAgentDefinition,
): Record<string, unknown> {
  return {
    name: definition.name,
    description: definition.description,
    model: definition.model,
    system: definition.system,
    tools: definition.tools,
  };
}

/**
 * Update body: the synced fields plus the remote version as an optimistic
 * lock, serialized back as a raw JSON number so the full precision reaches
 * the API. Exported so unit tests can pin the serialization.
 */
export function updateRequestBody(
  definition: ManagedAgentDefinition,
  currentVersion: string,
): Record<string, unknown> {
  if (!/^\d+$/.test(currentVersion)) {
    throw new Error(
      `Invalid remote agent version "${currentVersion}" for "${definition.name}"; expected a decimal integer string`,
    );
  }
  return {
    ...definitionToRequestBody(definition),
    version: rawJsonNumber(currentVersion),
  };
}

/**
 * Cloud environment `config`. Exported so tests can pin it: this is the layer
 * that decides which hosts the sandbox may reach at all, and package managers
 * and MCP servers stay off because these agents only need curl to known hosts.
 * `name` is omitted on update, where absent fields preserve their value.
 */
export function environmentRequestBody(
  allowedHosts: readonly string[],
  name?: string,
): Record<string, unknown> {
  return {
    ...(name === undefined ? {} : { name }),
    config: {
      type: "cloud",
      networking: {
        type: "limited",
        allowed_hosts: [...allowedHosts],
        allow_mcp_servers: false,
        allow_package_managers: false,
      },
    },
  };
}

export interface CredentialRequestInput {
  displayName: string;
  secretName: string;
  secretValue: string;
  allowedHosts: readonly string[];
}

/**
 * Vault credential body. Exported so tests can pin `injection_location` and
 * `allowed_hosts`: together they are what keeps a bearer token out of request
 * bodies and off every host but one. A regression here widens secret exposure
 * silently, so it is asserted rather than assumed.
 */
export function credentialRequestBody(
  input: CredentialRequestInput,
): Record<string, unknown> {
  return {
    display_name: input.displayName,
    auth: {
      type: "environment_variable",
      secret_name: input.secretName,
      secret_value: input.secretValue,
      networking: {
        type: "limited",
        allowed_hosts: [...input.allowedHosts],
      },
      injection_location: { header: true },
    },
  };
}

export interface DeploymentRequestInput {
  name: string;
  agentId: string;
  environmentId: string;
  vaultIds: readonly string[];
  kickoffMessage: string;
  cronExpression: string;
  timezone: string;
}

/** Deployment body. Exported so tests can pin the `initial_events` shape. */
export function deploymentRequestBody(
  input: DeploymentRequestInput,
): Record<string, unknown> {
  return {
    name: input.name,
    agent: input.agentId,
    environment_id: input.environmentId,
    vault_ids: [...input.vaultIds],
    initial_events: [
      {
        type: "user.message",
        content: [{ type: "text", text: input.kickoffMessage }],
      },
    ],
    schedule: {
      type: "cron",
      expression: input.cronExpression,
      timezone: input.timezone,
    },
  };
}

function normalizeMutatedAgent(
  agent: z.infer<typeof mutateAgentResponseSchema>,
): MutatedAgent {
  return { id: agent.id, version: String(agent.version) };
}

function normalizeRemoteAgent(
  agent: z.infer<typeof remoteAgentSchema>,
): RemoteAgent {
  return {
    id: agent.id,
    version: String(agent.version),
    name: agent.name,
    description: agent.description ?? "",
    model: canonicalModel(agent.model),
    system: agent.system ?? "",
    tools: agent.tools ?? [],
  };
}
