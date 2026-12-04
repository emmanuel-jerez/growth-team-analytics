import { describe, expect, it } from "vitest";
import {
  extractMetaCreativeDestinationUrls,
  normalizeDestinationUrl,
} from "./meta-creative-url.server";
import type { MetaCreativeUrlCandidate } from "./meta-creative-url.types";

describe("normalizeDestinationUrl", () => {
  it("ignores query strings and hashes", () => {
    expect(
      normalizeDestinationUrl(
        "https://amazon.beautyco.example/nc10?utm_source=meta#details",
      ),
    ).toBe("https://amazon.beautyco.example/nc10");
  });

  it("normalizes trailing slashes without changing path identity", () => {
    expect(normalizeDestinationUrl("https://amazon.beautyco.example/nc10/")).toBe(
      "https://amazon.beautyco.example/nc10",
    );
    expect(normalizeDestinationUrl("https://amazon.beautyco.example/nc100/")).toBe(
      "https://amazon.beautyco.example/nc100",
    );
  });

  it("normalizes protocol and harmless casing without merging distinct paths", () => {
    expect(
      normalizeDestinationUrl("HTTP://Amazon.beautyco.example/NC10?utm_source=meta"),
    ).toBe("https://amazon.beautyco.example/nc10");
    expect(normalizeDestinationUrl("https://amazon.beautyco.example/nc10")).not.toBe(
      normalizeDestinationUrl("https://amazon.beautyco.example/nc100"),
    );
  });

  it("drops unsupported or malformed URLs", () => {
    expect(normalizeDestinationUrl("")).toBeNull();
    expect(normalizeDestinationUrl("not a url")).toBeNull();
    expect(normalizeDestinationUrl("mailto:hello@example.com")).toBeNull();
  });
});

describe("extractMetaCreativeDestinationUrls", () => {
  it("extracts nested destination URLs from Meta creative payloads", () => {
    const payload: unknown = {
      object_story_spec: {
        link_data: {
          link: "https://amazon.beautyco.example/nc10?utm_campaign=nc10",
          picture: "https://cdn.example.com/image.jpg",
          call_to_action: {
            value: {
              link: "https://amazon.beautyco.example/nc10/#buy",
            },
          },
        },
      },
      asset_feed_spec: {
        link_urls: [
          {
            website_url: "https://amazon.beautyco.example/nc100?utm_source=meta",
          },
        ],
      },
    };

    const result: MetaCreativeUrlCandidate[] =
      extractMetaCreativeDestinationUrls(payload);

    expect(result).toEqual([
      {
        rawUrl: "https://amazon.beautyco.example/nc10?utm_campaign=nc10",
        normalizedUrl: "https://amazon.beautyco.example/nc10",
      },
      {
        rawUrl: "https://amazon.beautyco.example/nc100?utm_source=meta",
        normalizedUrl: "https://amazon.beautyco.example/nc100",
      },
    ]);
  });

  it("extracts object and template URL variants", () => {
    const payload: unknown = {
      object_url: "https://amazon.beautyco.example/nc10/",
      template_url: "https://amazon.beautyco.example/nc100?x=1",
    };

    expect(extractMetaCreativeDestinationUrls(payload)).toEqual([
      {
        rawUrl: "https://amazon.beautyco.example/nc10/",
        normalizedUrl: "https://amazon.beautyco.example/nc10",
      },
      {
        rawUrl: "https://amazon.beautyco.example/nc100?x=1",
        normalizedUrl: "https://amazon.beautyco.example/nc100",
      },
    ]);
  });

  it("returns an empty list for missing or non-url fields", () => {
    expect(extractMetaCreativeDestinationUrls(null)).toEqual([]);
    expect(
      extractMetaCreativeDestinationUrls({
        name: "NC-10 creative",
        image_url: "https://cdn.example.com/image.jpg",
        url_tags: "utm_source=meta",
      }),
    ).toEqual([]);
  });
});
