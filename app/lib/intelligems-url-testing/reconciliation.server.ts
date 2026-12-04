import { createHash } from "node:crypto";

import { and, desc, eq, lte } from "drizzle-orm";

import { currentIsoDate } from "../admin/route-helpers";
import type { Database } from "../db";
import { metaAdGroupUrlMappings } from "../db/schema";
import type { CroSplitTestMember } from "../db/db.types";
import {
  createCroSplitTest,
  createCroSplitTestAdminDao,
  updateCroSplitTest,
} from "../cro-split-tests/admin.server";
import type { CroSplitTestActor } from "../cro-split-tests/admin.types";
import { croSplitTestStatusOptionsForDates } from "../cro-split-tests/cro-split-test-status";
import { validateCroSplitTestDraft } from "../cro-split-tests/cro-split-test-validation";
import type {
  CroSplitTestDraft,
  CroSplitTestMemberDraft,
  CroSplitTestMemberValidationInput,
  CroSplitTestStatus,
  CroSplitTestValidationInput,
} from "../cro-split-tests/cro-split-test-validation.types";
import { normalizeDestinationUrl } from "../ingest/meta-creative-url.server";
import { fetchIntelligemsUrlMappingComparison } from "./comparison.server";
import type {
  IntelligemsExperienceUrlComparison,
  IntelligemsUrlComparisonMemberRow,
  IntelligemsUrlMismatchReason,
  IntelligemsUrlMismatchReasonCode,
  MatchedMetaAdGroupUrlMapping,
} from "./comparison.types";

export type IntelligemsUrlTestReconciliationOperation = "create" | "update";

export interface IntelligemsUrlTestReconciliationFieldEffect {
  field: string;
  label: string;
  from: string | null;
  to: string | null;
  changed: boolean;
}

export interface IntelligemsUrlTestReconciliationMemberEffect {
  key: string;
  label: string;
  change: "added" | "removed" | "updated" | "unchanged";
  fields: IntelligemsUrlTestReconciliationFieldEffect[];
}

export interface IntelligemsUrlTestReconciliationPreview {
  experienceId: string;
  operation: IntelligemsUrlTestReconciliationOperation;
  proposedTestName: string;
  targetTest: {
    id: string;
    name: string;
    version: number;
  } | null;
  memberCount: number;
  statusChange: {
    from: CroSplitTestStatus | null;
    to: CroSplitTestStatus;
  } | null;
  controlUrlChange: {
    from: string | null;
    to: string;
  } | null;
  memberUrlChanges: {
    added: string[];
    removed: string[];
  };
  testFieldEffects: IntelligemsUrlTestReconciliationFieldEffect[];
  memberEffects: IntelligemsUrlTestReconciliationMemberEffect[];
  warnings: string[];
  fingerprint: string;
  finalActionLabel: "Create CRO test" | "Update CRO test";
}

export type IntelligemsUrlTestReconciliationPreviewResult =
  | {
      status: "preview";
      preview: IntelligemsUrlTestReconciliationPreview;
    }
  | Exclude<IntelligemsUrlTestReconciliationResult, { status: "success" }>;

export type IntelligemsUrlTestReconciliationResult =
  | {
      status: "success";
      operation: IntelligemsUrlTestReconciliationOperation;
      testId: string;
      message: string;
      warnings: string[];
    }
  | {
      status: "invalid";
      errors: string[];
    }
  | {
      status: "conflict";
      message: string;
    }
  | {
      status: "not_found";
      message: string;
    };

interface ReconcileIntelligemsExperienceInput {
  experienceId: string;
  actor: CroSplitTestActor;
  today?: string | undefined;
}

interface ConfirmIntelligemsExperienceInput extends ReconcileIntelligemsExperienceInput {
  previewFingerprint: string;
}

interface PreparedReconciliation {
  experience: IntelligemsExperienceUrlComparison;
  operation: IntelligemsUrlTestReconciliationOperation;
  targetTestVersion: number | null;
  draft: CroSplitTestDraft;
  existing: Awaited<
    ReturnType<ReturnType<typeof createCroSplitTestAdminDao>["findTestById"]>
  >;
  warnings: string[];
  dao: ReturnType<typeof createCroSplitTestAdminDao>;
}

type PreparedReconciliationResult =
  | { status: "prepared"; reconciliation: PreparedReconciliation }
  | Exclude<IntelligemsUrlTestReconciliationResult, { status: "success" }>;

interface VariantMapping {
  row: IntelligemsUrlComparisonMemberRow;
  metaMapping: MatchedMetaAdGroupUrlMapping;
}

