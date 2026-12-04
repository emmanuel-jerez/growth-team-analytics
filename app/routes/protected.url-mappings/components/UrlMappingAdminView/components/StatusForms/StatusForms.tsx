import { RotateCcw, XCircle } from "lucide-react";
import React from "react";
import { Form } from "react-router";

import { AdminTextField } from "~/components/admin/AdminRouteHelpers/AdminRouteHelpers";
import { Button } from "~/components/ui/button";

import {
  readyButtonStyle,
  statusSubmitLabel,
} from "../MappingForm/MappingForm.helpers";
import type { StatusFormsProps } from "./StatusForms.types";

export function StatusForms({
  mapping,
  canMutate,
  isSubmitting,
}: StatusFormsProps) {
  const [reason, setReason] = React.useState("");
  if (mapping === null) return null;
  const intent = mapping.status === "active" ? "disable" : "restore-status";
  const canSubmit = canMutate && !isSubmitting && reason.trim().length > 0;
  const actionLabel =
    mapping.status === "active" ? "Disable mapping" : "Restore active";

  return (
    <Form method="post" className="mt-4 grid gap-2 border-t pt-4">
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="id" value={mapping.id} />
      <input type="hidden" name="version" value={mapping.version} />
      <AdminTextField
        name="reason"
        label={
          mapping.status === "active" ? "Disable reason" : "Restore reason"
        }
        value={reason}
        onChange={(event) => setReason(event.currentTarget.value)}
        required
      />
      <Button
        type="submit"
        variant={mapping.status === "active" ? "destructive" : "secondary"}
        disabled={!canSubmit}
        className="cursor-pointer"
        style={readyButtonStyle(
          canSubmit,
          mapping.status === "active" ? "danger" : "positive",
        )}
      >
        {mapping.status === "active" ? <XCircle /> : <RotateCcw />}
        {statusSubmitLabel(actionLabel, reason, isSubmitting)}
      </Button>
    </Form>
  );
}
