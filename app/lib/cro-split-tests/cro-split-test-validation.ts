import { normalizeDestinationUrl } from "../ingest/meta-creative-url.server";
import { productSlugForAttributionProductToken } from "../ingest/attribution-campaign-product-tokens";
import {
  croSplitTestStatusOptionsForDates,
  isCroSplitTestDateString,
} from "./cro-split-test-status";
import type {
  CroSplitTestMemberDraft,
  CroSplitTestMemberRole,
  CroSplitTestMemberValidationInput,
  CroSplitTestStatus,
  CroSplitTestValidationOptions,
  CroSplitTestValidationInput,
  CroSplitTestValidationResult,
} from "./cro-split-test-validation.types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ACTIVE_STATUSES: ReadonlySet<CroSplitTestStatus> = new Set([
  "active",
  "completed",
]);
const MEMBER_ROLES: ReadonlySet<string> = new Set(["control", "variant"]);
const STATUSES: ReadonlySet<string> = new Set([
  "draft",
  "active",
  "completed",
  "archived",
]);

export function buildAmazonAttributionMemberKey(input: {
  campaignName: string;
  adGroupName: string;
}): string {
  return JSON.stringify([input.campaignName, input.adGroupName]);
}

export function validateCroSplitTestDraft(
  input: CroSplitTestValidationInput,
  options: CroSplitTestValidationOptions = {},
): CroSplitTestValidationResult {
  const errors: string[] = [];
  const status: CroSplitTestStatus = parseStatus(input.status, errors);
  const controlUrl: string | null = normalizeUrl(
    input.controlUrl,
    "Control URL",
    errors,
  );
  const startsOn: string = normalizeRequiredText(input.startsOn);
  const endsOn: string | null = normalizeOptionalText(input.endsOn);
  const members: CroSplitTestMemberDraft[] = validateMembers(
    input.members ?? [],
    errors,
  );

  validateDate("Start date", startsOn, errors);
  if (endsOn !== null) {
    validateDate("End date", endsOn, errors);
  }
  if (endsOn !== null && isDateString(startsOn) && endsOn < startsOn) {
    errors.push("End date must be on or after the start date.");
  }
  validateStatusDateWindow({
    status,
    startsOn,
    endsOn,
    today: normalizeValidationToday(options.today),
    errors,
  });

  const name: string = normalizeRequiredText(input.name);
  const productSlug: string = normalizeRequiredText(input.productSlug);
  const channelSlug: string = normalizeRequiredText(input.channelSlug);

  if (name.length === 0) errors.push("Test name is required.");
  if (productSlug.length === 0) errors.push("Product slug is required.");
  if (channelSlug.length === 0) errors.push("Channel slug is required.");

  validateMemberConsistency({
    productSlug,
    controlUrl,
    members,
    errors,
  });

  if (ACTIVE_STATUSES.has(status)) {
    validateActiveMemberReadiness(members, errors);
  }

  if (errors.length > 0 || controlUrl === null) {
    return { status: "invalid", errors };
  }

  return {
    status: "valid",
    draft: {
      name,
      productSlug,
      channelSlug,
      controlUrl,
      startsOn,
      endsOn,
      splitNotes: normalizeOptionalText(input.splitNotes),
      notes: normalizeOptionalText(input.notes),
      ...(input.intelligemsExperienceId === undefined
        ? {}
        : {
            intelligemsExperienceId: normalizeOptionalText(
              input.intelligemsExperienceId,
            ),
          }),
      status,
      members,
    },
  };
}

function validateStatusDateWindow({
  status,
  startsOn,
  endsOn,
  today,
  errors,
}: {
  status: CroSplitTestStatus;
  startsOn: string;
  endsOn: string | null;
  today: string;
  errors: string[];
}): void {
  if (!isDateString(startsOn)) return;
  if (endsOn !== null && !isDateString(endsOn)) return;
  if (endsOn !== null && endsOn < startsOn) return;

  const availableStatuses = croSplitTestStatusOptionsForDates({
    startsOn,
    endsOn,
    today,
  });
  if (availableStatuses.includes(status)) return;

  if (status === "active") {
    errors.push(
      "Status cannot be active unless the start date is today or earlier and the end date is after today.",
    );
    return;
  }
  if (status === "completed") {
    errors.push(
      "Status cannot be completed unless the test has an end date today or earlier.",
    );
  }
}

function normalizeValidationToday(value: string | undefined): string {
  if (value !== undefined && isCroSplitTestDateString(value)) return value;
  return new Date().toISOString().slice(0, 10);
}

