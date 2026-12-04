import { AdminActionBanner } from "~/components/admin/AdminRouteHelpers/AdminRouteHelpers";

import type { ActionBannerProps } from "./ActionBanner.types";

export function ActionBanner({ actionData }: ActionBannerProps) {
  if (actionData === undefined) return null;
  const isProblem =
    actionData.status === "invalid" ||
    actionData.status === "conflict" ||
    actionData.status === "duplicate" ||
    actionData.status === "unauthorized" ||
    actionData.status === "not_found";
  const message =
    actionData.status === "success"
      ? actionData.message
      : actionData.status === "invalid"
        ? actionData.errors.join(" ")
        : actionData.message;

  return (
    <AdminActionBanner isProblem={isProblem} resetKey={actionData}>
      {message}
    </AdminActionBanner>
  );
}
