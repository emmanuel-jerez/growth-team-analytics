/**
 * The Claude call is mocked throughout — no test here reaches the network.
 *
 * The behaviour under test is mostly about what happens when the model is *not*
 * usable. Narration is presentation and the facts are the alert, so every
 * failure mode has to degrade to the deterministic sentence rather than throw:
 * an ingest cron must not lose its alert because a model was refusing, rate
 * limited, or briefly down.
 */

import { describe, expect, it, vi } from "vitest";

import { buildFallbackNarration } from "./narration-contract";
import type { NarrationFacts } from "./narration-contract";
import {
  NARRATION_API_KEY_ENV_VAR,
  NARRATION_MAX_RETRIES,
  NARRATION_TIMEOUT_MS,
  narrateIncident,
} from "./narration.server";
import type { NarrationMessagesClient } from "./narration.server";

const FACTS: NarrationFacts = {
  headline: "Meta URL spend coverage gap",
  source: "meta_ads",
  window: { start: "2026-08-01", end: "2026-08-07" },
  coverageCondition: "product_unmapped",
  amountAtStake: 1240,
};

const silentLogger = { warn: (): void => {} };

/** The shape the client seam resolves to, without naming the SDK type twice. */
type NarrationMessage = Awaited<ReturnType<NarrationMessagesClient["create"]>>;

/**
 * Spelled out in full rather than asserted into shape. The lint rule against
 * type assertions is the reason, and it earns its keep here: a fixture cast with
 * `as` keeps compiling after the SDK adds a required response field, so the
 * tests would stop reflecting what the helper actually receives.
 */
function textMessage(text: string): NarrationMessage {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5",
    container: null,
    content: [{ type: "text", text, citations: null }],
    stop_details: null,
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      cache_creation: null,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      inference_geo: null,
      input_tokens: 10,
      output_tokens: 20,
      output_tokens_details: null,
      server_tool_use: null,
      service_tier: null,
    },
  };
}

function clientReturning(message: NarrationMessage): NarrationMessagesClient {
  return { create: vi.fn().mockResolvedValue(message) };
}

