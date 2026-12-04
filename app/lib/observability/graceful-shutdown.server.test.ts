import { describe, expect, it, vi } from "vitest";

import { createSigtermHandler } from "./graceful-shutdown.server";

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("createSigtermHandler", () => {
  it("flushes Sentry with a bounded timeout, then exits 0", async () => {
    const exit = vi.fn();
    const flush = vi.fn().mockResolvedValue(true);
    const log = vi.fn();

    createSigtermHandler({ exit, flush, log })();
    await flushMicrotasks();

    expect(log).toHaveBeenCalledWith(
      "[server] SIGTERM received; flushing Sentry and exiting cleanly",
    );
    expect(flush).toHaveBeenCalledWith(2_000);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("still exits 0 when the Sentry flush rejects", async () => {
    const exit = vi.fn();
    const flush = vi.fn().mockRejectedValue(new Error("flush failed"));

    createSigtermHandler({ exit, flush, log: vi.fn() })();
    await flushMicrotasks();

    expect(exit).toHaveBeenCalledWith(0);
  });

  it("does not exit before the flush settles", () => {
    const exit = vi.fn();
    const flush = vi.fn().mockReturnValue(new Promise<boolean>(() => {}));

    createSigtermHandler({ exit, flush, log: vi.fn() })();

    expect(flush).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
  });
});
