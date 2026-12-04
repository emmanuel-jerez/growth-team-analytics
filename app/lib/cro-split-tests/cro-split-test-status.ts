import type { CroSplitTestStatus } from "./cro-split-test-validation.types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function croSplitTestStatusOptionsForDates(input: {
  startsOn: string;
  endsOn: string | null;
  today: string;
}): CroSplitTestStatus[] {
  const statuses: CroSplitTestStatus[] = ["draft", "archived"];
  if (!isCroSplitTestDateString(input.startsOn)) return statuses;

  if (input.startsOn <= input.today) {
    if (input.endsOn === null || input.endsOn > input.today) {
      statuses.push("active");
    }
    if (input.endsOn !== null && input.endsOn <= input.today) {
      statuses.push("completed");
    }
  }

  const orderedStatuses: CroSplitTestStatus[] = [
    "draft",
    "active",
    "completed",
    "archived",
  ];
  return orderedStatuses.filter((status) => statuses.includes(status));
}

export function isCroSplitTestDateString(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}
