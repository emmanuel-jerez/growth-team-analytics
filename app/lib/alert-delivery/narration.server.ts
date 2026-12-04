/**
 * Turns code-assigned incident facts into one short sentence, using a single
 * Claude Messages call.
 *
 * This module is deliberately thin. Everything that has to be correct — which
 * facts the model sees, what it is forbidden to say, and what to post when it
 * cannot be used — lives in the pure `narration-contract.ts` beside it, so those
 * invariants are testable without a client.
 *
 * The helper never throws and never blocks an alert. A missing key, an API
 * failure, a safety refusal, or a contract violation all resolve to the
 * deterministic fallback sentence: narration is presentation, the facts are the
 * alert, and a model outage must not be the reason nobody hears about
 * MER-critical spend.
 *
 * Env: `OPERATIONAL_ALERTS_ANTHROPIC_API_KEY`, deliberately a different name
 * from the control-plane `ANTHROPIC_API_KEY` used by `agent-definitions/`. The
 * serving environment gets no control-plane credential — that key can create,
 * update, and archive managed agents, and narrating an alert needs none of
 * that. Values live in Bitwarden Secrets Manager and the Vercel project
 * env; see `docs/secrets.md`.
 */

import Anthropic from "@anthropic-ai/sdk";

import {
  buildFallbackNarration,
  buildNarrationFactsBlock,
  buildNarrationSystemPrompt,
  findNarrationViolations,
} from "./narration-contract";
import type { NarrationFacts } from "./narration-contract";

export const NARRATION_API_KEY_ENV_VAR = "OPERATIONAL_ALERTS_ANTHROPIC_API_KEY";

/**
 * Adaptive thinking is on by default on this model and shares `max_tokens` with
 * the response, so the ceiling leaves room for both rather than truncating a
 * one-sentence answer mid-clause. `effort: "low"` matches the task: the model is
 * phrasing facts it was handed, not working anything out.
 */
const NARRATION_MODEL = "claude-opus-5";
const NARRATION_MAX_TOKENS = 4096;

/**
 * Outbound bounds, set explicitly because the SDK defaults are wrong for where
 * this runs.
 *
 * The client defaults to a 10-minute timeout with 2 retries. This is called
 * from inside a failing ingest, and three of the five cron routes are capped at
 * `maxDuration: 300` — so on the defaults a hung or 5xx-ing request would
 * outlast the whole function, the platform would kill the invocation, and the
 * fallback below would never run. That would quietly invert this module's one
 * promise: the alert would be lost precisely when the model was unavailable.
 *
 * Short on purpose. Narration is presentation, and a slow sentence is worth
 * less than a prompt one written by code.
 */
export const NARRATION_TIMEOUT_MS = 15_000;
export const NARRATION_MAX_RETRIES = 1;

/** Why a narration is the fallback rather than the model's sentence. */
export type NarrationFallbackReason =
  | "api_key_missing"
  | "api_error"
  | "refusal"
  | "no_text_content"
  | "contract_violation";

export interface NarrationResult {
  /** The sentence to post. Always present and always contract-clean. */
  narration: string;
  /** `model` when the call succeeded and passed the contract. */
  origin: "model" | "fallback";
  /** Set when `origin` is `fallback`. */
  fallbackReason?: NarrationFallbackReason;
  /** Contract violations found in the model's sentence, when there were any. */
  violations?: readonly string[];
}

/**
 * The one call this helper makes. Narrower than the SDK's `messages` resource on
 * purpose: it keeps the seam a test can implement in three lines, and it makes
 * the non-streaming, single-shot nature of the contract explicit at the type
 * level rather than by convention.
 */
export interface NarrationMessagesClient {
  create: (
    params: Anthropic.MessageCreateParamsNonStreaming,
  ) => Promise<Anthropic.Message>;
}

export interface NarrateIncidentOptions {
  /** Injected in tests; defaults to a client built from the env key. */
  client?: NarrationMessagesClient;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Console, "warn">;
}

export async function narrateIncident(
  facts: NarrationFacts,
  options: NarrateIncidentOptions = {},
): Promise<NarrationResult> {
  const logger = options.logger ?? console;
  const fallback = buildFallbackNarration(facts);

  const messages = options.client ?? resolveNarrationClient(options.env);
  if (messages === null) {
    logger.warn(
      `[alert-delivery] ${NARRATION_API_KEY_ENV_VAR} is not set; posting the code-assembled sentence instead of a narrated one.`,
    );
    return {
      narration: fallback,
      origin: "fallback",
      fallbackReason: "api_key_missing",
    };
  }

  let message: Anthropic.Message;
  try {
    message = await messages.create({
      model: NARRATION_MODEL,
      max_tokens: NARRATION_MAX_TOKENS,
      output_config: { effort: "low" },
      system: buildNarrationSystemPrompt(),
      messages: [{ role: "user", content: buildNarrationFactsBlock(facts) }],
    });
  } catch (error: unknown) {
    // Log the class of failure, never the body: an SDK error can carry the
    // request payload, and that is exactly what must not reach a log a Slack
    // consumer could be shown.
    logger.warn(
      `[alert-delivery] narration call failed (${describeError(error)}); falling back to the code-assembled sentence.`,
    );
    return {
      narration: fallback,
      origin: "fallback",
      fallbackReason: "api_error",
    };
  }

  if (message.stop_reason === "refusal") {
    logger.warn(
      "[alert-delivery] narration was refused by safety classifiers; falling back to the code-assembled sentence.",
    );
    return {
      narration: fallback,
      origin: "fallback",
      fallbackReason: "refusal",
    };
  }

  const text = extractText(message);
  if (text === null) {
    logger.warn(
      `[alert-delivery] narration returned no text content (stop_reason=${String(message.stop_reason)}); falling back to the code-assembled sentence.`,
    );
    return {
      narration: fallback,
      origin: "fallback",
      fallbackReason: "no_text_content",
    };
  }

  const violations = findNarrationViolations(text, facts);
  if (violations.length > 0) {
    logger.warn(
      `[alert-delivery] narration violated the contract and was discarded: ${violations.join(" ")}`,
    );
    return {
      narration: fallback,
      origin: "fallback",
      fallbackReason: "contract_violation",
      violations,
    };
  }

  return { narration: text.trim(), origin: "model" };
}

function resolveNarrationClient(
  env: NodeJS.ProcessEnv = process.env,
): NarrationMessagesClient | null {
  const apiKey = env[NARRATION_API_KEY_ENV_VAR];
  if (apiKey === undefined || apiKey.trim() === "") return null;
  return new Anthropic({
    apiKey,
    timeout: NARRATION_TIMEOUT_MS,
    maxRetries: NARRATION_MAX_RETRIES,
  }).messages;
}

/**
 * Concatenates the text blocks, ignoring thinking blocks. On this model the raw
 * chain of thought is never returned and `display` defaults to omitted, so a
 * thinking block carries no text to post even when one is present.
 */
function extractText(message: Anthropic.Message): string | null {
  const text = message.content
    .filter(
      (block: Anthropic.ContentBlock): block is Anthropic.TextBlock =>
        block.type === "text",
    )
    .map((block: Anthropic.TextBlock) => block.text)
    .join("")
    .trim();
  return text === "" ? null : text;
}

function describeError(error: unknown): string {
  if (error instanceof Anthropic.APIError) {
    return `${error.constructor.name} status=${String(error.status)}`;
  }
  if (error instanceof Error) return error.constructor.name;
  return "unknown error";
}
