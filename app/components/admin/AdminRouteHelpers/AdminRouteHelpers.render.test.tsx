// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  NOTICE_FADE_DURATION_MS,
  NOTICE_VISIBLE_DURATION_MS,
} from "~/components/AutoDismissNotice/hooks/useAutoDismiss";

import { AdminActionBanner } from "./AdminRouteHelpers";

const PAST_THE_WINDOW_MS = NOTICE_VISIBLE_DURATION_MS + NOTICE_FADE_DURATION_MS;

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

describe("AdminActionBanner", () => {
  it("dismisses a confirmation once the hold window elapses", () => {
    render(
      <AdminActionBanner isProblem={false} resetKey={{ id: 1 }}>
        Mapping created.
      </AdminActionBanner>,
    );

    expect(screen.getByText("Mapping created.")).not.toBeNull();

    advance(PAST_THE_WINDOW_MS);
    expect(screen.queryByText("Mapping created.")).toBeNull();
  });

  it("keeps a problem banner on screen indefinitely", () => {
    render(
      <AdminActionBanner isProblem resetKey={{ id: 1 }}>
        Another mapping already uses that normalized URL.
      </AdminActionBanner>,
    );

    // The whole point of the success/problem split: an operator who looks away
    // must not lose the message telling them the write did not land.
    advance(PAST_THE_WINDOW_MS * 4);
    expect(
      screen.getByText("Another mapping already uses that normalized URL."),
    ).not.toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
