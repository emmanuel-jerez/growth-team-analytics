// @vitest-environment jsdom

import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";

import { IntelligemsUrlTestReviewView } from "./protected.intelligems-url-tests/components/IntelligemsUrlTestReviewView/IntelligemsUrlTestReviewView";
import { shouldRevalidateIntelligemsUrlTestsRoute } from "./protected.intelligems-url-tests.revalidation";
import {
  sampleComparison,
  sampleRollout,
} from "./protected.intelligems-url-tests.test-fixtures";
import type {
  IntelligemsUrlTestReviewActionData,
  IntelligemsUrlTestReviewLoaderData,
} from "./protected.intelligems-url-tests.types";

function renderRoute(
  overrides: Partial<IntelligemsUrlTestReviewLoaderData> = {},
  search = "",
): void {
  const loaderData: IntelligemsUrlTestReviewLoaderData = {
    comparison: sampleComparison(),
    rollout: sampleRollout(),
    canMutate: true,
    schemaWarning: null,
    ...overrides,
  };
  const router = createMemoryRouter(
    [
      {
        path: "/admin/intelligems-url-tests",
        element: <IntelligemsUrlTestReviewView loaderData={loaderData} />,
      },
    ],
    { initialEntries: [`/admin/intelligems-url-tests${search}`] },
  );

  render(<RouterProvider router={router} />);
}

function renderInteractiveRoute({
  loaderData,
  actionResponse,
}: {
  loaderData: IntelligemsUrlTestReviewLoaderData;
  actionResponse:
    | IntelligemsUrlTestReviewActionData
    | ((
        formData: FormData,
      ) =>
        | IntelligemsUrlTestReviewActionData
        | Promise<IntelligemsUrlTestReviewActionData>);
}): void {
  const router = createMemoryRouter(
    [
      {
        path: "/admin/intelligems-url-tests",
        action: async ({ request }) => {
          const formData = await request.formData();
          return typeof actionResponse === "function"
            ? actionResponse(formData)
            : actionResponse;
        },
        element: <IntelligemsUrlTestReviewView loaderData={loaderData} />,
      },
    ],
    { initialEntries: ["/admin/intelligems-url-tests"] },
  );

  render(<RouterProvider router={router} />);
}

function mutableLoaderData(): IntelligemsUrlTestReviewLoaderData {
  const rollout = sampleRollout();
  const rolloutReview = rollout.experiences[0];
  if (rolloutReview === undefined) {
    throw new Error("Expected a rollout review fixture.");
  }
  rolloutReview.disposition = {
    value: "default",
    reason: "Approved after operator review.",
    actorKind: "user",
    actorClerkUserId: "user-1",
    actorEmail: "admin@example.com",
    createdAt: new Date("2026-07-29T19:00:00.000Z"),
    historyCount: 2,
  };
  return {
    comparison: sampleComparison(),
    rollout,
    canMutate: true,
    schemaWarning: null,
  };
}

function previewActionData(): Extract<
  IntelligemsUrlTestReviewActionData,
  { status: "preview" }
> {
  return {
    status: "preview",
    preview: {
      experienceId: "exp-1",
      operation: "create",
      proposedTestName: "Summer LP test",
      targetTest: null,
      memberCount: 2,
      statusChange: { from: null, to: "active" },
      controlUrlChange: {
        from: null,
        to: "https://example.com/control",
      },
      memberUrlChanges: {
        added: ["https://example.com/control", "https://example.com/variant-a"],
        removed: [],
      },
      testFieldEffects: [
        {
          field: "name",
          label: "Name",
          from: null,
          to: "Summer LP test",
          changed: true,
        },
        {
          field: "status",
          label: "Status",
          from: null,
          to: "active",
          changed: true,
        },
      ],
      memberEffects: [
        {
          key: "added:https://example.com/control",
          label: "Control · https://example.com/control",
          change: "added",
          fields: [
            {
              field: "destinationUrl",
              label: "Destination URL",
              from: null,
              to: "https://example.com/control",
              changed: true,
            },
            {
              field: "splitPercentage",
              label: "Split percentage",
              from: null,
              to: "50.00",
              changed: true,
            },
          ],
        },
      ],
      warnings: ["Variant A: Review the destination query parameters."],
      fingerprint: "preview-fingerprint",
      finalActionLabel: "Create CRO test",
    },
  };
}

function updatePreviewActionData(): Extract<
  IntelligemsUrlTestReviewActionData,
  { status: "preview" }