function validateMembers(
  inputs: readonly CroSplitTestMemberValidationInput[],
  errors: string[],
): CroSplitTestMemberDraft[] {
  const members: CroSplitTestMemberDraft[] = [];
  const urls: Set<string> = new Set();

  inputs.forEach((input, index) => {
    const label: string = `Member ${index + 1}`;
    const role: CroSplitTestMemberRole | null = parseMemberRole(
      input.role,
      label,
      errors,
    );
    const destinationUrl: string | null = normalizeUrl(
      input.destinationUrl,
      `${label} URL`,
      errors,
    );
    const campaignName: string = normalizeRequiredText(
      input.amazonAttributionCampaignName,
    );
    const adGroupName: string = normalizeRequiredText(
      input.amazonAttributionAdGroupName,
    );
    const splitPercentage: string | null = normalizeSplitPercentage(
      input.splitPercentage,
      label,
      errors,
    );
    const includesIntelligemsSource =
      input.intelligemsVariationId !== undefined ||
      input.intelligemsRedirectId !== undefined;
    const intelligemsVariationId = normalizeOptionalText(
      input.intelligemsVariationId,
    );
    const intelligemsRedirectId = normalizeOptionalText(
      input.intelligemsRedirectId,
    );

    if (campaignName.length === 0) {
      errors.push(`${label} Amazon Attribution campaign name is required.`);
    }
    if (adGroupName.length === 0) {
      errors.push(`${label} Amazon Attribution ad-group name is required.`);
    }
    if (
      includesIntelligemsSource &&
      (intelligemsVariationId === null) !== (intelligemsRedirectId === null)
    ) {
      errors.push(
        `${label} Intelligems variation and redirect IDs must be supplied together.`,
      );
    }
    if (role === null || destinationUrl === null) return;

    const attributionKey: string = buildAmazonAttributionMemberKey({
      campaignName,
      adGroupName,
    });

    if (urls.has(destinationUrl)) {
      errors.push(`${label} URL duplicates another CRO test member URL.`);
    }

    urls.add(destinationUrl);
    members.push({
      role,
      destinationUrl,
      amazonAttributionCampaignName: campaignName,
      amazonAttributionAdGroupName: adGroupName,
      amazonAttributionKey: attributionKey,
      canonicalAdGroupKey: normalizeOptionalText(input.canonicalAdGroupKey),
      ...(includesIntelligemsSource
        ? { intelligemsVariationId, intelligemsRedirectId }
        : {}),
      splitPercentage,
      notes: normalizeOptionalText(input.notes),
    });
  });

  return members;
}

function validateActiveMemberReadiness(
  members: readonly CroSplitTestMemberDraft[],
  errors: string[],
): void {
  const controlCount: number = members.filter(
    (member) => member.role === "control",
  ).length;
  const variantCount: number = members.filter(
    (member) => member.role === "variant",
  ).length;

  if (controlCount !== 1) {
    errors.push("Active CRO split tests require exactly one control member.");
  }
  if (variantCount < 1) {
    errors.push("Active CRO split tests require at least one variant member.");
  }
}

function validateMemberConsistency({
  productSlug,
  controlUrl,
  members,
  errors,
}: {
  productSlug: string;
  controlUrl: string | null;
  members: readonly CroSplitTestMemberDraft[];
  errors: string[];
}): void {
  members.forEach((member, index) => {
    const label: string = `Member ${index + 1}`;
    if (member.role === "control" && controlUrl !== null) {
      validateControlMemberUrl(
        label,
        member.destinationUrl,
        controlUrl,
        errors,
      );
    }
    validateCampaignProduct(
      label,
      member.amazonAttributionCampaignName,
      productSlug,
      errors,
    );
  });
}

function validateControlMemberUrl(
  label: string,
  destinationUrl: string,
  controlUrl: string,
  errors: string[],
): void {
  if (destinationUrl === controlUrl) return;
  errors.push(`${label} control URL must match the selected control URL.`);
}

function validateCampaignProduct(
  label: string,
  campaignName: string,
  productSlug: string,
  errors: string[],
): void {
  if (productSlug.length === 0 || campaignName.length === 0) return;

  const productToken: string | null =
    productTokenFromCampaignName(campaignName);
  if (productToken === null) return;

  const campaignProductSlug: string | null =
    productSlugForAttributionProductToken(productToken);
  if (campaignProductSlug === null || campaignProductSlug === productSlug) {
    return;
  }

  errors.push(
    `${label} Amazon Attribution campaign product is ${campaignProductSlug}, but the test product is ${productSlug}.`,
  );
}

function productTokenFromCampaignName(campaignName: string): string | null {
  const separatorIndex: number = campaignName.indexOf("_");
  if (separatorIndex <= 0) return null;
  return campaignName.slice(0, separatorIndex);
}

function parseStatus(
  value: string | null | undefined,
  errors: string[],
): CroSplitTestStatus {
  const normalized: string = normalizeOptionalText(value) ?? "draft";
  if (isCroSplitTestStatus(normalized)) return normalized;

  errors.push("Status must be draft, active, completed, or archived.");
  return "draft";
}

function parseMemberRole(
  value: string,
  label: string,
  errors: string[],
): CroSplitTestMemberRole | null {
  const normalized: string = normalizeRequiredText(value);
  if (isCroSplitTestMemberRole(normalized)) return normalized;

  errors.push(`${label} role must be control or variant.`);
  return null;
}

function isCroSplitTestStatus(value: string): value is CroSplitTestStatus {
  return STATUSES.has(value);
}

function isCroSplitTestMemberRole(
  value: string,
): value is CroSplitTestMemberRole {
  return MEMBER_ROLES.has(value);
}

function normalizeUrl(
  value: string,
  label: string,
  errors: string[],
): string | null {
  const normalized: string | null = normalizeDestinationUrl(value);
  if (normalized === null) {
    errors.push(`${label} must be a valid HTTP or HTTPS URL.`);
  }
  return normalized;
}

function normalizeSplitPercentage(
  value: string | number | null | undefined,
  label: string,
  errors: string[],
): string | null {
  if (value === null || value === undefined || value === "") return null;

  const numericValue: number =
    typeof value === "number" ? value : Number(value.trim());
  if (
    !Number.isFinite(numericValue) ||
    numericValue < 0 ||
    numericValue > 100
  ) {
    errors.push(`${label} split percentage must be between 0 and 100.`);
    return null;
  }

  return numericValue.toFixed(2);
}

function validateDate(label: string, value: string, errors: string[]): void {
  if (!isDateString(value)) {
    errors.push(`${label} must use YYYY-MM-DD format.`);
  }
}

function isDateString(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;

  const timestamp: number = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(timestamp)) return false;

  const date: Date = new Date(timestamp);
  return date.toISOString().slice(0, 10) === value;
}

function normalizeRequiredText(value: string): string {
  return value.trim();
}

function normalizeOptionalText(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;

  const trimmed: string = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
