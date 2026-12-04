// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SignInPage from "./sign-in";

vi.mock("@clerk/react-router", () => ({
  SignIn: ({
    path,
    routing,
  }: {
    path: string;
    routing: "path" | "hash" | "virtual";
  }) => (
    <div data-path={path} data-routing={routing}>
      Clerk sign in
    </div>
  ),
}));

afterEach(() => cleanup());

describe("sign-in route", () => {
  it("mounts Clerk sign-in with explicit path routing", () => {
    render(<SignInPage />);

    const signIn = screen.getByText("Clerk sign in");
    expect(signIn.getAttribute("data-path")).toBe("/sign-in");
    expect(signIn.getAttribute("data-routing")).toBe("path");
  });
});
