import { describe, expect, it } from "vitest";

import type { IntelligemsAutomationCandidate } from "./automatic-reconciliation.types";
import { isIntelligemsInitialRolloutCandidate } from "./rollout-cohort";

describe("Intelligems initial rollout cohort", () => {
  it.each([
    {
      label: "includes a test already running when July starts",
      status: "started",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
      expected: true,
    },
    {
      label: "includes a test ending exactly at the July boundary",
      status: "ended",
      startedAt: "2026-06-01T00:00:00.000Z",
      endedAt: "2026-07-01T07:00:00.000Z",
      expected: true,
    },
    {
      label: "excludes a test ending before July in Pacific time",
      status: "ended",
      startedAt: "2026-06-01T00:00:00.000Z",
      endedAt: "2026-07-01T06:59:59.999Z",
      expected: false,
    },
    {
      label: "includes a test starting before August in Pacific time",
      status: "started",
      startedAt: "2026-08-01T06:59:59.999Z",
      endedAt: null,
      expected: true,
    },
    {
      label: "excludes a test starting at the August boundary",
      status: "started",
      startedAt: "2026-08-01T07:00:00.000Z",
      endedAt: null,
      expected: false,
    },
    {
      label: "excludes an old ended test with no end timestamp",
      status: "ended",
      startedAt: "2026-06-01T00:00:00.000Z",
      endedAt: null,
      expected: false,
    },
    {
      label:
        "includes an ended test that started in July with no end timestamp",
      status: "ended",
      startedAt: "2026-07-10T12:00:00.000Z",
      endedAt: null,
      expected: true,
    },
  ] as const)("$label", ({ status, startedAt, endedAt, expected }) => {
    expect(
      isIntelligemsInitialRolloutCandidate(
        candidate({
          status,
          startedAt: new Date(startedAt),
          endedAt: endedAt === null ? null : new Date(endedAt),
        }),
      ),
    ).toBe(expected);
  });

  it("excludes unsupported lifecycle and experience types", () => {
    expect(
      isIntelligemsInitialRolloutCandidate(
        candidate({ type: "theme", status: "started" }),
      ),
    ).toBe(false);
    expect(
      isIntelligemsInitialRolloutCandidate(
        candidate({ type: "content/url", status: "paused" }),
      ),
    ).toBe(false);
  });
});

function candidate(
  overrides: Partial<IntelligemsAutomationCandidate>,
): IntelligemsAutomationCandidate {
  return {
    experienceId: "experience-1",
    name: "July experience",
    type: "content/url",
    status: "ended",
    startedAt: new Date("2026-07-10T12:00:00.000Z"),
    endedAt: new Date("2026-07-20T12:00:00.000Z"),
    ...overrides,
  };
}
