import type { CroSplitTestWithMembers } from "../cro-split-tests/admin.types";
import { croSplitTestStatusOptionsForDates } from "../cro-split-tests/cro-split-test-status";
import type {
  CroSplitTestDraft,
  CroSplitTestMemberValidationInput,
  CroSplitTestStatus,
  CroSplitTestValidationInput,
} from "../cro-split-tests/cro-split-test-validation.types";
import { pacificDateString } from "../time/marketplace-date.server";
import type { IntelligemsAutomationEligibilityDecision } from "./eligibility.server";
import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";

type EligibleDecision = Extract<
  IntelligemsAutomationEligibilityDecision,
  { status: "eligible" }
>;

export function buildAutomaticCroDraft(
  candidate: IntelligemsAutomationCandidate,
  decision: EligibleDecision,
  existing: CroSplitTestWithMembers | null,
  today: string,
): CroSplitTestValidationInput {
  const existingMembersBySource = new Map(
    (existing?.members ?? []).flatMap((member) =>
      member.intelligemsVariationId === null ||
      member.intelligemsRedirectId === null
        ? []
        : [
            [
              memberSourceKey(
                member.intelligemsVariationId,
                member.intelligemsRedirectId,
              ),
              member,
            ],
          ],
    ),
  );
  return {
    name: candidate.name,
    productSlug: decision.productSlug,
    channelSlug: decision.channelSlug,
    controlUrl: decision.controlUrl,
    startsOn:
      candidate.startedAt === null
        ? today
        : pacificDateString(candidate.startedAt),
    endsOn:
      candidate.endedAt === null ? null : pacificDateString(candidate.endedAt),
    splitNotes: "Synced from Intelligems split URL percentages.",
    notes: existing?.test.notes ?? null,
    intelligemsExperienceId: candidate.experienceId,
    status: statusFromCandidate(candidate, today),
    members: decision.members.map(
      (member): CroSplitTestMemberValidationInput => {
        const existingMember = existingMembersBySource.get(
          memberSourceKey(member.variationId, member.redirectId),
        );
        return {
          role: member.role,
          destinationUrl: member.effectiveUrl,
          amazonAttributionCampaignName: member.identity.campaignName,
          amazonAttributionAdGroupName: member.identity.adGroupName,
          canonicalAdGroupKey: member.identity.canonicalAdGroupKey,
          intelligemsVariationId: member.variationId,
          intelligemsRedirectId: member.redirectId,
          splitPercentage: member.splitPercentage,
          notes:
            existingMember?.notes ??
            `Automatically reconciled from Intelligems variation ${member.variationName}.`,
        };
      },
    ),
  };
}

export function croTestMatchesAutomaticDraft(
  existing: CroSplitTestWithMembers,
  draft: CroSplitTestDraft,
): boolean {
  const testMatches =
    existing.test.name === draft.name &&
    existing.test.productSlug === draft.productSlug &&
    existing.test.channelSlug === draft.channelSlug &&
    existing.test.controlUrl === draft.controlUrl &&
    existing.test.startsOn === draft.startsOn &&
    existing.test.endsOn === draft.endsOn &&
    existing.test.splitNotes === draft.splitNotes &&
    existing.test.notes === draft.notes &&
    existing.test.intelligemsExperienceId ===
      (draft.intelligemsExperienceId ?? null) &&
    existing.test.status === draft.status;
  if (!testMatches || existing.members.length !== draft.members.length) {
    return false;
  }
  const existingBySource = new Map(
    existing.members.map((member) => [
      memberSourceKey(
        member.intelligemsVariationId,
        member.intelligemsRedirectId,
      ),
      member,
    ]),
  );
  return draft.members.every((member) => {
    const current = existingBySource.get(
      memberSourceKey(
        member.intelligemsVariationId ?? null,
        member.intelligemsRedirectId ?? null,
      ),
    );
    return (
      current !== undefined &&
      current.role === member.role &&
      current.destinationUrl === member.destinationUrl &&
      current.amazonAttributionCampaignName ===
        member.amazonAttributionCampaignName &&
      current.amazonAttributionAdGroupName ===
        member.amazonAttributionAdGroupName &&
      current.amazonAttributionKey === member.amazonAttributionKey &&
      current.canonicalAdGroupKey === member.canonicalAdGroupKey &&
      current.splitPercentage === member.splitPercentage &&
      current.notes === member.notes
    );
  });
}

function statusFromCandidate(
  candidate: IntelligemsAutomationCandidate,
  today: string,
): CroSplitTestStatus {
  const startsOn =
    candidate.startedAt === null
      ? today
      : pacificDateString(candidate.startedAt);
  const endsOn =
    candidate.endedAt === null ? null : pacificDateString(candidate.endedAt);
  const options = croSplitTestStatusOptionsForDates({
    startsOn,
    endsOn,
    today,
  });
  if (candidate.status === "ended" && options.includes("completed")) {
    return "completed";
  }
  if (candidate.status === "started" && options.includes("active")) {
    return "active";
  }
  return options[0] ?? "draft";
}

function memberSourceKey(
  variationId: string | null,
  redirectId: string | null,
): string {
  return `${variationId ?? ""}\u0000${redirectId ?? ""}`;
}