type ControlMetaMappingLookupResult =
  | {
      status: "matched";
      mapping: MatchedMetaAdGroupUrlMapping;
    }
  | {
      status: "missing";
    }
  | {
      status: "non_exact";
    }
  | {
      status: "ambiguous";
    };

const META_CHANNEL_SLUG = "meta";
const CONTENT_URL_EXPERIENCE_TYPE = "content/url";
const BLOCKING_BASE_REASON_CODES: ReadonlySet<IntelligemsUrlMismatchReasonCode> =
  new Set([
    "unsupported_experience_type",
    "skipped_redirect",
    "missing_normalized_origin_url",
    "missing_normalized_destination_url",
    "ambiguous_cro_split_test_mapping",
  ]);
const BLOCKING_VARIANT_REASON_CODES: ReadonlySet<IntelligemsUrlMismatchReasonCode> =
  new Set([
    "missing_product_url_mapping",
    "missing_meta_ad_group_url_mapping",
    "ambiguous_product_url_mapping",
    "ambiguous_meta_ad_group_url_mapping",
  ]);
const WARNING_REASON_CODES: ReadonlySet<IntelligemsUrlMismatchReasonCode> =
  new Set(["raw_destination_url_differs", "destination_query_params_present"]);

export async function reconcileIntelligemsExperienceUrlTest(
  db: Database,
  input: ReconcileIntelligemsExperienceInput,
): Promise<IntelligemsUrlTestReconciliationResult> {
  const prepared = await prepareReconciliation(db, input);
  if (prepared.status !== "prepared") return prepared;
  return executePreparedReconciliation(prepared.reconciliation, input.actor);
}

export async function previewIntelligemsExperienceUrlTest(
  db: Database,
  input: Omit<ReconcileIntelligemsExperienceInput, "actor">,
): Promise<IntelligemsUrlTestReconciliationPreviewResult> {
  const prepared = await prepareReconciliation(db, {
    ...input,
    actor: { clerkUserId: "preview", email: null },
  });
  if (prepared.status !== "prepared") return prepared;
  return {
    status: "preview",
    preview: reconciliationPreview(prepared.reconciliation),
  };
}

export async function confirmIntelligemsExperienceUrlTest(
  db: Database,
  input: ConfirmIntelligemsExperienceInput,
): Promise<IntelligemsUrlTestReconciliationResult> {
  const prepared = await prepareReconciliation(db, input);
  if (prepared.status !== "prepared") return prepared;

  const currentPreview = reconciliationPreview(prepared.reconciliation);
  if (currentPreview.fingerprint !== input.previewFingerprint) {
    return {
      status: "conflict",
      message:
        "The reconciliation preview is stale. Refresh the preview before confirming.",
    };
  }

  return executePreparedReconciliation(prepared.reconciliation, input.actor);
}

async function prepareReconciliation(
  db: Database,
  input: ReconcileIntelligemsExperienceInput,
): Promise<PreparedReconciliationResult> {
  const comparison = await fetchIntelligemsUrlMappingComparison(db);
  const experience =
    comparison.experiences.find(
      (candidate: IntelligemsExperienceUrlComparison): boolean =>
        candidate.experienceId === input.experienceId,
    ) ?? null;
  if (experience === null) {
    return {
      status: "not_found",
      message: "The Intelligems experience was not found in the latest sync.",
    };
  }

  const plan = await buildReconciliationPlan(db, experience, {
    today: input.today ?? currentIsoDate(),
  });
  if (plan.status === "invalid") return plan;

  const dao = createCroSplitTestAdminDao(db);
  if (plan.targetTestId === null) {
    const validation = validateCroSplitTestDraft(plan.draftInput, {
      today: input.today ?? currentIsoDate(),
    });
    if (validation.status === "invalid") {
      return { status: "invalid", errors: validation.errors };
    }

    return {
      status: "prepared",
      reconciliation: {
        experience,
        operation: "create",
        targetTestVersion: null,
        draft: validation.draft,
        existing: null,
        warnings: plan.warnings,
        dao,
      },
    };
  }

  const existing = await dao.findTestById(plan.targetTestId);
  if (existing === null) {
    return {
      status: "not_found",
      message: "The matched local CRO split test no longer exists.",
    };
  }
  if (existing.test.winnerMemberId !== null) {
    return {
      status: "invalid",
      errors: [
        "Automatic Intelligems reconciliation is disabled for CRO tests that already have a winner decision.",
      ],
    };
  }

  if (
    plan.targetTestVersion === null ||
    existing.test.version !== plan.targetTestVersion
  ) {
    return {
      status: "conflict",
      message:
        "The matched CRO split test changed before reconciliation saved.",
    };
  }

  const validation = validateCroSplitTestDraft(
    preserveExistingOperationalNotes(
      { ...plan.draftInput, notes: existing.test.notes },
      existing.members,
    ),
    {
      today: input.today ?? currentIsoDate(),
    },
  );
  if (validation.status === "invalid") {
    return { status: "invalid", errors: validation.errors };
  }

  return {
    status: "prepared",
    reconciliation: {
      experience,
      operation: "update",
      targetTestVersion: plan.targetTestVersion,
      draft: validation.draft,
      existing,
      warnings: plan.warnings,
      dao,
    },
  };
}

