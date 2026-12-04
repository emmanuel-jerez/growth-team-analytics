import type { IntelligemsAutomationReasonCode } from "./resolution-state.types";

export interface IntelligemsAutomationNotification {
  kind: "blocked" | "resolved";
  experienceId: string;
  experienceName: string;
  lifecycleStatus: string;
  reasonCode: IntelligemsAutomationReasonCode | null;
  reviewUrl: string;
}

export interface IntelligemsAutomationNotifier {
  notify(notification: IntelligemsAutomationNotification): Promise<void>;
}

interface CreateSlackNotifierInput {
  webhookUrl: string;
  fetchImpl?: typeof fetch;
}

const ALLOWED_SLACK_WEBHOOK_HOSTS: ReadonlySet<string> = new Set([
  "hooks.slack.com",
  "hooks.slack-gov.com",
]);

export function createSlackIntelligemsAutomationNotifier(
  input: CreateSlackNotifierInput,
): IntelligemsAutomationNotifier {
  const webhookUrl = validateSlackWebhookUrl(input.webhookUrl);
  const fetchImpl = input.fetchImpl ?? fetch;
  return {
    async notify(notification): Promise<void> {
      const response = await fetchImpl(webhookUrl, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(slackPayload(notification)),
      });
      if (!response.ok) {
        throw new Error(
          `Intelligems Slack notification failed with status ${response.status}.`,
        );
      }
    },
  };
}

export function validateIntelligemsReviewUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      "INTELLIGEMS_RECONCILIATION_REVIEW_URL must be a valid HTTPS URL.",
    );
  }
  if (parsed.protocol !== "https:") {
    throw new Error(
      "INTELLIGEMS_RECONCILIATION_REVIEW_URL must be a valid HTTPS URL.",
    );
  }
  parsed.hash = "";
  return parsed.toString();
}

function validateSlackWebhookUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      "INTELLIGEMS_RECONCILIATION_SLACK_WEBHOOK_URL must be a valid Slack HTTPS webhook URL.",
    );
  }
  if (
    parsed.protocol !== "https:" ||
    !ALLOWED_SLACK_WEBHOOK_HOSTS.has(parsed.hostname) ||
    !parsed.pathname.startsWith("/services/")
  ) {
    throw new Error(
      "INTELLIGEMS_RECONCILIATION_SLACK_WEBHOOK_URL must be a valid Slack HTTPS webhook URL.",
    );
  }
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function slackPayload(notification: IntelligemsAutomationNotification): {
  text: string;
  blocks: Array<{
    type: "section";
    text: { type: "mrkdwn"; text: string };
  }>;
} {
  const headline =
    notification.kind === "blocked"
      ? "Intelligems reconciliation blocked"
      : "Intelligems reconciliation block resolved";
  const reason =
    notification.reasonCode === null
      ? ""
      : `\n*Reason:* \`${notification.reasonCode}\``;
  const text = `${headline}: ${escapeSlackText(notification.experienceName)}`;
  return {
    text,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text:
            `*${headline}*\n*Test:* ${escapeSlackText(notification.experienceName)}` +
            `\n*Lifecycle:* ${escapeSlackText(notification.lifecycleStatus)}` +
            reason +
            `\n<${notification.reviewUrl}|Review Intelligems URL tests>`,
        },
      },
    ],
  };
}

function escapeSlackText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
