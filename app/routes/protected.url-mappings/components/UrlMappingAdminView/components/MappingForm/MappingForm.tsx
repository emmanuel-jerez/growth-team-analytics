import { CheckCircle2, Pencil, Plus } from "lucide-react";
import React from "react";
import { Form } from "react-router";

import {
  AdminOptionSelect,
  AdminTextArea,
  AdminTextField,
} from "~/components/admin/AdminRouteHelpers/AdminRouteHelpers";
import { Button } from "~/components/ui/button";

import { ConflictPanel } from "../ConflictPanel/ConflictPanel";
import { StatusForms } from "../StatusForms/StatusForms";
import {
  mappingFormReadiness,
  mappingFormValuesFromForm,
  mappingFormValuesFromSource,
  mappingSubmitLabel,
  readyButtonStyle,
} from "./MappingForm.helpers";
import type {
  MappingFormProps,
  MappingFormReadiness,
} from "./MappingForm.types";

export function MappingForm({
  title,
  mode,
  mapping,
  data,
  actionData,
  isSubmitting,
}: MappingFormProps) {
  const draft = actionData?.status === "invalid" ? actionData.draft : null;
  const source = draft ?? mapping;
  const didSaveMapping =
    actionData?.status === "success" && actionData.kind === "mapping";
  const draftDestinationUrl =
    mode === "create" && !didSaveMapping ? data.filters.draftUrl : "";
  const initialValues = React.useMemo(
    () => mappingFormValuesFromSource(source, draftDestinationUrl),
    [draftDestinationUrl, source],
  );
  const formRef = React.useRef<HTMLFormElement>(null);
  const [readiness, setReadiness] = React.useState<MappingFormReadiness>(() =>
    mappingFormReadiness(initialValues, initialValues, mode),
  );
  const refreshReadiness = React.useCallback(() => {
    setReadiness(
      mappingFormReadiness(
        mappingFormValuesFromForm(formRef.current, initialValues),
        initialValues,
        mode,
      ),
    );
  }, [initialValues, mode]);

  React.useEffect(() => {
    refreshReadiness();
  }, [refreshReadiness]);

  return (
    <section className="rounded-md border p-4">
      <div className="mb-4 flex items-center gap-2">
        {mode === "create" ? (
          <Plus className="size-4" />
        ) : (
          <Pencil className="size-4" />
        )}
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <Form
        ref={formRef}
        method="post"
        className="grid gap-3"
        onInput={refreshReadiness}
        onChange={refreshReadiness}
      >
        <input type="hidden" name="intent" value={mode} />
        {mapping === null ? null : (
          <>
            <input type="hidden" name="id" value={mapping.id} />
            <input type="hidden" name="version" value={mapping.version} />
          </>
        )}
        <AdminTextField
          name="destinationUrl"
          label="Destination URL"
          defaultValue={initialValues.destinationUrl}
          required
        />
        <div className="grid gap-2 sm:grid-cols-3">
          <AdminOptionSelect
            name="channelSlug"
            defaultValue={initialValues.channelSlug}
            label="Channel"
            options={data.channels}
            emptyLabel="Select"
          />
          <AdminOptionSelect
            name="countryCode"
            defaultValue={initialValues.countryCode}
            label="Country"
            options={data.countries}
            emptyLabel="Select"
          />
          <AdminOptionSelect
            name="productSlug"
            defaultValue={initialValues.productSlug}
            label="Product"
            options={data.products}
            emptyLabel="Select"
          />
        </div>
        <AdminTextField
          name="label"
          label="Label"
          defaultValue={initialValues.label}
          required
        />
        <AdminTextArea
          name="notes"
          label="Notes"
          defaultValue={initialValues.notes}
        />
        <AdminTextField name="reason" label="Change reason" defaultValue="" />
        <Button
          type="submit"
          disabled={!data.canMutate || isSubmitting || !readiness.canSubmit}
          className="cursor-pointer"
          style={readyButtonStyle(
            data.canMutate && !isSubmitting && readiness.canSubmit,
            "positive",
          )}
        >
          <CheckCircle2 />
          {mappingSubmitLabel(mode, readiness, isSubmitting)}
        </Button>
      </Form>
      <StatusForms
        mapping={mapping}
        canMutate={data.canMutate}
        isSubmitting={isSubmitting}
      />
      <ConflictPanel actionData={actionData} />
    </section>
  );
}