async function executePreparedReconciliation(
  prepared: PreparedReconciliation,
  actor: CroSplitTestActor,
): Promise<IntelligemsUrlTestReconciliationResult> {
  if (prepared.operation === "create") {
    const result = await createCroSplitTest(prepared.dao, {
      draft: prepared.draft,
      actor,
      reason: reconciliationReason(prepared.experience),
    });
    if (result.status === "success") {
      return {
        status: "success",
        operation: "create",
        testId: result.test.id,
        message: "CRO split test inferred from synced Intelligems data.",
        warnings: [...prepared.warnings, ...result.warnings],
      };
    }
    return croMutationResultToReconciliationResult(result.status);
  }

  if (prepared.existing === null || prepared.targetTestVersion === null) {
    return {
      status: "conflict",
      message:
        "The matched CRO split test changed before reconciliation saved.",
    };
  }

  const result = await updateCroSplitTest(prepared.dao, {
    id: prepared.existing.test.id,
    version: prepared.targetTestVersion,
    draft: prepared.draft,
    actor,
    reason: reconciliationReason(prepared.experience),
  });
  if (result.status === "success") {
    return {
      status: "success",
      operation: "update",
      testId: result.test.id,
      message: "CRO split test updated from synced Intelligems data.",
      warnings: [...prepared.warnings, ...result.warnings],
    };
  }
  return croMutationResultToReconciliationResult(result.status);
}

function reconciliationPreview(
  prepared: PreparedReconciliation,
): IntelligemsUrlTestReconciliationPreview {
  const existing = prepared.existing;
  const existingMemberUrls = new Set(
    existing?.members.map(
      (member: CroSplitTestMember): string => member.destinationUrl,
    ) ?? [],
  );
  const proposedMemberUrls = new Set(
    prepared.draft.members.map((member): string => member.destinationUrl),
  );
  const statusChange =
    existing === null || existing.test.status !== prepared.draft.status
      ? {
          from:
            existing === null
              ? null
              : parseCroSplitTestStatus(existing.test.status),
          to: prepared.draft.status,
        }
      : null;
  const controlUrlChange =
    existing === null || existing.test.controlUrl !== prepared.draft.controlUrl
      ? {
          from: existing?.test.controlUrl ?? null,
          to: prepared.draft.controlUrl,
        }
      : null;
  const memberEffects = reconciliationMemberEffects(prepared);

  return {
    experienceId: prepared.experience.experienceId,
    operation: prepared.operation,
    proposedTestName: prepared.draft.name,
    targetTest:
      existing === null
        ? null
        : {
            id: existing.test.id,
            name: existing.test.name,
            version: existing.test.version,
          },
    memberCount: prepared.draft.members.length,
    statusChange,
    controlUrlChange,
    memberUrlChanges: {
      added: [...proposedMemberUrls].filter(
        (url: string): boolean => !existingMemberUrls.has(url),
      ),
      removed: [...existingMemberUrls].filter(
        (url: string): boolean => !proposedMemberUrls.has(url),
      ),
    },
    testFieldEffects: reconciliationTestFieldEffects(prepared),
    memberEffects,
    warnings: prepared.warnings,
    fingerprint: reconciliationFingerprint(prepared),
    finalActionLabel:
      prepared.operation === "create" ? "Create CRO test" : "Update CRO test",
  };
}

