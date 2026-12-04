import { describe, expect, it, vi } from "vitest";

import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import type { IntelligemsAutomationEligibilityInput } from "./eligibility.server";
import { runIntelligemsJulyRolloutDryRun } from "./rollout.server";
import type {
  IntelligemsRolloutCandidateInput,
  IntelligemsRolloutReadDao,
} from "./rollout.types";

describe("Intelligems July rollout dry-run", () => {
  it("classifies stable candidate IDs without calling mutation methods", async () => {
    const dao = readDao([
      candidate("eligible"),
      candidate("excluded"),
      candidate("ignored"),
      candidate("blocked"),
    ]);

    const dryRun = await runIntelligemsJulyRolloutDryRun({
      dao,
      now: new Date("2026-07-29T20:00:00.000Z"),
    });

    expect(dryRun.totals).toEqual({
      candidates: 4,
      eligible: 1,
      excluded: 1,
      ignored: 1,
      blocked: 1,
    });
    expect(
      dryRun.experiences.map((experience) => ({
        id: experience.experienceId,
        classification: experience.classification,
        reasonCode: experience.reasonCode,
      })),
    ).toEqual([
      { id: "eligible", classification: "eligible", reasonCode: null },
      {
        id: "excluded",
        classification: "excluded",
        reasonCode: "excluded_non_attribution",
      },
      {
        id: "ignored",
        classification: "ignored",
        reasonCode: "ignored",
      },
      {
        id: "blocked",
        classification: "blocked",
        reasonCode: "missing_control_mapping",
      },
    ]);
  });

  it("reads every candidate in one batch instead of once per candidate", async () => {
    const candidates = Array.from({ length: 25 }, (_, index) =>
      candidate(`experience-${index}`),
    );
    const dao = readDao(candidates);

    const dryRun = await runIntelligemsJulyRolloutDryRun({
      dao,
      now: new Date("2026-07-29T20:00:00.000Z"),
    });

    expect(dryRun.totals.candidates).toBe(25);
    expect(dao.loadCandidates).toHaveBeenCalledTimes(1);
    expect(dao.loadReviewInputs).toHaveBeenCalledTimes(1);
    expect(dao.loadReviewInputs).toHaveBeenCalledWith(candidates, "2026-07-29");
  });

  it("skips candidates the batch could not build an eligibility input for", async () => {
    const dao = readDao([candidate("eligible")]);
    dao.loadReviewInputs.mockResolvedValue([]);

    const dryRun = await runIntelligemsJulyRolloutDryRun({
      dao,
      now: new Date("2026-07-29T20:00:00.000Z"),
    });

    expect(dryRun.totals.candidates).toBe(0);
    expect(dryRun.experiences).toEqual([]);
  });
});

/**
 * A read DAO whose batch entry point is spied on, so a test can assert the
 * dry-run issues a bounded number of reads no matter how many candidates it
 * classifies.
 */
function readDao(candidates: readonly IntelligemsAutomationCandidate[]): {
  loadCandidates: ReturnType<typeof vi.fn>;
  loadReviewInputs: ReturnType<typeof vi.fn>;
} & IntelligemsRolloutReadDao {
  return {
    loadCandidates: vi.fn(
      async (): Promise<IntelligemsAutomationCandidate[]> => [...candidates],
    ),
    loadReviewInputs: vi.fn(
      async (
        items: readonly IntelligemsAutomationCandidate[],
      ): Promise<IntelligemsRolloutCandidateInput[]> =>
        items.map((item) => ({
          candidate: item,
          eligibilityInput: eligibility(item.experienceId),
          latestAttempt: null,
          evidence: { dispositionHistory: [], observations: [] },
        })),
    ),
  };
}

function candidate(experienceId: string): IntelligemsAutomationCandidate {
  return {
    experienceId,
    name: `${experienceId} experience`,
    type: "content/url",
    status: "started",
    startedAt: new Date("2026-07-20T12:00:00.000Z"),
    endedAt: null,
  };
}

function eligibility(
  experienceId: string,
): IntelligemsAutomationEligibilityInput {
  const disposition =
    experienceId === "excluded"
      ? "excluded_non_attribution"
      : experienceId === "ignored"
        ? "ignored"
        : "default";
  const identity = {
    campaignName: "EYEGEL_META_USA_20260324",
    adGroupName: "EGTE4002",
    amazonAttributionKey: "EYEGEL_META_USA_20260324::EGTE4002",
    canonicalAdGroupKey: "EYEGEL_META_USA_20260324|EGTE4002",
    productSlug: "eye_gel",
    channelSlug: "meta",
    countryCode: "USA",
  };
  return {
    experienceId,
    type: "content/url",
    status: "started",
    disposition,
    members: [
      {
        variationId: "control",
        redirectId: "control",
        variationName: "Control",
        isControl: true,
        skip: true,
        effectiveUrl: "https://amazon.beautyco.example/control",
        splitPercentage: "50.00",
        identityResolution: { status: "missing_live_evidence" },
      },
      {
        variationId: "variant",
        redirectId: "variant",
        variationName: "Variant",
        isControl: false,
        skip: false,
        effectiveUrl: "https://amazon.beautyco.example/variant",
        splitPercentage: "50.00",
        identityResolution: { status: "resolved", identity },
      },
    ],
    controlMapping:
      experienceId === "blocked"
        ? { status: "missing" }
        : {
            status: "matched",
            controlUrl: "https://amazon.beautyco.example/control",
            identity,
          },
    localTests: [],
  };
}
