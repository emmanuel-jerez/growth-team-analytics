import { describe, expect, it } from "vitest";

import {
  errorCode,
  errorMessage,
  isTrustedAdminMutationOrigin,
  readFormInteger,
  readFormString,
  readOptionalFormString,
} from "./route-actions";

describe("isTrustedAdminMutationOrigin", () => {
  it("accepts safe methods without origin headers", () => {
    const request = new Request("https://analytics.example.com/admin", {
      method: "GET",
    });

    expect(isTrustedAdminMutationOrigin(request)).toBe(true);
  });

  it("accepts unsafe requests with a same-origin Origin header", () => {
    const request = new Request("https://analytics.example.com/admin", {
      method: "POST",
      headers: { Origin: "https://analytics.example.com" },
    });

    expect(isTrustedAdminMutationOrigin(request)).toBe(true);
  });

  it("falls back to same-origin Referer when Origin is omitted", () => {
    const request = new Request("https://analytics.example.com/admin", {
      method: "POST",
      headers: {
        Referer: "https://analytics.example.com/protected/url-mappings",
      },
    });

    expect(isTrustedAdminMutationOrigin(request)).toBe(true);
  });

  it("rejects unsafe requests from cross-origin pages", () => {
    const request = new Request("https://analytics.example.com/admin", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });

    expect(isTrustedAdminMutationOrigin(request)).toBe(false);
  });

  it("rejects unsafe requests with malformed Referer headers", () => {
    const request = new Request("https://analytics.example.com/admin", {
      method: "POST",
      headers: { Referer: "not a url" },
    });

    expect(isTrustedAdminMutationOrigin(request)).toBe(false);
  });
});

describe("FormData readers", () => {
  it("reads only string values", () => {
    const formData = new FormData();
    formData.set("name", "Test");
    formData.set("file", new File(["content"], "test.txt"));

    expect(readFormString(formData, "name")).toBe("Test");
    expect(readFormString(formData, "file")).toBeNull();
    expect(readFormString(formData, "missing")).toBeNull();
  });

  it("returns null for blank optional strings", () => {
    const formData = new FormData();
    formData.set("blank", "   ");
    formData.set("value", "  keep whitespace  ");

    expect(readOptionalFormString(formData, "blank")).toBeNull();
    expect(readOptionalFormString(formData, "value")).toBe("keep whitespace");
  });

  it("reads integer form fields", () => {
    const formData = new FormData();
    formData.set("version", "12");
    formData.set("invalid", "x12");

    expect(readFormInteger(formData, "version")).toBe(12);
    expect(readFormInteger(formData, "invalid")).toBeNull();
    expect(readFormInteger(formData, "missing")).toBeNull();
  });
});

describe("error metadata readers", () => {
  it("reads messages from Error and object-like values", () => {
    expect(errorMessage(new Error("Failed"))).toBe("Failed");
    expect(errorMessage({ message: "Object failed" })).toBe("Object failed");
    expect(errorMessage({ message: 123 })).toBe("");
  });

  it("walks nested causes to find error codes", () => {
    expect(errorCode({ cause: { code: "42P01" } })).toBe("42P01");
  });

  it("stops on self-referential causes", () => {
    const error: { cause?: unknown } = {};
    error.cause = error;

    expect(errorCode(error)).toBeNull();
  });
});