function reconciliationTestFieldEffects(
  prepared: PreparedReconciliation,
): IntelligemsUrlTestReconciliationFieldEffect[] {
  const existing = prepared.existing?.test ?? null;
  const draft = prepared.draft;
  const proposedExperienceId =
    draft.intelligemsExperienceId === undefined
      ? (existing?.intelligemsExperienceId ?? null)
      : draft.intelligemsExperienceId;

  return [
    fieldEffect("name", "Name", existing?.name ?? null, draft.name),
    fieldEffect(
      "productSlug",
      "Product",
      existing?.productSlug ?? null,
      draft.productSlug,
    ),
    fieldEffect(
      "channelSlug",
      "Channel",
      existing?.channelSlug ?? null,
      draft.channelSlug,
    ),
    fieldEffect(
      "controlUrl",
      "Control URL",
      existing?.controlUrl ?? null,
      draft.controlUrl,
    ),
    fieldEffect(
      "startsOn",
      "Start date",
      existing?.startsOn ?? null,
      draft.startsOn,
    ),
    fieldEffect("endsOn", "End date", existing?.endsOn ?? null, draft.endsOn),
    fieldEffect(
      "splitNotes",
      "Split notes",
      existing?.splitNotes ?? null,
      draft.splitNotes,
    ),
    fieldEffect("notes", "Notes", existing?.notes ?? null, draft.notes),
    fieldEffect(
      "intelligemsExperienceId",
      "Intelligems experience ID",
      existing?.intelligemsExperienceId ?? null,
      proposedExperienceId ?? null,
    ),
    fieldEffect("status", "Status", existing?.status ?? null, draft.status),
  ];
}

function reconciliationMemberEffects(
  prepared: PreparedReconciliation,
): IntelligemsUrlTestReconciliationMemberEffect[] {
  const existingMembers = prepared.existing?.members ?? [];
  const existingByDestination = new Map(
    existingMembers.map((member) => [member.destinationUrl, member]),
  );
  const proposedDestinations = new Set(
    prepared.draft.members.map((member) => member.destinationUrl),
  );
  const proposed = prepared.draft.members.map((member) => {
    const existing = existingByDestination.get(member.destinationUrl) ?? null;
    return memberEffect(
      existing === null ? null : existingMemberFields(existing),
      proposedMemberFields(member, existing),
    );
  });
  const removed = existingMembers
    .filter((member) => !proposedDestinations.has(member.destinationUrl))
    .map((member) => memberEffect(existingMemberFields(member), null));
  return [...proposed, ...removed];
}

interface MemberPreviewFields {
  role: string;
  destinationUrl: string;
  amazonAttributionCampaignName: string;
  amazonAttributionAdGroupName: string;
  amazonAttributionKey: string;
  canonicalAdGroupKey: string | null;
  intelligemsVariationId: string | null;
  intelligemsRedirectId: string | null;
  splitPercentage: string | null;
  notes: string | null;
}

function existingMemberFields(member: CroSplitTestMember): MemberPreviewFields {
  return {
    role: member.role,
    destinationUrl: member.destinationUrl,
    amazonAttributionCampaignName: member.amazonAttributionCampaignName,
    amazonAttributionAdGroupName: member.amazonAttributionAdGroupName,
    amazonAttributionKey: member.amazonAttributionKey,
    canonicalAdGroupKey: member.canonicalAdGroupKey,
    intelligemsVariationId: member.intelligemsVariationId,
    intelligemsRedirectId: member.intelligemsRedirectId,
    splitPercentage: member.splitPercentage,
    notes: member.notes,
  };
}

function proposedMemberFields(
  member: CroSplitTestMemberDraft,
  existing: CroSplitTestMember | null,
): MemberPreviewFields {
  const hasExplicitIntelligemsSource =
    member.intelligemsVariationId !== undefined ||
    member.intelligemsRedirectId !== undefined;
  return {
    role: member.role,
    destinationUrl: member.destinationUrl,
    amazonAttributionCampaignName: member.amazonAttributionCampaignName,
    amazonAttributionAdGroupName: member.amazonAttributionAdGroupName,
    amazonAttributionKey: member.amazonAttributionKey,
    canonicalAdGroupKey: member.canonicalAdGroupKey,
    intelligemsVariationId: hasExplicitIntelligemsSource
      ? (member.intelligemsVariationId ?? null)
      : (existing?.intelligemsVariationId ?? null),
    intelligemsRedirectId: hasExplicitIntelligemsSource
      ? (member.intelligemsRedirectId ?? null)
      : (existing?.intelligemsRedirectId ?? null),
    splitPercentage: member.splitPercentage,
    notes: member.notes,
  };
}

