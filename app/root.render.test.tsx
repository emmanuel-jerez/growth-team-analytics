// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Route } from "./+types/root";
import App from "./root";

interface ClerkProviderCall {
  loaderData: unknown;
  prefetchUI: boolean | undefined;
}

const clerkProviderCalls = vi.hoisted<ClerkProviderCall[]>(() => []);
const clerkAuthState = vi.hoisted(() => ({ isSignedIn: false }));
const originalLocalStorageDescriptor: PropertyDescriptor | undefined =
  Object.getOwnPropertyDescriptor(window, "localStorage");

vi.mock("@clerk/react-router", () => ({
  ClerkProvider: ({
    children,
    loaderData,
    prefetchUI,
  }: {
    children: React.ReactNode;
    loaderData?: unknown;
    prefetchUI?: boolean;
  }) => {
    clerkProviderCalls.push({ loaderData, prefetchUI });
    return children;
  },
  useAuth: () => clerkAuthState,
  useClerk: () => ({
    openUserProfile: vi.fn(),
    signOut: vi.fn(),
  }),
  useUser: () => ({ user: null }),
}));

vi.mock("@clerk/react-router/server", () => ({
  clerkMiddleware: () => vi.fn(),
  rootAuthLoader: vi.fn(),
}));

beforeEach(() => {
  clerkProviderCalls.splice(0, clerkProviderCalls.length);
  clerkAuthState.isSignedIn = false;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
  if (originalLocalStorageDescriptor === undefined) {
    Reflect.deleteProperty(window, "localStorage");
  } else {
    Object.defineProperty(
      window,
      "localStorage",
      originalLocalStorageDescriptor,
    );
  }
});

describe("root navigation progress", () => {
  it("falls back to the system theme when local storage is unavailable", () => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: undefined,
    });
    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: (
            <App
              loaderData={undefined}
              params={{}}
              matches={[rootRouteMatch()]}
            />
          ),
          children: [{ index: true, element: <h1>Home</h1> }],
        },
      ],
      { initialEntries: ["/"] },
    );

    render(<RouterProvider router={router} />);

    expect(screen.getByRole("heading", { name: "Home" })).not.toBeNull();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("applies a selected theme for the page when persistence is denied", () => {
    clerkAuthState.isSignedIn = true;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: () => null,
        setItem: () => {
          throw new Error("storage denied");
        },
      },
    });
    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: (
            <App
              loaderData={undefined}
              params={{}}
              matches={[rootRouteMatch()]}
            />
          ),
          children: [{ index: true, element: <h1>Home</h1> }],
        },
      ],
      { initialEntries: ["/"] },
    );

    render(<RouterProvider router={router} />);
    fireEvent.pointerDown(screen.getByRole("radio", { name: "Dark theme" }));

    expect(
      screen
        .getByRole("radio", { name: "Dark theme" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("updates the selected theme when another tab changes storage", () => {
    clerkAuthState.isSignedIn = true;
    let storedTheme = "system";
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: () => storedTheme,
        setItem: (_key: string, value: string) => {
          storedTheme = value;
        },
      },
    });
    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: (
            <App
              loaderData={undefined}
              params={{}}
              matches={[rootRouteMatch()]}
            />
          ),
          children: [{ index: true, element: <h1>Home</h1> }],
        },
      ],
      { initialEntries: ["/"] },
    );

    render(<RouterProvider router={router} />);
    fireEvent.pointerDown(screen.getByRole("radio", { name: "Dark theme" }));
    expect(storedTheme).toBe("dark");

    storedTheme = "light";
    fireEvent(window, new StorageEvent("storage", { key: "theme-preference" }));

    expect(
      screen
        .getByRole("radio", { name: "Light theme" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("prefetches Clerk UI components for modal account actions", () => {
    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: (
            <App
              loaderData={undefined}
              params={{}}
              matches={[rootRouteMatch()]}
            />
          ),
          children: [{ index: true, element: <h1>Home</h1> }],
        },
      ],
      { initialEntries: ["/"] },
    );

    render(<RouterProvider router={router} />);

    expect(clerkProviderCalls).toContainEqual({
      loaderData: undefined,
      prefetchUI: true,
    });
  });

  it("shows a loading status during route navigation", async () => {
    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: (
            <App
              loaderData={undefined}
              params={{}}
              matches={[rootRouteMatch()]}
            />
          ),
          children: [
            {
              index: true,
              element: <NavigateButton />,
            },
            {
              path: "slow",
              loader: () => pendingLoader(),
              element: <h1>Slow route</h1>,
            },
          ],
        },
      ],
      { initialEntries: ["/"] },
    );

    render(<RouterProvider router={router} />);

    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: "Open slow route" }));

    expect(screen.getByRole("status", { name: "Loading" })).not.toBeNull();
  });
});

function NavigateButton() {
  return <Link to="/slow">Open slow route</Link>;
}

function rootRouteMatch(): Route.ComponentProps["matches"][0] {
  return {
    id: "root",
    params: {},
    pathname: "/",
    data: undefined,
    loaderData: undefined,
    handle: undefined,
  };
}

function pendingLoader(): Promise<never> {
  return new Promise(() => undefined);
}
