import { describe, expect, it, vi } from "vitest";

import {
  createSlackIntelligemsAutomationNotifier,
  validateIntelligemsReviewUrl,
} from "./notification.server";

describe("Slack Intelligems automation notifications", () => {
  it("sends a sanitized block with the configured review link", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("ok", { status: 200 }));
    const notifier = createSlackIntelligemsAutomationNotifier({
      webhookUrl:
        "https://hooks.slack.com/services/test-workspace/test-channel/test-secret?leak=yes",
      fetchImpl: fetchMock,
    });

    await notifier.notify({
      kind: "blocked",
      experienceId: "experience-secret-id",
      experienceName: "Eye <Gel> & test",
      lifecycleStatus: "started",
      reasonCode: "missing_reporting_identity",
      reviewUrl: "https://analytics.example.com/admin/intelligems-url-tests",
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const call = fetchMock.mock.calls[0];
    const requestUrl = call?.[0];
    const requestInit = call?.[1];
    expect(requestUrl).toBe(
      "https://hooks.slack.com/services/test-workspace/test-channel/test-secret",
    );
    const payload: unknown =
      typeof requestInit?.body === "string"
        ? JSON.parse(requestInit.body)
        : null;
    expect(payload).toMatchObject({
      text: "Intelligems reconciliation blocked: Eye &lt;Gel&gt; &amp; test",
      blocks: [
        {
          text: {
            text: expect.stringContaining("Eye &lt;Gel&gt; &amp; test"),
          },
        },
      ],
    });
    expect(JSON.stringify(payload)).not.toContain("experience-secret-id");
    expect(JSON.stringify(payload)).not.toContain("maas_adg");
  });

  it("rejects non-Slack and non-HTTPS configuration", () => {
    expect(() =>
      createSlackIntelligemsAutomationNotifier({
        webhookUrl: "https://example.com/services/a/b/c",
      }),
    ).toThrow(/Slack HTTPS webhook URL/);
    expect(() =>
      createSlackIntelligemsAutomationNotifier({
        webhookUrl: "http://hooks.slack.com/services/a/b/c",
      }),
    ).toThrow(/Slack HTTPS webhook URL/);
    expect(() =>
      validateIntelligemsReviewUrl("http://analytics.example.com/review"),
    ).toThrow(/valid HTTPS URL/);
  });

  it("surfaces delivery failures without exposing response content", async () => {
    const notifier = createSlackIntelligemsAutomationNotifier({
      webhookUrl: "https://hooks.slack.com/services/a/b/c",
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("secret response", { status: 503 })),
    });

    await expect(
      notifier.notify({
        kind: "resolved",
        experienceId: "experience-1",
        experienceName: "Resolved test",
        lifecycleStatus: "ended",
        reasonCode: null,
        reviewUrl: "https://analytics.example.com/review",
      }),
    ).rejects.toThrow("status 503");
  });
});
