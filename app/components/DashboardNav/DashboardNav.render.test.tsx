// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";

import { DashboardNav } from "./DashboardNav";

afterEach(() => cleanup());

describe("DashboardNav", () => {
  it("groups analytics and operations inside one primary navigation landmark", () => {
    const router = createMemoryRouter(
      [{ path: "*", element: <DashboardNav /> }],
      { initialEntries: ["/admin/url-mappings/coverage-review"] },
    );

    render(<RouterProvider router={router} />);

    expect(screen.getAllByRole("navigation", { name: "Primary" })).toHaveLength(
      1,
    );
    const analytics = screen.getByRole("group", { name: "Analytics" });
    const operations = screen.getByRole("group", { name: "Operations" });
    expect(within(analytics).getAllByRole("link")).toHaveLength(3);
    expect(within(operations).getAllByRole("link")).toHaveLength(2);
    expect(
      within(operations)
        .getByRole("link", { name: "URL mappings" })
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  it("visually marks the pending destination link", () => {
    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: <DashboardNav />,
        },
        {
          path: "/attribution",
          loader: () => pendingLoader(),
          element: <DashboardNav />,
        },
      ],
      { initialEntries: ["/"] },
    );

    render(<RouterProvider router={router} />);

    fireEvent.click(screen.getByRole("link", { name: "Attribution" }));

    expect(
      screen.getByRole("link", { name: "Attribution" }).className,
    ).toContain("ring-primary/30");
  });
});

function pendingLoader(): Promise<never> {
  return new Promise(() => undefined);
}
