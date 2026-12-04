import { describe, expect, it } from "vitest";

import {
  buildAmazonAttributionMemberKey,
  validateCroSplitTestDraft,
} from "./cro-split-test-validation";
import { croSplitTestStatusOptionsForDates } from "./cro-split-test-status";
import type {
  CroSplitTestMemberValidationInput,
  CroSplitTestValidationInput,
} from "./cro-split-test-validation.types";

describe("validateCroSplitTestDraft", () => {
  it("normalizes URLs and exact Attribution member identity", () => {
    const result = validateCroSplitTestDraft(
      {
        ...baseInput(),
        status: "active",
        controlUrl: " https://example.com/control?utm=abc#hero ",
        members: [
          {
            role: "control",
            destinationUrl: "https://example.com/control?utm=abc",
            amazonAttributionCampaignName: " NECKCREAM_META_USA_20260603 ",
            amazonAttributionAdGroupName: " INACTIVE - Control _NCBE1002 ",
            splitPercentage: "50",
          },
          {
            role: "variant",
            destinationUrl: "https://example.com/variant/",
            amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
            amazonAttributionAdGroupName: "Variant _NCBE1003",
            splitPercentage: 50,
          },
        ],
      },
      { today: "2026-06-04" },
    );

    expect(result.status).toBe("valid");
    if (result.status !== "valid") return;

    expect(result.draft.controlUrl).toBe("https://example.com/control");
    expect(result.draft.members).toEqual([
      {
        role: "control",
        destinationUrl: "https://example.com/control",
        amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
        amazonAttributionAdGroupName: "INACTIVE - Control _NCBE1002",
        amazonAttributionKey: buildAmazonAttributionMemberKey({
          campaignName: "NECKCREAM_META_USA_20260603",
          adGroupName: "INACTIVE - Control _NCBE1002",
        }),
        canonicalAdGroupKey: null,
        splitPercentage: "50.00",
        notes: null,
      },
      {
        role: "variant",
        destinationUrl: "https://example.com/variant",
        amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
        amazonAttributionAdGroupName: "Variant _NCBE1003",
        amazonAttributionKey: buildAmazonAttributionMemberKey({
          campaignName: "NECKCREAM_META_USA_20260603",
          adGroupName: "Variant _NCBE1003",
        }),
        canonicalAdGroupKey: null,
        splitPercentage: "50.00",
        notes: null,
      },
    ]);
  });

  it("allows draft tests before Attribution member names are supplied", () => {
    const result = validateCroSplitTestDraft({
      ...baseInput(),
      status: "draft",
      members: [],
    });

    expect(result.status).toBe("valid");
  });

  it("carries complete stable Intelligems source IDs and rejects partial pairs", () => {
    const valid = validateCroSplitTestDraft({
      ...baseInput(),
      status: "draft",
      intelligemsExperienceId: " experience-1 ",
      members: [
        {
          role: "variant",
          destinationUrl: "https://example.com/variant",
          amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
          amazonAttributionAdGroupName: "Variant",
          intelligemsVariationId: " variation-1 ",
          intelligemsRedirectId: " redirect-1 ",
        },
      ],
    });
    expect(valid.status).toBe("valid");
    if (valid.status !== "valid") return;
    expect(valid.draft.intelligemsExperienceId).toBe("experience-1");
    expect(valid.draft.members[0]).toMatchObject({
      intelligemsVariationId: "variation-1",
      intelligemsRedirectId: "redirect-1",
    });

    const invalid = validateCroSplitTestDraft({
      ...baseInput(),
      status: "draft",
      members: [
        {
          role: "variant",
          destinationUrl: "https://example.com/variant",
          amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
          amazonAttributionAdGroupName: "Variant",
          intelligemsVariationId: "variation-1",
        },
      ],
    });
    expect(invalid).toEqual({
      status: "invalid",
      errors: [
        "Member 1 Intelligems variation and redirect IDs must be supplied together.",
      ],
    });
  });

  it("requires active tests to include one control and at least one variant", () => {
    const result = validateCroSplitTestDraft(
      {
        ...baseInput(),
        status: "active",
        members: [
          {
            role: "control",
            destinationUrl: "https://example.com/control",
            amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
            amazonAttributionAdGroupName: "Control",
          },
        ],
      },
      { today: "2026-06-04" },
    );

    expect(result).toEqual({
      status: "invalid",
      errors: ["Active CRO split tests require at least one variant member."],
    });
  });

  it("rejects a control member URL that does not match the selected control URL", () => {
    const result = validateCroSplitTestDraft(
      {
        ...baseInput(),
        status: "active",
        members: [
          {
            role: "control",
            destinationUrl: "https://example.com/not-the-control",
            amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
            amazonAttributionAdGroupName: "Control",
          },
          {
            role: "variant",
            destinationUrl: "https://example.com/variant",
            amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
            amazonAttributionAdGroupName: "Variant",
          },
        ],
      },
      { today: "2026-06-04" },
    );

    expect(result).toEqual({
      status: "invalid",
      errors: ["Member 1 control URL must match the selected control URL."],
    });
  });

  it("rejects Attribution campaigns whose product token conflicts with the selected product", () => {
    const result = validateCroSplitTestDraft(
      {
        ...baseInput(),
        productSlug: "arm_cream",
        status: "completed",
        endsOn: "2026-06-04",
        members: [
          {
            role: "control",
            destinationUrl: "https://example.com/control",
            amazonAttributionCampaignName: "EYEGEL_META_USA_20260603",
            amazonAttributionAdGroupName: "Control",
          },
          {
            role: "variant",
            destinationUrl: "https://example.com/variant",
            amazonAttributionCampaignName: "EYEGEL_META_USA_20260603",
            amazonAttributionAdGroupName: "Variant",
          },
        ],
      },
      { today: "2026-06-04" },
    );

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Member 1 Amazon Attribution campaign product is eye_gel, but the test product is arm_cream.",
        "Member 2 Amazon Attribution campaign product is eye_gel, but the test product is arm_cream.",
      ],
    });
  });

  it("allows shared exact Attribution members and still rejects invalid date ranges", () => {
    const result = validateCroSplitTestDraft({
      ...baseInput(),
      startsOn: "2026-06-04",
      endsOn: "2026-06-03",
      members: [
        {
          role: "control",
          destinationUrl: "https://example.com/control",
          amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
          amazonAttributionAdGroupName: "Control",
        },
        {
          role: "variant",
          destinationUrl: "https://example.com/variant",
          amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
          amazonAttributionAdGroupName: "Control",
        },
      ],
    });

    expect(result).toEqual({
      status: "invalid",
      errors: ["End date must be on or after the start date."],
    });
  });

  it("rejects active tests whose date window has already ended", () => {
    const result = validateCroSplitTestDraft(
      {
        ...baseInput(),
        status: "active",
        endsOn: "2026-06-04",
        members: activeMembers(),
      },
      { today: "2026-06-04" },
    );

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Status cannot be active unless the start date is today or earlier and the end date is after today.",
      ],
    });
  });

  it("rejects active tests whose start date is still in the future", () => {
    const result = validateCroSplitTestDraft(
      {
        ...baseInput(),
        status: "active",
        startsOn: "2026-06-05",
        endsOn: "2026-06-06",
        members: activeMembers(),
      },
      { today: "2026-06-04" },
    );

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Status cannot be active unless the start date is today or earlier and the end date is after today.",
      ],
    });
  });

  it("rejects completed tests without an ended date window", () => {
    const result = validateCroSplitTestDraft(
      {
        ...baseInput(),
        status: "completed",
        members: activeMembers(),
      },
      { today: "2026-06-04" },
    );

    expect(result).toEqual({
      status: "invalid",
      errors: [
        "Status cannot be completed unless the test has an end date today or earlier.",
      ],
    });
  });

  it("derives available statuses from the date window", () => {
    expect(
      croSplitTestStatusOptionsForDates({
        startsOn: "2026-06-03",
        endsOn: "2026-06-04",
        today: "2026-06-04",
      }),
    ).toEqual(["draft", "completed", "archived"]);
    expect(
      croSplitTestStatusOptionsForDates({
        startsOn: "2026-06-03",
        endsOn: "2026-06-05",
        today: "2026-06-04",
      }),
    ).toEqual(["draft", "active", "archived"]);
    expect(
      croSplitTestStatusOptionsForDates({
        startsOn: "2026-06-05",
        endsOn: "2026-06-06",
        today: "2026-06-04",
      }),
    ).toEqual(["draft", "archived"]);
  });
});

function baseInput(): CroSplitTestValidationInput {
  return {
    name: "June 2026 neck cream CRO test",
    productSlug: "neck_cream",
    channelSlug: "meta",
    controlUrl: "https://example.com/control",
    startsOn: "2026-06-03",
  };
}

function activeMembers(): CroSplitTestMemberValidationInput[] {
  return [
    {
      role: "control",
      destinationUrl: "https://example.com/control",
      amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
      amazonAttributionAdGroupName: "Control",
    },
    {
      role: "variant",
      destinationUrl: "https://example.com/variant",
      amazonAttributionCampaignName: "NECKCREAM_META_USA_20260603",
      amazonAttributionAdGroupName: "Variant",
    },
  ];
}