function memberEffect(
  from: MemberPreviewFields | null,
  to: MemberPreviewFields | null,
): IntelligemsUrlTestReconciliationMemberEffect {
  const fields = [
    memberFieldEffect("role", "Role", from, to),
    memberFieldEffect("destinationUrl", "Destination URL", from, to),
    memberFieldEffect(
      "amazonAttributionCampaignName",
      "Amazon Attribution campaign",
      from,
      to,
    ),
    memberFieldEffect(
      "amazonAttributionAdGroupName",
      "Amazon Attribution ad group",
      from,
      to,
    ),
    memberFieldEffect(
      "amazonAttributionKey",
      "Amazon Attribution key",
      from,
      to,
    ),
    memberFieldEffect(
      "canonicalAdGroupKey",
      "Canonical ad group key",
      from,
      to,
    ),
    memberFieldEffect(
      "intelligemsVariationId",
      "Intelligems variation ID",
      from,
      to,
    ),
    memberFieldEffect(
      "intelligemsRedirectId",
      "Intelligems redirect ID",
      from,
      to,
    ),
    memberFieldEffect("splitPercentage", "Split percentage", from, to),
    memberFieldEffect("notes", "Notes", from, to),
  ];
  const change =
    from === null
      ? "added"
      : to === null
        ? "removed"
        : fields.some((field) => field.changed)
          ? "updated"
          : "unchanged";
  const member = to ?? from;
  if (member === null) {
    throw new Error("Reconciliation member effect requires a member state.");
  }
  return {
    key: `${change}:${member.destinationUrl}`,
    label: `${titleCaseWord(member.role)} · ${member.destinationUrl}`,
    change,
    fields,
  };
}

function memberFieldEffect<K extends keyof MemberPreviewFields>(
  field: K,
  label: string,
  from: MemberPreviewFields | null,
  to: MemberPreviewFields | null,
): IntelligemsUrlTestReconciliationFieldEffect {
  return fieldEffect(field, label, from?.[field] ?? null, to?.[field] ?? null);
}

function fieldEffect(
  field: string,
  label: string,
  from: string | null,
  to: string | null,
): IntelligemsUrlTestReconciliationFieldEffect {
  return { field, label, from, to, changed: from !== to };
}

function titleCaseWord(value: string): string {
  return value.length === 0
    ? value
    : `${value[0]?.toUpperCase()}${value.slice(1)}`;
}

function reconciliationFingerprint(prepared: PreparedReconciliation): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        experienceId: prepared.experience.experienceId,
        operation: prepared.operation,
        targetTestId: prepared.existing?.test.id ?? null,
        targetTestVersion: prepared.targetTestVersion,
        draft: prepared.draft,
        warnings: prepared.warnings,
      }),
    )
    .digest("hex");
}

function parseCroSplitTestStatus(value: string): CroSplitTestStatus {
  if (
    value === "draft" ||
    value === "active" ||
    value === "completed" ||
    value === "archived"
  ) {
    return value;
  }
  return "draft";
}

async function buildReconciliationPlan(
  db: Database,
  experience: IntelligemsExperienceUrlComparison,
  options: { today: string },
): Promise<
  | {
      status: "valid";
      targetTestId: string | null;
      targetTestVersion: number | null;
      draftInput: CroSplitTestValidationInput;
      warnings: string[];
    }
  | { status: "invalid"; errors: string[] }