> {
  const createPreview = previewActionData();
  return {
    status: "preview",
    preview: {
      ...createPreview.preview,
      operation: "update",
      targetTest: {
        id: "cro-test-1",
        name: "Summer LP test",
        version: 4,
      },
      statusChange: null,
      controlUrlChange: null,
      memberUrlChanges: { added: [], removed: [] },
      testFieldEffects: [
        {
          field: "startsOn",
          label: "Start date",
          from: "2026-05-25",
          to: "2026-06-01",
          changed: true,
        },
        {
          field: "status",
          label: "Status",
          from: "active",
          to: "active",
          changed: false,
        },
      ],
      memberEffects: [
        {
          key: "updated:https://example.com/control",
          label: "Control · https://example.com/control",
          change: "updated",
          fields: [
            {
              field: "destinationUrl",
              label: "Destination URL",
              from: "https://example.com/control",
              to: "https://example.com/control",
              changed: false,
            },
            {
              field: "amazonAttributionCampaignName",
              label: "Amazon Attribution campaign",
              from: "Old control campaign",
              to: "Current control campaign",
              changed: true,
            },
            {
              field: "splitPercentage",
              label: "Split percentage",
              from: "60.00",
              to: "50.00",
              changed: true,
            },
          ],
        },
      ],
      finalActionLabel: "Update CRO test",
    },
  };
}

afterEach(() => cleanup());

