import { describe, expect, it } from "vitest";
import { parseServerEnv, serverEnvSchema } from "./env.server";

/**
 * Unit tests for the server env parser. These cover the public failure
 * contract that downstream consumers (drizzle-kit, the Drizzle client,
 * the seed script, future tooling) rely on. Keep these in sync if the
 * schema or error message changes.
 */
describe("serverEnvSchema", () => {
  it("accepts a valid DATABASE_URL", () => {
    const result = serverEnvSchema.safeParse({
      DATABASE_URL: "postgres://user:pass@host/db",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.DATABASE_URL).toBe("postgres://user:pass@host/db");
    }
  });

  it("rejects when DATABASE_URL is missing", () => {
    const result = serverEnvSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("rejects an empty DATABASE_URL", () => {
    const result = serverEnvSchema.safeParse({ DATABASE_URL: "" });
    expect(result.success).toBe(false);
  });

  it("ignores unrelated env vars", () => {
    const result = serverEnvSchema.safeParse({
      DATABASE_URL: "postgres://x",
      UNRELATED: "ignored",
      NODE_ENV: "test",
    });
    expect(result.success).toBe(true);
  });

  it("accepts optional Intelligems configuration", () => {
    const result = serverEnvSchema.safeParse({
      DATABASE_URL: "postgres://x",
      INTELLIGEMS_ACCESS_TOKEN: "token",
      INTELLIGEMS_API_BASE_URL: "https://api.intelligems.io",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.INTELLIGEMS_ACCESS_TOKEN).toBe("token");
      expect(result.data.INTELLIGEMS_API_BASE_URL).toBe(
        "https://api.intelligems.io",
      );
    }
  });
});

describe("parseServerEnv", () => {
  it("returns the parsed env on success", () => {
    const env = parseServerEnv({ DATABASE_URL: "postgres://x" });
    expect(env).toEqual({ DATABASE_URL: "postgres://x" });
  });

  it("throws a formatted error listing missing variables", () => {
    expect(() => parseServerEnv({})).toThrowError(
      /Invalid server environment — DATABASE_URL: .+/,
    );
  });

  it("includes the .env.local hint so devs know how to fix it", () => {
    expect(() => parseServerEnv({})).toThrowError(/\.env\.local/);
  });

  it("treats an empty string as missing", () => {
    expect(() => parseServerEnv({ DATABASE_URL: "" })).toThrowError(
      /DATABASE_URL: .+required/,
    );
  });
});