describe("narrateIncident", () => {
  it("returns the model's sentence when it satisfies the contract", async () => {
    const narration =
      "Meta URL spend ingest skipped $1,240 of unmapped spend for 2026-08-01 to 2026-08-07; that spend is missing from the MER denominator, so reported MER reads better than reality.";

    const result = await narrateIncident(FACTS, {
      client: clientReturning(textMessage(narration)),
      logger: silentLogger,
    });

    expect(result).toEqual({ narration, origin: "model" });
  });

  it("sends one non-streaming request at low effort with the contract prompt", async () => {
    const create = vi.fn().mockResolvedValue(textMessage("A clean sentence."));

    await narrateIncident(
      { headline: "Token check failed", source: "meta_ads" },
      { client: { create }, logger: silentLogger },
    );

    expect(create).toHaveBeenCalledTimes(1);
    const params = create.mock.calls[0]?.[0];
    expect(params).toMatchObject({
      model: "claude-opus-5",
      output_config: { effort: "low" },
    });
    expect(params).not.toHaveProperty("stream", true);
    // `max_tokens` has to leave room for adaptive thinking, which is on by
    // default on this model and shares the ceiling with the response.
    expect(params?.max_tokens).toBeGreaterThanOrEqual(2048);
    expect(params?.system).toContain("mapped Meta/USA ad spend");
    expect(params?.messages).toHaveLength(1);
    expect(params?.messages?.[0]?.content).toContain(
      "headline: Token check failed",
    );
  });

  it("falls back when the API key is not configured, without calling the model", async () => {
    const create = vi.fn();

    const result = await narrateIncident(FACTS, {
      env: {},
      logger: silentLogger,
    });

    expect(create).not.toHaveBeenCalled();
    expect(result.origin).toBe("fallback");
    expect(result.fallbackReason).toBe("api_key_missing");
    expect(result.narration).toBe(buildFallbackNarration(FACTS));
  });

  it("reads the key from its own env var, not the control-plane one", async () => {
    // The serving environment gets no control-plane credential, so an
    // ANTHROPIC_API_KEY that happens to be exported must not be picked up here.
    const result = await narrateIncident(FACTS, {
      env: { ANTHROPIC_API_KEY: "sk-ant-control-plane" },
      logger: silentLogger,
    });

    expect(result.fallbackReason).toBe("api_key_missing");
    expect(NARRATION_API_KEY_ENV_VAR).not.toBe("ANTHROPIC_API_KEY");
  });

  it("falls back rather than throwing when the call fails", async () => {
    const result = await narrateIncident(FACTS, {
      client: {
        create: vi.fn().mockRejectedValue(new Error("connection reset")),
      },
      logger: silentLogger,
    });

    expect(result.origin).toBe("fallback");
    expect(result.fallbackReason).toBe("api_error");
    expect(result.narration).toBe(buildFallbackNarration(FACTS));
  });

  it("never puts the upstream failure text into the posted sentence", async () => {
    const result = await narrateIncident(FACTS, {
      client: {
        create: vi
          .fn()
          .mockRejectedValue(new Error("ECONNRESET reading api.anthropic.com")),
      },
      logger: silentLogger,
    });

    expect(result.narration).not.toContain("ECONNRESET");
    expect(result.narration).not.toContain("api.anthropic.com");
  });

  it("falls back on a safety refusal", async () => {
    const refused = textMessage("");
    const result = await narrateIncident(FACTS, {
      client: clientReturning({ ...refused, stop_reason: "refusal" }),
      logger: silentLogger,
    });

    expect(result.origin).toBe("fallback");
    expect(result.fallbackReason).toBe("refusal");
  });

  it("checks the refusal before reading content, so an empty body cannot throw", async () => {
    const result = await narrateIncident(FACTS, {
      client: clientReturning({
        ...textMessage(""),
        content: [],
        stop_reason: "refusal",
      }),
      logger: silentLogger,
    });

    expect(result.fallbackReason).toBe("refusal");
  });

  it("falls back when the response carries no text block", async () => {
    const result = await narrateIncident(FACTS, {
      client: clientReturning({ ...textMessage(""), content: [] }),
      logger: silentLogger,
    });

    expect(result.origin).toBe("fallback");
    expect(result.fallbackReason).toBe("no_text_content");
  });

  it("discards a sentence that contradicts the code-assigned MER direction", async () => {
    // The specific failure to prevent: product-unmapped spend, which overstates
    // MER by never reaching the denominator, narrated as leaving MER alone.
    const result = await narrateIncident(FACTS, {
      client: clientReturning(
        textMessage(
          "Meta URL spend ingest skipped some unmapped spend, but MER is unaffected.",
        ),
      ),
      logger: silentLogger,
    });

    expect(result.origin).toBe("fallback");
    expect(result.fallbackReason).toBe("contract_violation");
    expect(result.narration).toBe(buildFallbackNarration(FACTS));
    expect(result.violations?.join(" ")).toContain('MER impact "overstated"');
  });

  it("discards a sentence that leaked upstream error text", async () => {
    const result = await narrateIncident(FACTS, {
      client: clientReturning(
        textMessage("Ingest failed with TypeError: cannot read 'spend'."),
      ),
      logger: silentLogger,
    });

    expect(result.fallbackReason).toBe("contract_violation");
    expect(result.narration).not.toContain("TypeError");
  });

  it("logs the failure class without echoing the upstream message", async () => {
    const warn = vi.fn();

    await narrateIncident(FACTS, {
      client: {
        create: vi.fn().mockRejectedValue(new Error("secret-bearing detail")),
      },
      logger: { warn },
    });

    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0]?.[0]);
    expect(logged).toContain("narration call failed");
    expect(logged).not.toContain("secret-bearing detail");
  });

  it("bounds the outbound call well inside a 300-second cron budget", () => {
    // The SDK defaults to a ten-minute timeout with two retries. On those
    // defaults a hung request outlasts the whole cron function, so the platform
    // kills the invocation and the fallback below never runs — losing the alert
    // in exactly the case this helper exists to survive.
    const worstCaseMs = NARRATION_TIMEOUT_MS * (NARRATION_MAX_RETRIES + 1);

    expect(NARRATION_TIMEOUT_MS).toBeGreaterThan(0);
    expect(worstCaseMs).toBeLessThan(60_000);
  });

  it("trims surrounding whitespace from an accepted sentence", async () => {
    const result = await narrateIncident(
      { headline: "Ingest recovered", source: "amazon_spapi" },
      {
        client: clientReturning(textMessage("  Ingest recovered cleanly.  ")),
        logger: silentLogger,
      },
    );

    expect(result.narration).toBe("Ingest recovered cleanly.");
  });
});
