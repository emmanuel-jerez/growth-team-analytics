export interface AccountMenuProps {
  isVisible: boolean;
}

export interface AccountAvatarProps {
  imageUrl: string | undefined;
  initials: string;
}

export interface AccountMenuItemsProps {
  isVisible: boolean;
  onManageAccount: () => void;
  onSignOut: () => void;
}
