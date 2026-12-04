import type { DestinationUrlMapping } from "~/lib/db/db.types";
import type { DestinationUrlMappingDraft } from "~/lib/url-mappings/admin.types";

import type {
  MappingFormReadiness,
  MappingFormValues,
} from "./MappingForm.types";

export function mappingFormValuesFromSource(
  source: DestinationUrlMappingDraft | DestinationUrlMapping | null,
  draftDestinationUrl = "",
): MappingFormValues {
  return {
    destinationUrl: source?.destinationUrl ?? draftDestinationUrl,
    channelSlug: source?.channelSlug ?? "",
    countryCode: source?.countryCode ?? "",
    productSlug: source?.productSlug ?? "",
    label: source?.label ?? "",
    notes: source?.notes ?? "",
  };
}

export function mappingFormValuesFromForm(
  form: HTMLFormElement | null,
  fallback: MappingFormValues,
): MappingFormValues {
  if (form === null) return fallback;
  return {
    destinationUrl: formControlValue(form, "destinationUrl"),
    channelSlug: formControlValue(form, "channelSlug"),
    countryCode: formControlValue(form, "countryCode"),
    productSlug: formControlValue(form, "productSlug"),
    label: formControlValue(form, "label"),
    notes: formControlValue(form, "notes"),
  };
}

export function mappingFormReadiness(
  current: MappingFormValues,
  initial: MappingFormValues,
  mode: "create" | "update",
): MappingFormReadiness {
  const isComplete =
    current.destinationUrl.trim().length > 0 &&
    current.channelSlug.trim().length > 0 &&
    current.countryCode.trim().length > 0 &&
    current.productSlug.trim().length > 0 &&
    current.label.trim().length > 0;
  const isDirty =
    current.destinationUrl !== initial.destinationUrl ||
    current.channelSlug !== initial.channelSlug ||
    current.countryCode !== initial.countryCode ||
    current.productSlug !== initial.productSlug ||
    current.label !== initial.label ||
    current.notes !== initial.notes;
  return {
    isComplete,
    isDirty,
    canSubmit: isComplete && (mode === "create" || isDirty),
  };
}

export function mappingSubmitLabel(
  mode: "create" | "update",
  readiness: MappingFormReadiness,
  isSubmitting: boolean,
): string {
  if (isSubmitting) return mode === "create" ? "Creating..." : "Saving...";
  if (!readiness.isComplete) return "Complete required fields";
  if (mode === "update" && !readiness.isDirty) return "No changes";
  return mode === "create" ? "Create mapping" : "Save changes";
}

export function readyButtonStyle(
  isReady: boolean,
  tone: "positive" | "danger",
): React.CSSProperties | undefined {
  if (!isReady) return undefined;
  return {
    backgroundColor: tone === "positive" ? "#111827" : "#dc2626",
    color: "#ffffff",
  };
}

export function statusSubmitLabel(
  actionLabel: string,
  reason: string,
  isSubmitting: boolean,
): string {
  if (isSubmitting) return "Saving...";
  if (reason.trim().length === 0) return "Add reason";
  return actionLabel;
}

function formControlValue(form: HTMLFormElement, name: string): string {
  const control = form.elements.namedItem(name);
  if (
    control instanceof HTMLInputElement ||
    control instanceof HTMLSelectElement ||
    control instanceof HTMLTextAreaElement
  ) {
    return control.value;
  }
  return "";
}