> {
  if (experience.type !== CONTENT_URL_EXPERIENCE_TYPE) {
    return {
      status: "invalid",
      errors: [
        `Intelligems experience type ${experience.type} cannot be reconciled into a CRO split test.`,
      ],
    };
  }

  const rows = experience.rows.filter(
    (row): row is IntelligemsUrlComparisonMemberRow =>
      row.kind === "intelligems_member",
  );
  if (rows.length === 0) {
    return {
      status: "invalid",
      errors: ["This Intelligems experience has no split URL member rows."],
    };
  }

  const controlUrls = uniqueStrings(
    rows.flatMap((row: IntelligemsUrlComparisonMemberRow): string[] =>
      row.normalizedOriginUrl === null ? [] : [row.normalizedOriginUrl],
    ),
  );
  if (controlUrls.length !== 1) {
    return {
      status: "invalid",
      errors: [
        "Automatic reconciliation requires every Intelligems member to share one normalized origin/control URL.",
      ],
    };
  }

  const controlUrl = controlUrls[0];
  if (controlUrl === undefined) {
    return {
      status: "invalid",
      errors: ["This Intelligems experience is missing a control URL."],
    };
  }

  const blockingErrors = blockingErrorsForRows(rows, controlUrl);
  if (blockingErrors.length > 0) {
    return { status: "invalid", errors: blockingErrors };
  }

  const variantMappings = variantMappingsFromRows(rows, controlUrl);
  if (variantMappings.status === "invalid") return variantMappings;

  const firstVariant = variantMappings.variants[0];
  if (firstVariant === undefined) {
    return {
      status: "invalid",
      errors: [
        "Automatic reconciliation requires at least one Intelligems variant URL after the control URL.",
      ],
    };
  }

  const channelSlug = firstVariant.metaMapping.channelSlug;
  const productSlug = firstVariant.metaMapping.productSlug;
  const countryCode = firstVariant.metaMapping.countryCode;
  if (channelSlug !== META_CHANNEL_SLUG) {
    return {
      status: "invalid",
      errors: [
        "Automatic Intelligems reconciliation currently supports Meta/Facebook URL tests only.",
      ],
    };
  }

  const bucketErrors = bucketConsistencyErrors(
    variantMappings.variants,
    productSlug,
    channelSlug,
    countryCode,
  );
  if (bucketErrors.length > 0) {
    return { status: "invalid", errors: bucketErrors };
  }

  const controlMappingResult = await findEffectiveControlMetaMapping(db, {
    controlUrl,
    channelSlug,
    evaluationDate: experience.startedOn ?? options.today,
  });
  if (controlMappingResult.status === "missing") {
    return {
      status: "invalid",
      errors: [
        "No effective Meta ad-group URL mapping matches the Intelligems origin/control URL.",
      ],
    };
  }
  if (controlMappingResult.status === "ambiguous") {
    return {
      status: "invalid",
      errors: [
        "Multiple effective Meta ad-group URL mappings normalize to the Intelligems origin/control URL.",
      ],
    };
  }
  if (controlMappingResult.status === "non_exact") {
    return {
      status: "invalid",
      errors: [
        "The effective Meta ad-group URL mapping for the Intelligems origin/control URL only matches after normalization; update the Meta mapping destination URL before automatic reconciliation.",
      ],
    };
  }

  const controlMapping = controlMappingResult.mapping;
  if (
    controlMapping.productSlug !== productSlug ||
    controlMapping.channelSlug !== channelSlug ||
    controlMapping.countryCode !== countryCode
  ) {
    return {
      status: "invalid",
      errors: [
        "The Intelligems control URL Meta mapping does not match the product, channel, and country resolved from the variant URLs.",
      ],
    };
  }

  const targetTestIds = uniqueStrings(
    rows.flatMap((row: IntelligemsUrlComparisonMemberRow): string[] =>
      row.matchedCroSplitTest === null ? [] : [row.matchedCroSplitTest.id],
    ),
  );
  if (targetTestIds.length > 1) {
    return {
      status: "invalid",
      errors: [
        "Intelligems rows matched multiple local CRO split tests; resolve the duplicate local rows before using automation.",
      ],
    };
  }
  const targetTestId = targetTestIds[0] ?? null;
  const targetTest =
    targetTestId === null
      ? null
      : (rows.find(
          (row: IntelligemsUrlComparisonMemberRow): boolean =>
            row.matchedCroSplitTest?.id === targetTestId,
        )?.matchedCroSplitTest ?? null);

  const draftInput: CroSplitTestValidationInput = {
    name: experience.name,
    productSlug,
    channelSlug,
    controlUrl,
    startsOn: experience.startedOn ?? options.today,
    endsOn: experience.endedOn,
    splitNotes: "Synced from Intelligems split URL percentages.",
    notes: null,
    status: statusFromExperience(experience, options.today),
    members: [
      {
        role: "control",
        destinationUrl: controlUrl,
        amazonAttributionCampaignName: controlMapping.campaignName,
        amazonAttributionAdGroupName: controlMapping.adGroupName,
        canonicalAdGroupKey: controlMapping.canonicalAdGroupKey,
        splitPercentage: controlSplitPercentage(rows, controlUrl),
        notes:
          "Merged from the Intelligems origin URL and Meta ad-group URL mapping.",
      },
      ...variantMappings.variants.map(
        (variant: VariantMapping): CroSplitTestMemberValidationInput => ({
          role: "variant",
          destinationUrl: variant.row.normalizedDestinationUrl ?? "",
          amazonAttributionCampaignName: variant.metaMapping.campaignName,
          amazonAttributionAdGroupName: variant.metaMapping.adGroupName,
          canonicalAdGroupKey: variant.metaMapping.canonicalAdGroupKey,
          splitPercentage: variant.row.splitPercentage,
          notes: `Merged from Intelligems variation ${variant.row.variationName}.`,
        }),
      ),
    ],
  };

  return {
    status: "valid",
    targetTestId,
    targetTestVersion: targetTest?.version ?? null,
    draftInput,
    warnings: warningMessagesForRows(rows),
  };
}

function blockingErrorsForRows(
  rows: readonly IntelligemsUrlComparisonMemberRow[],
  controlUrl: string,
): string[] {
  const errors: string[] = [];
  for (const row of rows) {
    const blockingReasons = row.mismatchReasons.filter(
      (reasonEntry: IntelligemsUrlMismatchReason): boolean => {
        if (BLOCKING_BASE_REASON_CODES.has(reasonEntry.code)) return true;
        if (row.normalizedDestinationUrl === controlUrl) return false;
        return BLOCKING_VARIANT_REASON_CODES.has(reasonEntry.code);
      },
    );
    for (const reasonEntry of blockingReasons) {
      errors.push(`${row.variationName}: ${reasonEntry.message}`);
    }
  }
  return errors;
}

