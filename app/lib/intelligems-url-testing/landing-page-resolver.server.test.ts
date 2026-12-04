import { describe, expect, it, vi } from "vitest";
import { fetch as undiciFetch, MockAgent, Response } from "undici";

import {
  createPinnedDispatcher,
  resolveIntelligemsLandingPage,
} from "./landing-page-resolver.server";
import type { LandingPageResolverRuntime } from "./landing-page-resolver.types";

const LANDING_URL = "https://amazon.beautyco.example/eye-gel-test";
const PUBLIC_ADDRESS = "93.184.216.34";

describe("resolveIntelligemsLandingPage", () => {
  it("captures one tag when multiple supported links resolve to the same identity", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(`
        <a href="https://geni.us/arm-one?utm_source=secret">Buy one</a>
        <a href="https://geni.us/arm-two">Buy two</a>
      `),
      "https://geni.us/arm-one?utm_source=secret": redirectResponse(
        "https://www.amazon.com/dp/ONE?maas=maas_adg_same&utm_source=secret",
      ),
      "https://geni.us/arm-two": redirectResponse(
        "https://www.amazon.com/dp/TWO?maas=maas_adg_same",
      ),
    });

    const result = await resolveIntelligemsLandingPage({
      effectiveUrl: LANDING_URL,
      runtime,
    });

    expect(result).toMatchObject({
      captureStatus: "captured_tag",
      attributionTag: "maas_adg_same",
      urlGeniusUrl: "https://geni.us/arm-one",
      finalAllowedUrl: "https://www.amazon.com/dp/ONE?maas=maas_adg_same",
      errorCode: null,
      sanitizedEvidence: {
        supportedLinkCount: 2,
        examinedLinkCount: 2,
        redirectCount: 2,
      },
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("blocks distinct tags found on one landing page", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(`
        <a href="https://geni.us/control">Control</a>
        <a href="https://geni.us/variant">Variant</a>
      `),
      "https://geni.us/control": redirectResponse(
        "https://www.amazon.com/dp/ONE?maas=maas_adg_control",
      ),
      "https://geni.us/variant": redirectResponse(
        "https://www.amazon.com/dp/TWO?maas=maas_adg_variant",
      ),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "blocked",
      errorCode: "ambiguous_attribution_tags",
      attributionTag: null,
    });
  });

  it("accepts a direct allowlisted Amazon link with a tag", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(`
        <a href="https://www.amazon.ca/dp/ONE?ref_=ignored&amp;maas=maas_adg_direct">
          Buy
        </a>
      `),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "captured_tag",
      attributionTag: "maas_adg_direct",
      urlGeniusUrl: null,
      finalAllowedUrl: "https://www.amazon.ca/dp/ONE?maas=maas_adg_direct",
    });
  });

  it.each([
    ["named", "&amp;amp;"],
    ["numeric", "&amp;#38;"],
  ])(
    "does not decode a double-encoded %s separator into a maas parameter",
    async (_encoding, separator) => {
      const runtime = createRuntime({
        [LANDING_URL]: htmlResponse(`
          <a href="https://www.amazon.com/dp/ONE?ref_=ignored${separator}maas=maas_adg_false">
            Buy
          </a>
        `),
      });

      await expect(
        resolveIntelligemsLandingPage({
          effectiveUrl: LANDING_URL,
          runtime,
        }),
      ).resolves.toMatchObject({
        captureStatus: "blocked",
        errorCode: "no_attribution_link",
        attributionTag: null,
      });
    },
  );

  it("ignores tag-shaped values outside the exact maas parameter", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(`
        <a href="https://www.amazon.com/dp/ONE?utm_content=maas_adg_false">
          Buy
        </a>
      `),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "blocked",
      errorCode: "no_attribution_link",
      attributionTag: null,
    });
  });

  it("blocks distinct maas tags found on one supported URL", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(`
        <a href="https://www.amazon.com/dp/ONE?maas=maas_adg_one&amp;maas=maas_adg_two">
          Buy
        </a>
      `),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "blocked",
      errorCode: "ambiguous_attribution_tags",
      attributionTag: null,
    });
  });

  it("stores only the validated maas parameter on the final URL", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(`
        <a href="https://www.amazon.com/dp/ONE?maas=maas_adg_valid&amp;utm_content=maas_adg_noise&amp;ref_=secret">
          Buy
        </a>
      `),
    });

    const result = await resolveIntelligemsLandingPage({
      effectiveUrl: LANDING_URL,
      runtime,
    });

    expect(result).toMatchObject({
      captureStatus: "captured_tag",
      attributionTag: "maas_adg_valid",
      finalAllowedUrl: "https://www.amazon.com/dp/ONE?maas=maas_adg_valid",
    });
    expect(JSON.stringify(result)).not.toContain("maas_adg_noise");
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("retains URL Genius provenance when a same-tag direct link appears first", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(`
        <a href="https://www.amazon.com/dp/DIRECT?maas=maas_adg_same">
          Direct
        </a>
        <a href="https://geni.us/variant?utm_source=secret">URL Genius</a>
      `),
      "https://geni.us/variant?utm_source=secret": redirectResponse(
        "https://www.amazon.com/dp/VARIANT?maas=maas_adg_same",
      ),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "captured_tag",
      attributionTag: "maas_adg_same",
      urlGeniusUrl: "https://geni.us/variant",
      finalAllowedUrl: "https://www.amazon.com/dp/DIRECT?maas=maas_adg_same",
    });
  });

  it("blocks an HTML page with no supported Attribution link", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(
        '<a href="https://checkout.beautyco.example/cart">Shopify checkout</a>',
      ),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "blocked",
      errorCode: "no_attribution_link",
    });
  });

  it.each([
    {
      location: "an HTML comment",
      markup:
        '<!-- <a href="https://www.amazon.com/dp/OLD?maas=maas_adg_stale">Old</a> -->',
    },
    {
      location: "script text",
      markup:
        "<script>const stale = '<a href=\"https://www.amazon.com/dp/OLD?maas=maas_adg_stale\">Old</a>';</script>",
    },
    {
      location: "an inert template",
      markup:
        '<template><a href="https://www.amazon.com/dp/OLD?maas=maas_adg_stale">Old</a></template>',
    },
  ])("ignores a supported link inside $location", async ({ markup }) => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse(markup),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "blocked",
      errorCode: "no_attribution_link",
      attributionTag: null,
    });
  });

  it("fails after the configured redirect bound", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse('<a href="https://geni.us/one">Buy</a>'),
      "https://geni.us/one": redirectResponse("https://geni.us/two"),
      "https://geni.us/two": redirectResponse("https://geni.us/three"),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
        maxRedirects: 1,
      }),
    ).resolves.toMatchObject({
      captureStatus: "failed",
      errorCode: "redirect_limit_exceeded",
    });
  });

  it("keeps a landing-page 404 as a member-level failed outcome", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse("Not found", 404),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "failed",
      errorCode: "http_error",
    });
  });

  it("bounds request time", async () => {
    const fetch = vi.fn(
      async (_input: URL, init: RequestInit): Promise<Response> =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"));
          });
        }),
    );
    const runtime: LandingPageResolverRuntime = {
      fetch,
      resolveHost: async () => [PUBLIC_ADDRESS],
    };

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
        requestTimeoutMs: 5,
      }),
    ).resolves.toMatchObject({
      captureStatus: "failed",
      errorCode: "timeout",
    });
  });

  it("bounds hostname resolution by the configured deadline", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn();
      const release = vi.fn();
      const runtime: LandingPageResolverRuntime = {
        fetch,
        resolveHost: async (_hostname, signal) =>
          new Promise<readonly string[]>((_resolve, reject) => {
            signal.addEventListener("abort", () => {
              release();
              reject(new DOMException("aborted", "AbortError"));
            });
          }),
      };

      const resolution = resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
        requestTimeoutMs: 1_000,
        deadlineAtMs: Date.now() + 5,
      });
      await vi.advanceTimersByTimeAsync(5);

      await expect(resolution).resolves.toMatchObject({
        captureStatus: "failed",
        errorCode: "timeout",
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds the landing-page body", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: htmlResponse("x".repeat(64)),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
        maxBodyBytes: 16,
      }),
    ).resolves.toMatchObject({
      captureStatus: "failed",
      errorCode: "body_limit_exceeded",
    });
  });

  it("cancels an oversized response body rejected from content-length", async () => {
    const cancel = vi.fn();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        cancel,
        start() {
          // Intentionally never enqueue or close.
        },
      }),
      {
        headers: {
          "content-type": "text/html",
          "content-length": "64",
        },
      },
    );
    const runtime: LandingPageResolverRuntime = {
      async fetch() {
        return response;
      },
      async resolveHost() {
        return [PUBLIC_ADDRESS];
      },
    };

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
        maxBodyBytes: 16,
      }),
    ).resolves.toMatchObject({
      captureStatus: "failed",
      errorCode: "body_limit_exceeded",
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("bounds a landing page that stalls while streaming its body", async () => {
    const runtime = createRuntime({
      [LANDING_URL]: new Response(
        new ReadableStream<Uint8Array>({
          start() {
            // Intentionally never enqueue or close.
          },
        }),
        { headers: { "content-type": "text/html" } },
      ),
    });

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
        requestTimeoutMs: 5,
      }),
    ).resolves.toMatchObject({
      captureStatus: "failed",
      errorCode: "timeout",
    });
  });

  it("denies private DNS results before making a request", async () => {
    const fetch = vi.fn();
    const runtime: LandingPageResolverRuntime = {
      fetch,
      resolveHost: async () => ["127.0.0.1"],
    };

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: LANDING_URL,
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "blocked",
      errorCode: "private_network_denied",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("pins the transport to the validated public DNS result", async () => {
    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent
      .get(`https://${PUBLIC_ADDRESS}`)
      .intercept({
        path: "/eye-gel-test",
        method: "GET",
        headers: { host: "amazon.beautyco.example" },
      })
      .reply(200, "pinned");
    const dispatcher = createPinnedDispatcher([PUBLIC_ADDRESS], mockAgent);

    try {
      const response = await undiciFetch(LANDING_URL, { dispatcher });

      expect(await response.text()).toBe("pinned");
      mockAgent.assertNoPendingInterceptors();
    } finally {
      await dispatcher.close();
    }
  });

  it("rejects non-HTTPS and non-allowlisted landing hosts", async () => {
    const runtime = createRuntime({});

    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: "http://amazon.beautyco.example/test",
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "blocked",
      errorCode: "invalid_effective_url",
    });
    await expect(
      resolveIntelligemsLandingPage({
        effectiveUrl: "https://example.com/test",
        runtime,
      }),
    ).resolves.toMatchObject({
      captureStatus: "blocked",
      errorCode: "disallowed_host",
    });
  });
});

function createRuntime(
  responses: Readonly<Record<string, Response>>,
): LandingPageResolverRuntime {
  return {
    async fetch(input, init, resolvedAddresses) {
      expect(resolvedAddresses).toEqual([PUBLIC_ADDRESS]);
      expect(init.redirect).toBe("manual");
      expect(init.credentials).toBe("omit");
      expect(init.headers).not.toHaveProperty("cookie");
      const response = responses[input.toString()];
      if (response === undefined) {
        throw new Error(`Unexpected request: ${input.toString()}`);
      }
      return response.clone();
    },
    async resolveHost() {
      return [PUBLIC_ADDRESS];
    },
  };
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function redirectResponse(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { location },
  });
}
