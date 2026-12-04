import { describe, expect, it } from "vitest";
import {
  IntelligemsApiError,
  fetchIntelligemsExperience,
  listIntelligemsExperiences,
  resolveIntelligemsEnv,
} from "./intelligems-client.server";
import type { IntelligemsRuntime } from "./intelligems-client.types";

const EXPERIENCE_ID = "123e4567-e89b-12d3-a456-426614174000";
const VARIATION_ID = "223e4567-e89b-12d3-a456-426614174000";
const REDIRECT_ID = "323e4567-e89b-12d3-a456-426614174000";
const STARTED_AT_MS = 1_783_440_000_000;
const LAST_UPDATED_AT_MS = 1_783_526_400_000;

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  const responseHeaders = new Headers(headers);
  if (!responseHeaders.has("content-type")) {
    responseHeaders.set("content-type", "application/json");
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders,
  });
}

function buildExperience(): unknown {
  return {
    id: EXPERIENCE_ID,
    name: "NC URL Test",
    type: "content/url",
    category: "experiment",
    status: "started",
    startedAtTs: STARTED_AT_MS,
    pausedAtTs: null,
    endedAtTs: null,
    lastUpdateTs: LAST_UPDATED_AT_MS,
    variations: [
      {
        id: VARIATION_ID,
        experienceId: EXPERIENCE_ID,
        name: "Variant",
        percentage: 50,
        isControl: false,
        order: 2,
        redirects: [
          {
            id: REDIRECT_ID,
            variationId: VARIATION_ID,
            group: 1,
            originUrl: "https://example.com/origin",
            destinationUrl: "https://example.com/variant",
            queryParams: [{ key: "utm_source", value: "meta" }],
            skip: false,
            redirectOnce: true,
            filter: "matchesExactly",
            redirectType: "fullReplacement",
          },
        ],
      },
    ],
    extraBetaField: { preserved: true },
  };
}

describe("resolveIntelligemsEnv", () => {
  it("resolves token-backed config with the default base URL", () => {
    const env = resolveIntelligemsEnv({
      INTELLIGEMS_ACCESS_TOKEN: "test-token",
    });
    expect(env).toEqual({
      baseUrl: "https://api.intelligems.io",
      accessToken: "test-token",
    });
  });

  it("fails clearly when the token is missing", () => {
    expect(() => resolveIntelligemsEnv({})).toThrowError(
      /INTELLIGEMS_ACCESS_TOKEN/,
    );
  });
});

describe("listIntelligemsExperiences", () => {
  it("sends the access token header and validates the response subset", async () => {
    let requestedUrl: string | null = null;
    let requestedToken: string | null = null;
    const runtime: IntelligemsRuntime = {
      fetch: async (input, init) => {
        requestedUrl = input.toString();
        const headers = new Headers(init.headers);
        requestedToken = headers.get("intelligems-access-token");
        return jsonResponse({
          experiencesList: [buildExperience()],
          page: 1,
        });
      },
      sleep: async () => undefined,
    };

    const result = await listIntelligemsExperiences(
      { baseUrl: "https://api.example.test", accessToken: "secret-token" },
      { category: "experiment", status: "started", limit: 20, page: 1 },
      { runtime },
    );

    expect(requestedUrl).toBe(
      "https://api.example.test/v25-10-beta/experiences-list?category=experiment&status=started&limit=20&page=1",
    );
    expect(requestedToken).toBe("secret-token");
    expect(result.experiencesList[0]?.id).toBe(EXPERIENCE_ID);
  });

  it("waits for Retry-After before retrying a rate-limited request", async () => {
    const sleeps: number[] = [];
    const runtime: IntelligemsRuntime = {
      fetch: async () => {
        if (sleeps.length === 0) {
          return jsonResponse({ message: "Too many requests" }, 429, {
            "retry-after": "2",
            "x-ratelimit-remaining": "0",
          });
        }
        return jsonResponse({ experiencesList: [buildExperience()], page: 1 });
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    };

    const result = await listIntelligemsExperiences(
      { baseUrl: "https://api.example.test", accessToken: "secret-token" },
      { limit: 20, page: 1 },
      { runtime },
    );

    expect(sleeps).toEqual([2_000]);
    expect(result.experiencesList).toHaveLength(1);
  });

  it("fails before a rate-limit retry would exceed the sync deadline", async () => {
    let requestCount = 0;
    const runtime: IntelligemsRuntime = {
      fetch: async () => {
        requestCount += 1;
        return jsonResponse({ message: "Too many requests" }, 429, {
          "retry-after": "2",
        });
      },
      sleep: async () => undefined,
      now: () => 1_000,
    };

    await expect(
      listIntelligemsExperiences(
        { baseUrl: "https://api.example.test", accessToken: "secret-token" },
        { limit: 20, page: 1 },
        { runtime, deadlineAtMs: 2_500 },
      ),
    ).rejects.toThrow(/deadline would be exceeded/);

    expect(requestCount).toBe(1);
  });
});

describe("fetchIntelligemsExperience", () => {
  it("fetches and validates a detail response", async () => {
    const runtime: IntelligemsRuntime = {
      fetch: async () => jsonResponse({ experience: buildExperience() }),
      sleep: async () => undefined,
    };

    const result = await fetchIntelligemsExperience(
      { baseUrl: "https://api.example.test", accessToken: "secret-token" },
      EXPERIENCE_ID,
      { runtime },
    );

    expect(result.experience.name).toBe("NC URL Test");
    expect(
      result.experience.variations?.[0]?.redirects?.[0]?.redirectType,
    ).toBe("fullReplacement");
  });

  it("rejects detail responses missing consumed required redirect fields", async () => {
    const experience = buildExperience();
    if (!isRecord(experience)) throw new Error("fixture must be an object");
    const variations = experience["variations"];
    if (!Array.isArray(variations) || !isRecord(variations[0])) {
      throw new Error("fixture must include a variation");
    }
    const redirects = variations[0]["redirects"];
    if (!Array.isArray(redirects) || !isRecord(redirects[0])) {
      throw new Error("fixture must include a redirect");
    }
    delete redirects[0]["originUrl"];
    const runtime: IntelligemsRuntime = {
      fetch: async () => jsonResponse({ experience }),
      sleep: async () => undefined,
    };

    await expect(
      fetchIntelligemsExperience(
        { baseUrl: "https://api.example.test", accessToken: "secret-token" },
        EXPERIENCE_ID,
        { runtime },
      ),
    ).rejects.toThrow(/did not match expected shape/);
  });

  it("throws a token-safe API error for non-OK responses", async () => {
    const runtime: IntelligemsRuntime = {
      fetch: async () =>
        jsonResponse(
          {
            message:
              "Nope access_token=body-secret https://example.test/path?api_key=url-secret",
          },
          403,
        ),
      sleep: async () => undefined,
    };

    await expect(
      fetchIntelligemsExperience(
        { baseUrl: "https://api.example.test", accessToken: "secret-token" },
        EXPERIENCE_ID,
        { runtime },
      ),
    ).rejects.toThrow(IntelligemsApiError);
    await expect(
      fetchIntelligemsExperience(
        { baseUrl: "https://api.example.test", accessToken: "secret-token" },
        EXPERIENCE_ID,
        { runtime },
      ),
    ).rejects.not.toThrow(/secret-token/);
    await expect(
      fetchIntelligemsExperience(
        { baseUrl: "https://api.example.test", accessToken: "secret-token" },
        EXPERIENCE_ID,
        { runtime },
      ),
    ).rejects.not.toThrow(/body-secret|url-secret/);
  });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
