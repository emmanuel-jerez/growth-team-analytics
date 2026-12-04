import { describe, expect, it } from "vitest";

import {
  privateNoStoreHeaders,
  serverTimingHeaders,
  timeServerStep,
  type ServerTimingEntry,
} from "./server-timing.server";

describe("server timing route helpers", () => {
  it("records timed steps and formats a Server-Timing header", async () => {
    const timings: ServerTimingEntry[] = [];

    await expect(
      timeServerStep(
        timings,
        "route-db",
        'Route "database" read',
        Promise.resolve("ok"),
      ),
    ).resolves.toBe("ok");

    const headers = serverTimingHeaders(timings);

    expect(headers["Server-Timing"]).toContain("route-db;dur=");
    expect(headers["Server-Timing"]).toContain('desc="Route database read"');
  });

  it("keeps protected routes private while forwarding Server-Timing", () => {
    const loaderHeaders = new Headers({
      "Server-Timing": 'route-db;dur=12.30;desc="Route database read"',
    });

    expect(privateNoStoreHeaders(loaderHeaders)).toEqual({
      "Cache-Control": "private, no-store",
      "Server-Timing": 'route-db;dur=12.30;desc="Route database read"',
    });
  });
});
