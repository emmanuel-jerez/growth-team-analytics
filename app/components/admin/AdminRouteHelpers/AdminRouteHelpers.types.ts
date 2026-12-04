import type React from "react";

export interface AdminLookupOption {
  value: string;
  label: string;
}

export interface AdminPageHeaderProps {
  title: string;
  canMutate: boolean;
}

export interface AdminSchemaWarningProps {
  warning: string | null;
}

export interface AdminActionBannerProps {
  isProblem: boolean;
  /**
   * Action-result identity; a new reference restarts the confirmation
   * countdown. Pass `useActionData()` directly — an inline literal would give
   * a new identity every render and the confirmation would never dismiss. See
   * `AutoDismissNoticeProps.resetKey`.
   */
  resetKey: unknown;
  children: React.ReactNode;
}

export interface AdminStatusBadgeProps {
  label: string;
  isActive: boolean;
}

export interface AdminFormErrorsProps {
  errors: readonly string[];
}

export interface AdminTextFieldProps {
  name: string;
  label: string;
  defaultValue?: string;
  required?: boolean;
  type?: string;
  value?: string;
  readOnly?: boolean;
  disabled?: boolean;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
}

export interface AdminTextAreaProps {
  name: string;
  label: string;
  defaultValue?: string;
  rows?: number;
  value?: string;
  onChange?: React.ChangeEventHandler<HTMLTextAreaElement>;
}

export interface AdminSelectProps {
  name: string;
  defaultValue?: string | undefined;
  label: string;
  children: React.ReactNode;
  value?: string | undefined;
  onChange?: React.ChangeEventHandler<HTMLSelectElement> | undefined;
  required?: boolean | undefined;
}

export interface AdminOptionSelectProps<Option extends AdminLookupOption> {
  name: string;
  defaultValue?: string;
  label: string;
  options: readonly Option[];
  emptyLabel?: string;
  value?: string;
  onChange?: (value: string) => void;
}