function variantMappingsFromRows(
  rows: readonly IntelligemsUrlComparisonMemberRow[],
  controlUrl: string,
):
  | { status: "valid"; variants: VariantMapping[] }
  | { status: "invalid"; errors: string[] } {
  const variants: VariantMapping[] = [];
  const seenDestinationUrls: Set<string> = new Set();
  const errors: string[] = [];

  for (const row of rows) {
    if (row.normalizedDestinationUrl === null) continue;
    if (row.normalizedDestinationUrl === controlUrl) continue;
    if (seenDestinationUrls.has(row.normalizedDestinationUrl)) {
      errors.push(
        `${row.variationName}: Intelligems has more than one row for ${row.normalizedDestinationUrl}.`,
      );
      continue;
    }
    seenDestinationUrls.add(row.normalizedDestinationUrl);

    if (row.matchedDestinationUrlMapping === null) {
      errors.push(
        `${row.variationName}: Missing active product URL mapping for ${row.normalizedDestinationUrl}.`,
      );
      continue;
    }
    if (row.matchedMetaAdGroupUrlMapping === null) {
      errors.push(
        `${row.variationName}: Missing effective Meta ad-group URL mapping for ${row.normalizedDestinationUrl}.`,
      );
      continue;
    }
    if (
      row.matchedDestinationUrlMapping.productSlug !==
        row.matchedMetaAdGroupUrlMapping.productSlug ||
      row.matchedDestinationUrlMapping.channelSlug !==
        row.matchedMetaAdGroupUrlMapping.channelSlug ||
      row.matchedDestinationUrlMapping.countryCode !==
        row.matchedMetaAdGroupUrlMapping.countryCode
    ) {
      errors.push(
        `${row.variationName}: Product mapping and Meta ad-group mapping resolve to different buckets.`,
      );
      continue;
    }

    variants.push({ row, metaMapping: row.matchedMetaAdGroupUrlMapping });
  }

  if (errors.length > 0) return { status: "invalid", errors };
  return { status: "valid", variants };
}

function bucketConsistencyErrors(
  variants: readonly VariantMapping[],
  productSlug: string,
  channelSlug: string,
  countryCode: string,
): string[] {
  const errors: string[] = [];
  for (const variant of variants) {
    if (
      variant.metaMapping.productSlug !== productSlug ||
      variant.metaMapping.channelSlug !== channelSlug ||
      variant.metaMapping.countryCode !== countryCode
    ) {
      errors.push(
        `${variant.row.variationName}: Intelligems variant Meta mappings do not all resolve to the same product, channel, and country.`,
      );
    }
  }
  return errors;
}

async function findEffectiveControlMetaMapping(
  db: Database,
  input: {
    controlUrl: string;
    channelSlug: string;
    evaluationDate: string;
  },
): Promise<ControlMetaMappingLookupResult> {
  const rows = await db
    .select({
      channelSlug: metaAdGroupUrlMappings.channelSlug,
      destinationUrl: metaAdGroupUrlMappings.destinationUrl,
      effectiveFrom: metaAdGroupUrlMappings.effectiveFrom,
      campaignName: metaAdGroupUrlMappings.campaignName,
      adGroupName: metaAdGroupUrlMappings.adGroupName,
      canonicalAdGroupKey: metaAdGroupUrlMappings.canonicalAdGroupKey,
      productSlug: metaAdGroupUrlMappings.productSlug,
      countryCode: metaAdGroupUrlMappings.countryCode,
      label: metaAdGroupUrlMappings.label,
      uniqueUrlId: metaAdGroupUrlMappings.uniqueUrlId,
    })
    .from(metaAdGroupUrlMappings)
    .where(
      and(
        eq(metaAdGroupUrlMappings.channelSlug, input.channelSlug),
        lte(metaAdGroupUrlMappings.effectiveFrom, input.evaluationDate),
      ),
    )
    .orderBy(desc(metaAdGroupUrlMappings.effectiveFrom));
  const normalizedMatches = rows.filter(
    (row: MatchedMetaAdGroupUrlMapping): boolean =>
      normalizeDestinationUrl(row.destinationUrl) === input.controlUrl,
  );
  const latestEffectiveFrom = normalizedMatches[0]?.effectiveFrom;
  if (latestEffectiveFrom === undefined) return { status: "missing" };

  const latestMatches = normalizedMatches.filter(
    (row: MatchedMetaAdGroupUrlMapping): boolean =>
      row.effectiveFrom === latestEffectiveFrom,
  );
  if (latestMatches.length > 1) return { status: "ambiguous" };

  const mapping = latestMatches[0];
  if (mapping === undefined) return { status: "missing" };
  if (mapping.destinationUrl !== input.controlUrl) {
    return { status: "non_exact" };
  }
  return { status: "matched", mapping };
}

