/**
 * Shared response envelope for the read-only agent tool endpoints under
 * `app/routes/api.agent-tools.*.ts`. Responses are compact JSON designed for
 * LLM consumption: bounded row counts, explicit units, and explicit date
 * ranges.
 */

export interface AgentToolSuccess<T> {
  success: true;
  data: T;
}

export interface AgentToolFailure {
  success: false;
  error: string;
}

export type AgentToolResponse<T> = AgentToolSuccess<T> | AgentToolFailure;