describe("IntelligemsUrlTestReviewView", () => {
  it("renders compact summaries before mounting selected experience details", async () => {
    renderRoute();

    expect(screen.getByText("Intelligems URL tests")).not.toBeNull();
    expect(screen.getByText("Summer LP test")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Review details" }).className,
    ).toContain("lg:self-center");
    expect(screen.queryByText("Variant A")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Reconcile with Meta" }),
    ).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );

    expect(screen.getAllByText("Variant A").length).toBeGreaterThan(1);
    expect(
      screen.getByText(
        "No active product URL mapping matches this Intelligems destination URL.",
      ),
    ).not.toBeNull();

    const createMappingLink = screen.getByRole("link", {
      name: "Create mapping",
    });
    expect(createMappingLink.getAttribute("href")).toContain(
      "/admin/url-mappings?mode=create",
    );
    expect(createMappingLink.getAttribute("href")).toContain("draftUrl=");

    expect(screen.queryByRole("link", { name: "Open CRO test" })).toBeNull();
  });

  it("renders ready rows without mismatch copy after expansion", async () => {
    const comparison = sampleComparison();
    const experience = comparison.experiences[0];
    const readyRow = experience?.rows[1];
    if (experience === undefined || readyRow === undefined) {
      throw new Error("Expected sample comparison to include a ready row.");
    }

    renderRoute({
      comparison: {
        experiences: [
          {
            ...experience,
            rows: [readyRow],
            mismatchReasons: [],
            suggestedActions: [],
          },
        ],
        rows: [readyRow],
        totals: {
          experienceCount: 1,
          rowCount: 1,
          mismatchedRowCount: 0,
          suggestedActionCount: 0,
        },
      },
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );

    expect(screen.getAllByText("Ready").length).toBeGreaterThan(1);
    expect(
      screen.getByText("Local mappings match the synced Intelligems row."),
    ).not.toBeNull();
  });

  it("keeps filter controls populated from the live URL", () => {
    // The loader payload carries no filter snapshot at all; the controls have
    // only the live URL to read from.
    renderRoute({}, "?q=neck+cream&status=needs_review");

    const searchInput = screen.getByPlaceholderText(
      "Search test, variant, URL, mapping, or reason",
    );
    if (!(searchInput instanceof HTMLInputElement)) {
      throw new Error("Expected search control to be an input.");
    }
    expect(searchInput.value).toBe("neck cream");

    const form = screen.getByRole("button", { name: "Filter" }).closest("form");
    if (form === null) {
      throw new Error("Expected filter button to be inside a form.");
    }
    expect(within(form).getByDisplayValue("Needs review")).not.toBeNull();
  });

  it("tracks a URL change that ran no loader", async () => {
    // The point of the revalidation guard: the loader does not re-run, so the
    // rendered rows and the filter controls have only the URL to follow. A
    // test that mounts fresh at each URL would pass without any of that
    // wiring, so this one navigates in place with the loader data pinned.
    const loaderData: IntelligemsUrlTestReviewLoaderData = {
      comparison: sampleComparison(),
      rollout: sampleRollout(),
      canMutate: true,
      schemaWarning: null,
    };
    let loaderRuns = 0;
    const router = createMemoryRouter(
      [
        {
          path: "/admin/intelligems-url-tests",
          loader: () => {
            loaderRuns += 1;
            return loaderData;
          },
          shouldRevalidate: shouldRevalidateIntelligemsUrlTestsRoute,
          element: <IntelligemsUrlTestReviewView loaderData={loaderData} />,
        },
      ],
      { initialEntries: ["/admin/intelligems-url-tests"] },
    );
    render(<RouterProvider router={router} />);

    // Wait on the rendered output, not the loader counter: a router with a
    // loader renders nothing until its initial load settles, and the counter
    // ticks when the loader is called rather than when the route commits.
    await waitFor(() => {
      expect(screen.getByText("Summer LP test")).not.toBeNull();
    });
    expect(loaderRuns).toBe(1);

    await act(async () => {
      await router.navigate(
        "/admin/intelligems-url-tests?q=no+such+experience",
      );
    });

    expect(loaderRuns).toBe(1);
    expect(screen.queryByText("Summer LP test")).toBeNull();
    expect(
      screen.getByText(
        "No synced Intelligems URL test rows match these filters.",
      ),
    ).not.toBeNull();
    const searchInput = screen.getByPlaceholderText(
      "Search test, variant, URL, mapping, or reason",
    );
    if (!(searchInput instanceof HTMLInputElement)) {
      throw new Error("Expected search control to be an input.");
    }
    // An input the operator has not typed into still reflects the URL, so the
    // controls and the rows agree without a loader run behind them.
    expect(searchInput.value).toBe("no such experience");
  });

  it("skips the loader when the real filter form submits", async () => {
    // The whole reason the shared guard takes an opt-in is that React Router
    // reports formMethod "GET" for a <Form method="get">, which its
    // bail-on-submission rule would otherwise treat as a mutation. Asserting
    // that through a hand-built args object would only restate the premise, so
    // this drives the actual form.
    const loaderData: IntelligemsUrlTestReviewLoaderData = {
      comparison: sampleComparison(),
      rollout: sampleRollout(),
      canMutate: true,
      schemaWarning: null,
    };
    let loaderRuns = 0;
    const router = createMemoryRouter(
      [
        {
          path: "/admin/intelligems-url-tests",
          loader: () => {
            loaderRuns += 1;
            return loaderData;
          },
          shouldRevalidate: shouldRevalidateIntelligemsUrlTestsRoute,
          element: <IntelligemsUrlTestReviewView loaderData={loaderData} />,
        },
      ],
      { initialEntries: ["/admin/intelligems-url-tests"] },
    );
    render(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(screen.getByText("Summer LP test")).not.toBeNull();
    });
    expect(loaderRuns).toBe(1);

    await userEvent.type(
      screen.getByPlaceholderText(
        "Search test, variant, URL, mapping, or reason",
      ),
      "no such experience",
    );
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));

    await waitFor(() => {
      expect(router.state.location.search).toContain("q=no+such+experience");
    });
    expect(loaderRuns).toBe(1);
    expect(screen.queryByText("Summer LP test")).toBeNull();
  });

  it("narrows the loaded comparison from the URL without a loader run", () => {
    const emptyState =
      "No synced Intelligems URL test rows match these filters.";
    renderRoute();
    expect(screen.getByText("Summer LP test")).not.toBeNull();
    expect(screen.queryByText(emptyState)).toBeNull();

    // Same loader data, different URL: the loader hands over every row and the
    // view is what applies `q`/`status`.
    cleanup();
    renderRoute({}, "?q=no+such+experience");
    expect(screen.queryByText("Summer LP test")).toBeNull();
    expect(screen.getByText(emptyState)).not.toBeNull();
  });

  it("previews and confirms an Intelligems-to-Meta reconciliation", async () => {
    const submittedIntents: string[] = [];
    renderInteractiveRoute({
      loaderData: mutableLoaderData(),
      actionResponse: (formData) => {
        const intent = String(formData.get("intent"));
        submittedIntents.push(intent);
        if (intent === "preview-reconciliation") return previewActionData();
        return {
          status: "success",
          operation: "create",
          testId: "cro-test-1",
          message: "CRO split test inferred from synced Intelligems data.",
          warnings: [],
        };
      },
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Reconcile with Meta" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          "Review the exact effect below. No CRO test changes have been saved yet.",
        ),
      ).not.toBeNull();
    });
    expect(screen.getByText("Summer LP test (new)")).not.toBeNull();
    expect(screen.getByText("2 added · 0 removed")).not.toBeNull();
    expect(screen.getByText("All CRO test fields after save")).not.toBeNull();
    expect(screen.getByText("All member fields after save")).not.toBeNull();
    expect(screen.getByText("None → Summer LP test")).not.toBeNull();
    expect(
      screen.getAllByText("Add:")[0]?.parentElement?.textContent,
    ).toContain("https://example.com/control");

    await userEvent.click(
      screen.getByRole("button", { name: "Create CRO test" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          "CRO split test inferred from synced Intelligems data.",
        ),
      ).not.toBeNull();
    });
    expect(submittedIntents).toEqual([
      "preview-reconciliation",
      "confirm-reconciliation",
    ]);
    expect(screen.queryByRole("link", { name: /Open CRO test/ })).toBeNull();
  });

  it("shows every non-URL update effect before confirmation", async () => {
    const submittedIntents: string[] = [];
    renderInteractiveRoute({
      loaderData: mutableLoaderData(),
      actionResponse: (formData) => {
        const intent = String(formData.get("intent"));
        submittedIntents.push(intent);
        if (intent === "preview-reconciliation") {
          return updatePreviewActionData();
        }
        return {
          status: "success",
          operation: "update",
          testId: "cro-test-1",
          message: "CRO split test updated from synced Intelligems data.",
          warnings: [],
        };
      },
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Reconcile with Meta" }),
    );

    await screen.findByRole("button", { name: "Update CRO test" });
    expect(screen.getByText("2026-05-25 → 2026-06-01")).not.toBeNull();
    expect(
      screen.getByText("Old control campaign → Current control campaign"),
    ).not.toBeNull();
    expect(screen.getByText("60.00 → 50.00")).not.toBeNull();
    expect(
      screen.getByText("Unchanged: https://example.com/control"),
    ).not.toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "Update CRO test" }),
    );
    await waitFor(() => {
      expect(
        screen.getByText(
          "CRO split test updated from synced Intelligems data.",
        ),
      ).not.toBeNull();
    });
    expect(submittedIntents).toEqual([
      "preview-reconciliation",
      "confirm-reconciliation",
    ]);
  });

  it("cancels a reconciliation preview without submitting confirmation", async () => {
    const submittedIntents: string[] = [];
    renderInteractiveRoute({
      loaderData: mutableLoaderData(),
      actionResponse: (formData) => {
        submittedIntents.push(String(formData.get("intent")));
        return previewActionData();
      },
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Reconcile with Meta" }),
    );
    await screen.findByRole("button", { name: "Create CRO test" });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.queryByRole("button", { name: "Create CRO test" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reconcile with Meta" }),
    ).not.toBeNull();
    expect(submittedIntents).toEqual(["preview-reconciliation"]);
  });

  it("shows a pending state while a reconciliation preview is loading", async () => {
    let releasePreview: () => void = () => {
      throw new Error("Preview resolver was not initialized.");
    };
    const previewGate = new Promise<void>((resolve) => {
      releasePreview = resolve;
    });
    renderInteractiveRoute({
      loaderData: mutableLoaderData(),
      actionResponse: async () => {
        await previewGate;
        return previewActionData();
      },
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Reconcile with Meta" }),
    );
    const pendingButton = await screen.findByRole("button", {
      name: "Preparing preview...",
    });
    if (!(pendingButton instanceof HTMLButtonElement)) {
      throw new Error("Expected preview trigger to be a button.");
    }
    expect(pendingButton.disabled).toBe(true);

    releasePreview();
    await screen.findByRole("button", { name: "Create CRO test" });
  });

  it("surfaces a stale-preview conflict after confirmation", async () => {
    renderInteractiveRoute({
      loaderData: mutableLoaderData(),
      actionResponse: (formData) =>
        formData.get("intent") === "preview-reconciliation"
          ? previewActionData()
          : {
              status: "conflict",
              message:
                "The reconciliation preview is stale. Refresh the preview before confirming.",
            },
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Reconcile with Meta" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Create CRO test" }),
    );

    expect(
      await screen.findByText(
        "The reconciliation preview is stale. Refresh the preview before confirming.",
      ),
    ).not.toBeNull();
  });

  it("keeps reconciliation unavailable without mutation permission", async () => {
    renderRoute({ canMutate: false });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );
    const reconcileButton = screen.getByRole("button", {
      name: "Reconcile with Meta",
    });
    if (!(reconcileButton instanceof HTMLButtonElement)) {
      throw new Error("Expected reconciliation trigger to be a button.");
    }
    expect(reconcileButton.disabled).toBe(true);
  });

  it("surfaces preview validation failures without showing confirmation", async () => {
    renderInteractiveRoute({
      loaderData: mutableLoaderData(),
      actionResponse: {
        status: "invalid",
        errors: ["The generated CRO split-test draft failed validation."],
      },
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Reconcile with Meta" }),
    );

    expect(
      await screen.findByText(
        "The generated CRO split-test draft failed validation.",
      ),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "Create CRO test" }),
    ).toBeNull();
  });

  it("renders rollout evidence and submits a confirmed disposition override", async () => {
    const rollout = sampleRollout();
    const rolloutReview = rollout.experiences[0];
    if (rolloutReview === undefined) {
      throw new Error("Expected a rollout review fixture.");
    }
    rolloutReview.latestAttempt = {
      result: "blocked",
      reasonCode: "missing_live_evidence",
      lastObservedAt: new Date("2026-07-29T18:30:00.000Z"),
      occurrenceCount: 3,
      notificationStatus: "sent",
    };
    const loaderData: IntelligemsUrlTestReviewLoaderData = {
      comparison: sampleComparison(),
      rollout,
      canMutate: true,
      schemaWarning: null,
    };
    renderInteractiveRoute({
      loaderData,
      actionResponse: {
        status: "disposition_updated",
        experienceId: "exp-1",
        message: "Disposition reset to default.",
      },
    });

    expect(
      screen.getByText("July 2026 automatic rollout dry-run"),
    ).not.toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );

    expect(
      screen.getByText("Automatic reconciliation evidence"),
    ).not.toBeNull();
    expect(screen.getByText("Alert delivery")).not.toBeNull();
    expect(screen.getByText("Sent · 3 occurrences")).not.toBeNull();
    expect(screen.getByText("excluded_non_attribution")).not.toBeNull();
    expect(
      screen.getAllByText(/NECKCREAM_META_USA_20260601/).length,
    ).toBeGreaterThan(0);
    const reconcileButton = screen.getByRole("button", {
      name: "Reconcile with Meta",
    });
    if (!(reconcileButton instanceof HTMLButtonElement)) {
      throw new Error("Expected the reconciliation control to be a button.");
    }
    expect(reconcileButton.disabled).toBe(true);
    expect(
      screen.getByText(
        "Reset the explicit disposition to default before reconciling.",
      ),
    ).not.toBeNull();

    await userEvent.type(
      screen.getByLabelText("Override reason"),
      "Approved for Amazon Attribution after operator review.",
    );
    await userEvent.click(
      screen.getByLabelText(
        /Confirm that the next enabled reconciliation cycle/u,
      ),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Reset to default" }),
    );

    await waitFor(() => {
      expect(screen.getByText("Disposition reset to default.")).not.toBeNull();
    });
  });
});

