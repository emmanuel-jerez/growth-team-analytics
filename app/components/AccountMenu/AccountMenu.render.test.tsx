// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountMenu } from "./AccountMenu";

const openUserProfileMock = vi.fn();
const signOutMock = vi.fn();

vi.mock("@clerk/react-router", () => ({
  useClerk: () => ({
    openUserProfile: openUserProfileMock,
    signOut: signOutMock,
  }),
  useUser: () => ({
    user: {
      fullName: "Example User",
      imageUrl: "",
      primaryEmailAddress: {
        emailAddress: "example@beautyco.example",
      },
    },
  }),
}));

afterEach(() => {
  cleanup();
  openUserProfileMock.mockClear();
  signOutMock.mockClear();
});

describe("AccountMenu", () => {
  it("opens the Clerk profile modal when manage account is clicked", async () => {
    const user = userEvent.setup();
    renderAccountMenu();

    await user.click(screen.getByRole("button", { name: "Account menu" }));
    const manageAccountItem = screen.getByRole("menuitem", {
      name: "Manage account",
    });

    fireEvent.mouseDown(manageAccountItem);
    expect(openUserProfileMock).not.toHaveBeenCalled();

    await user.click(manageAccountItem);

    expect(openUserProfileMock).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  it("signs out through Clerk when sign out is clicked", async () => {
    const user = userEvent.setup();
    renderAccountMenu();

    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

    expect(signOutMock).toHaveBeenCalledWith({ redirectUrl: "/sign-in" });
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });
});

function renderAccountMenu(): void {
  render(<AccountMenu isVisible={true} />);
}