function preserveExistingOperationalNotes(
  draftInput: CroSplitTestValidationInput,
  existingMembers: readonly CroSplitTestMember[],
): CroSplitTestValidationInput {
  const draftMembers = draftInput.members ?? [];
  return {
    ...draftInput,
    members: draftMembers.map(
      (
        draftMember: CroSplitTestMemberValidationInput,
      ): CroSplitTestMemberValidationInput => {
        const existingNote = existingOperationalNoteForMember(
          draftMember,
          existingMembers,
        );
        return existingNote === null
          ? draftMember
          : { ...draftMember, notes: existingNote };
      },
    ),
  };
}

function existingOperationalNoteForMember(
  draftMember: CroSplitTestMemberValidationInput,
  existingMembers: readonly CroSplitTestMember[],
): string | null {
  const draftDestinationUrl = normalizeDestinationUrl(
    draftMember.destinationUrl,
  );
  if (draftDestinationUrl !== null) {
    const byRoleAndDestinationUrl = existingMembers.find(
      (existingMember: CroSplitTestMember): boolean =>
        existingMember.role === draftMember.role &&
        normalizeDestinationUrl(existingMember.destinationUrl) ===
          draftDestinationUrl,
    );
    if (
      byRoleAndDestinationUrl !== undefined &&
      byRoleAndDestinationUrl.notes !== null
    ) {
      return byRoleAndDestinationUrl.notes;
    }
  }

  if (
    draftMember.canonicalAdGroupKey === undefined ||
    draftMember.canonicalAdGroupKey === null
  ) {
    return null;
  }

  const canonicalMatches = existingMembers.filter(
    (existingMember: CroSplitTestMember): boolean =>
      existingMember.role === draftMember.role &&
      existingMember.canonicalAdGroupKey === draftMember.canonicalAdGroupKey,
  );
  if (canonicalMatches.length !== 1) return null;
  return canonicalMatches[0]?.notes ?? null;
}

function controlSplitPercentage(
  rows: readonly IntelligemsUrlComparisonMemberRow[],
  controlUrl: string,
): string | null {
  const controlRow =
    rows.find(
      (row: IntelligemsUrlComparisonMemberRow): boolean =>
        row.normalizedDestinationUrl === controlUrl,
    ) ??
    rows.find(
      (row: IntelligemsUrlComparisonMemberRow): boolean => row.isControl,
    ) ??
    null;
  return controlRow?.splitPercentage ?? null;
}

function statusFromExperience(
  experience: IntelligemsExperienceUrlComparison,
  today: string,
): CroSplitTestStatus {
  const availableStatuses = croSplitTestStatusOptionsForDates({
    startsOn: experience.startedOn ?? today,
    endsOn: experience.endedOn,
    today,
  });
  if (
    experience.status === "ended" &&
    availableStatuses.includes("completed")
  ) {
    return "completed";
  }
  if (experience.status === "started" && availableStatuses.includes("active")) {
    return "active";
  }
  return availableStatuses[0] ?? "draft";
}

function warningMessagesForRows(
  rows: readonly IntelligemsUrlComparisonMemberRow[],
): string[] {
  const warnings: string[] = [];
  for (const row of rows) {
    for (const reasonEntry of row.mismatchReasons) {
      if (!WARNING_REASON_CODES.has(reasonEntry.code)) continue;
      warnings.push(`${row.variationName}: ${reasonEntry.message}`);
    }
  }
  return uniqueStrings(warnings);
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function reconciliationReason(
  experience: IntelligemsExperienceUrlComparison,
): string {
  return `Merged from Intelligems experience ${experience.experienceId}.`;
}

function croMutationResultToReconciliationResult(
  status: "invalid" | "duplicate" | "conflict" | "not_found",
): IntelligemsUrlTestReconciliationResult {
  if (status === "invalid") {
    return {
      status: "invalid",
      errors: ["The generated CRO split-test draft failed validation."],
    };
  }
  if (status === "duplicate") {
    return {
      status: "invalid",
      errors: [
        "A non-archived CRO split test already overlaps this Intelligems control URL, product, channel, and date window.",
      ],
    };
  }
  if (status === "conflict") {
    return {
      status: "conflict",
      message:
        "The matched CRO split test changed before reconciliation saved.",
    };
  }
  return {
    status: "not_found",
    message: "The matched CRO split test was not found.",
  };
}
