// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AutoDismissNotice } from "./AutoDismissNotice";
import {
  NOTICE_FADE_DURATION_MS,
  NOTICE_VISIBLE_DURATION_MS,
} from "./hooks/useAutoDismiss";

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("AutoDismissNotice", () => {
  it("stays fully visible for the whole hold window, then fades and unmounts", () => {
    render(
      <AutoDismissNotice className="banner" resetKey="first">
        Mapping created.
      </AutoDismissNotice>,
    );

    const notice = screen.getByRole("status");
    expect(notice.className).not.toContain("opacity-0");
    // The transition duration is what makes the unmount land on the end of the
    // fade, so drift between the two would leave the box popping out.
    expect(notice.style.transitionDuration).toBe(
      `${NOTICE_FADE_DURATION_MS}ms`,
    );

    advance(NOTICE_VISIBLE_DURATION_MS - 1);
    expect(screen.getByRole("status").className).not.toContain("opacity-0");

    advance(1);
    expect(screen.getByRole("status").className).toContain("opacity-0");

    advance(NOTICE_FADE_DURATION_MS);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("re-shows a dismissed notice when a repeated action yields a new result", () => {
    const { rerender } = render(
      <AutoDismissNotice className="banner" resetKey={{ message: "Saved." }}>
        Saved.
      </AutoDismissNotice>,
    );

    advance(NOTICE_VISIBLE_DURATION_MS + NOTICE_FADE_DURATION_MS);
    expect(screen.queryByRole("status")).toBeNull();

    // Submitting the same form again produces an identical message behind a
    // fresh action-data object; the notice has to come back for it.
    rerender(
      <AutoDismissNotice className="banner" resetKey={{ message: "Saved." }}>
        Saved.
      </AutoDismissNotice>,
    );

    const notice = screen.getByRole("status");
    expect(notice.textContent).toBe("Saved.");
    expect(notice.className).not.toContain("opacity-0");
  });

  it("shows a replacement that arrives mid-fade at full opacity", () => {
    const { rerender } = render(
      <AutoDismissNotice className="banner" resetKey={{ message: "First." }}>
        First.
      </AutoDismissNotice>,
    );

    advance(NOTICE_VISIBLE_DURATION_MS + NOTICE_FADE_DURATION_MS / 2);
    const fading = screen.getByRole("status");
    expect(fading.className).toContain("opacity-0");

    rerender(
      <AutoDismissNotice className="banner" resetKey={{ message: "Second." }}>
        Second.
      </AutoDismissNotice>,
    );

    // Reusing the fading node would animate the replacement up from whatever
    // opacity it had reached; a fresh node starts opaque.
    const replacement = screen.getByRole("status");
    expect(replacement.className).not.toContain("opacity-0");
    expect(replacement).not.toBe(fading);
    expect(replacement.textContent).toBe("Second.");

    advance(NOTICE_VISIBLE_DURATION_MS - 1);
    expect(screen.getByRole("status").className).not.toContain("opacity-0");
  });

  it("keeps the notice mounted while the reset key is unchanged", () => {
    const resetKey = { message: "Saved." };
    const { rerender } = render(
      <AutoDismissNotice className="banner" resetKey={resetKey}>
        Saved.
      </AutoDismissNotice>,
    );

    advance(NOTICE_VISIBLE_DURATION_MS - 100);
    rerender(
      <AutoDismissNotice className="banner" resetKey={resetKey}>
        Saved.
      </AutoDismissNotice>,
    );

    // An unrelated re-render must not restart the countdown.
    advance(100);
    expect(screen.getByRole("status").className).toContain("opacity-0");
  });
});
