import clsx from "clsx";

import { AutoDismissNotice } from "~/components/AutoDismissNotice/AutoDismissNotice";
import { Badge } from "~/components/ui/badge";

import type {
  AdminActionBannerProps,
  AdminFormErrorsProps,
  AdminLookupOption,
  AdminOptionSelectProps,
  AdminPageHeaderProps,
  AdminSchemaWarningProps,
  AdminSelectProps,
  AdminStatusBadgeProps,
  AdminTextAreaProps,
  AdminTextFieldProps,
} from "./AdminRouteHelpers.types";

export function AdminPageHeader({ title, canMutate }: AdminPageHeaderProps) {
  return (
    <div className="flex flex-col gap-3 border-b pb-5 md:flex-row md:items-end md:justify-between">
      <div>
        <p className="text-sm font-medium text-muted-foreground">Admin</p>
        <h1 className="text-3xl font-semibold tracking-normal">{title}</h1>
      </div>
      <Badge variant={canMutate ? "default" : "outline"}>
        {canMutate ? "Operations write access" : "Read only"}
      </Badge>
    </div>
  );
}

export function AdminSchemaWarning({ warning }: AdminSchemaWarningProps) {
  if (warning === null) return null;
  return (
    <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      {warning}
    </div>
  );
}

export function AdminActionBanner({
  isProblem,
  resetKey,
  children,
}: AdminActionBannerProps) {
  const className = clsx("mt-4 rounded-md border px-4 py-3 text-sm", {
    "border-destructive/30 bg-destructive/10 text-destructive": isProblem,
    "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200":
      !isProblem,
  });

  // A problem names something the operator still has to act on, so it stays
  // until the next action replaces it. Only confirmations self-dismiss.
  if (isProblem) return <div className={className}>{children}</div>;

  return (
    <AutoDismissNotice className={className} resetKey={resetKey}>
      {children}
    </AutoDismissNotice>
  );
}

export function AdminStatusBadge({ label, isActive }: AdminStatusBadgeProps) {
  return <Badge variant={isActive ? "default" : "outline"}>{label}</Badge>;
}

export function AdminFormErrors({ errors }: AdminFormErrorsProps) {
  if (errors.length === 0) return null;

  return (
    <div
      role="alert"
      className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {errors.length === 1 ? (
        <p>{errors[0]}</p>
      ) : (
        <ul className="list-disc space-y-1 pl-5">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AdminTextField({
  name,
  label,
  defaultValue = "",
  required = false,
  type,
  value,
  readOnly = false,
  disabled = false,
  onChange,
}: AdminTextFieldProps) {
  const defaultValueProp = value === undefined ? defaultValue : undefined;

  return (
    <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <input
        name={name}
        type={type}
        defaultValue={defaultValueProp}
        required={required}
        value={value}
        readOnly={readOnly}
        disabled={disabled}
        onChange={onChange}
        className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm text-foreground disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground read-only:bg-muted read-only:text-muted-foreground"
      />
    </label>
  );
}

export function AdminTextArea({
  name,
  label,
  defaultValue = "",
  rows = 3,
  value,
  onChange,
}: AdminTextAreaProps) {
  const defaultValueProp = value === undefined ? defaultValue : undefined;

  return (
    <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <textarea
        name={name}
        defaultValue={defaultValueProp}
        value={value}
        onChange={onChange}
        rows={rows}
        className="w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm text-foreground"
      />
    </label>
  );
}

export function AdminSelect({
  name,
  defaultValue = "",
  label,
  children,
  value,
  onChange,
  required = false,
}: AdminSelectProps) {
  const defaultValueProp = value === undefined ? defaultValue : undefined;

  return (
    <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <select
        name={name}
        defaultValue={defaultValueProp}
        value={value}
        onChange={onChange}
        required={required}
        className="h-10 w-full min-w-0 cursor-pointer rounded-md border bg-background px-3 text-sm text-foreground"
      >
        {children}
      </select>
    </label>
  );
}

export function AdminOptionSelect<Option extends AdminLookupOption>({
  name,
  defaultValue = "",
  label,
  options,
  emptyLabel = "All",
  value,
  onChange,
}: AdminOptionSelectProps<Option>) {
  const defaultValueProp = value === undefined ? defaultValue : undefined;

  return (
    <AdminSelect
      name={name}
      defaultValue={defaultValueProp}
      value={value}
      onChange={
        onChange === undefined
          ? undefined
          : (event) => onChange(event.currentTarget.value)
      }
      label={label}
    >
      <option value="">{emptyLabel}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </AdminSelect>
  );
}