describe("IntelligemsUrlTestReviewView action banner dismissal", () => {
  // AutoDismissNotice is the only thing on this route that renders
  // role="status", so its presence is what decides whether a banner will
  // self-dismiss. The countdown itself is covered by the AutoDismissNotice and
  // AdminActionBanner render tests.
  async function reconcileWith(warnings: string[]): Promise<void> {
    renderInteractiveRoute({
      loaderData: mutableLoaderData(),
      actionResponse: (formData) =>
        formData.get("intent") === "preview-reconciliation"
          ? previewActionData()
          : {
              status: "success",
              operation: "create",
              testId: "cro-1",
              message: "Created CRO test Summer LP test.",
              warnings,
            },
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Review details" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Reconcile with Meta" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Create CRO test" }),
    );
    await screen.findByText("Created CRO test Summer LP test.");
  }

  it("hands a clean reconciliation success to the dismissal countdown", async () => {
    await reconcileWith([]);

    expect(screen.getByRole("status").textContent).toContain(
      "Created CRO test Summer LP test.",
    );
  });

  it("keeps a reconciliation success that carries warnings", async () => {
    await reconcileWith(["Meta ad group mapping is still missing."]);

    // The warning list is the part worth reading, so this banner must never
    // reach the countdown.
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      screen.getByText("Meta ad group mapping is still missing."),
    ).not.toBeNull();
  });
});
