import { useClerk, useUser } from "@clerk/react-router";
import React from "react";

import type {
  AccountAvatarProps,
  AccountMenuItemsProps,
  AccountMenuProps,
} from "./AccountMenu.types";

export function AccountMenu({ isVisible }: AccountMenuProps) {
  const clerk = useClerk();
  const { user } = useUser();
  const [isOpen, setIsOpen] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const initials = getAccountInitials(
    user?.fullName,
    user?.primaryEmailAddress?.emailAddress,
  );

  React.useEffect(() => {
    if (!isOpen) return;

    function handleDocumentClick(event: globalThis.MouseEvent): void {
      const menu = menuRef.current;
      if (menu === null) return;
      if (event.target instanceof Node && menu.contains(event.target)) return;
      setIsOpen(false);
    }

    function handleKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleDocumentClick);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleDocumentClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  if (!isVisible) return null;

  const handleToggle = (): void => {
    setIsOpen((current) => !current);
  };

  const handleManageAccount = (): void => {
    setIsOpen(false);
    clerk.openUserProfile();
  };

  const handleSignOut = (): void => {
    setIsOpen(false);
    void clerk.signOut({ redirectUrl: "/sign-in" });
  };

  return (
    <div className="relative size-8 shrink-0" ref={menuRef}>
      <button
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label="Account menu"
        className="grid size-8 cursor-pointer place-items-center overflow-hidden rounded-full border border-slate-300 bg-slate-100 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-slate-500 dark:hover:bg-slate-700"
        type="button"
        onMouseDown={handleToggle}
      >
        <AccountAvatar imageUrl={user?.imageUrl} initials={initials} />
      </button>
      <AccountMenuItems
        isVisible={isOpen}
        onManageAccount={handleManageAccount}
        onSignOut={handleSignOut}
      />
    </div>
  );
}

function AccountAvatar({ imageUrl, initials }: AccountAvatarProps) {
  if (imageUrl !== undefined && imageUrl.length > 0) {
    return (
      <img
        alt=""
        className="size-full object-cover"
        height="32"
        src={imageUrl}
        width="32"
      />
    );
  }

  return <span>{initials}</span>;
}

function AccountMenuItems({
  isVisible,
  onManageAccount,
  onSignOut,
}: AccountMenuItemsProps) {
  if (!isVisible) return null;

  return (
    <div
      className="absolute right-0 top-10 z-50 w-44 overflow-hidden rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-900"
      role="menu"
    >
      <button
        className="block w-full cursor-pointer px-3 py-2 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
        role="menuitem"
        type="button"
        onClick={onManageAccount}
      >
        Manage account
      </button>
      <button
        className="block w-full cursor-pointer px-3 py-2 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
        role="menuitem"
        type="button"
        onClick={onSignOut}
      >
        Sign out
      </button>
    </div>
  );
}

function getAccountInitials(
  fullName: string | null | undefined,
  emailAddress: string | null | undefined,
): string {
  const displayName = fullName ?? emailAddress ?? "";
  const initials = displayName
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();

  return initials.length > 0 ? initials : "U";
}
