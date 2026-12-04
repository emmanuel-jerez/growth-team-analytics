// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { buildMonthDescriptor } from "~/lib/months/months";
import {
  DateRangeFields,
  dateRangeStateForWindow,
  monthDescriptorOptions,
  readDateRangeSubmission,
} from "./DateRangeFields";
import type { DateRangeMonthOption } from "./DateRangeFields.types";

const MONTH_OPTIONS: ReadonlyArray<DateRangeMonthOption> = [
  {
    value: "2026-07",
    label: "July 2026",
    since: "2026-07-01",
    until: "2026-07-31",
  },
  {
    value: "2026-08",
    label: "August 2026",
    since: "2026-08-01",
    until: "2026-08-31",
  },
];

afterEach(() => {
  cleanup();
});

describe("DateRangeFields", () => {
  it("renders month mode with the resolved window in hidden from/to inputs", () => {
    render(
      <form>
        <DateRangeFields
          monthOptions={MONTH_OPTIONS}
          initialState={{
            range: "month",
            month: "2026-08",
            from: "2026-08-01",
            to: "2026-08-31",
          }}
        />
      </form>,
    );

    expect(selectValue("Range")).toBe("month");
    expect(selectValue("Month")).toBe("2026-08");
    expect(screen.queryByLabelText("From")).toBeNull();
    expect(screen.queryByLabelText("To")).toBeNull();
    expect(hiddenInputValue("from")).toBe("2026-08-01");
    expect(hiddenInputValue("to")).toBe("2026-08-31");
  });

  it("seeds the custom window from the selected month and hides the month select", () => {
    render(
      <form>
        <DateRangeFields
          monthOptions={MONTH_OPTIONS}
          initialState={{
            range: "month",
            month: "2026-07",
            from: "2026-07-01",
            to: "2026-07-31",
          }}
        />
      </form>,
    );

    fireEvent.change(screen.getByLabelText("Range"), {
      target: { value: "custom" },
    });

    expect(screen.queryByLabelText("Month")).toBeNull();
    expect(inputValue("From")).toBe("2026-07-01");
    expect(inputValue("To")).toBe("2026-07-31");
    expect(hiddenInputValue("month")).toBe("2026-07");
    expect(screen.getByLabelText("From")).toHaveProperty("required", true);
    expect(screen.getByLabelText("To")).toHaveProperty("required", true);
  });

  it("syncs the hidden month to the enclosing month when From changes", () => {
    render(
      <form>
        <DateRangeFields
          monthOptions={MONTH_OPTIONS}
          initialState={{
            range: "custom",
            month: "2026-07",
            from: "2026-07-01",
            to: "2026-08-31",
          }}
        />
      </form>,
    );

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-08-03" },
    });

    expect(hiddenInputValue("month")).toBe("2026-08");
  });

  it("renders no month or window fields for a leading range option", () => {
    render(
      <form>
        <DateRangeFields
          monthOptions={MONTH_OPTIONS}
          initialState={{
            range: "all",
            month: "2026-07",
            from: "2026-01-01",
            to: "2026-12-31",
          }}
          leadingRangeOptions={[{ value: "all", label: "All 2026" }]}
        />
      </form>,
    );

    expect(selectValue("Range")).toBe("all");
    expect(screen.queryByLabelText("Month")).toBeNull();
    expect(screen.queryByLabelText("From")).toBeNull();
    expect(screen.queryByLabelText("To")).toBeNull();
    expect(document.querySelectorAll("input")).toHaveLength(0);
  });

  it("applies custom field names to every submitted control", () => {
    render(
      <form>
        <DateRangeFields
          monthOptions={MONTH_OPTIONS}
          initialState={{
            range: "month",
            month: "2026-07",
            from: "2026-07-01",
            to: "2026-07-31",
          }}
          names={{
            range: "coverageRange",
            month: "coverageMonth",
            from: "coverageFrom",
            to: "coverageTo",
          }}
        />
      </form>,
    );

    expect(document.querySelector('select[name="coverageRange"]')).not.toBe(
      null,
    );
    expect(document.querySelector('select[name="coverageMonth"]')).not.toBe(
      null,
    );
    expect(hiddenInputValue("coverageFrom")).toBe("2026-07-01");
    expect(hiddenInputValue("coverageTo")).toBe("2026-07-31");
  });
});

describe("dateRangeStateForWindow", () => {
  it("opens in month mode when the window matches a month exactly", () => {
    expect(
      dateRangeStateForWindow(MONTH_OPTIONS, "2026-08-01", "2026-08-31"),
    ).toEqual({
      range: "month",
      month: "2026-08",
      from: "2026-08-01",
      to: "2026-08-31",
    });
  });

  it("opens in custom mode with the enclosing month otherwise", () => {
    expect(
      dateRangeStateForWindow(MONTH_OPTIONS, "2026-07-15", "2026-08-03"),
    ).toEqual({
      range: "custom",
      month: "2026-07",
      from: "2026-07-15",
      to: "2026-08-03",
    });
  });
});

describe("readDateRangeSubmission", () => {
  it("reads the four picker fields with custom names", () => {
    const formData = new FormData();
    formData.set("coverageRange", "month");
    formData.set("coverageMonth", "2026-08");
    formData.set("coverageFrom", "2026-08-01");
    formData.set("coverageTo", "2026-08-31");

    expect(
      readDateRangeSubmission(formData, {
        range: "coverageRange",
        month: "coverageMonth",
        from: "coverageFrom",
        to: "coverageTo",
      }),
    ).toEqual({
      range: "month",
      month: "2026-08",
      from: "2026-08-01",
      to: "2026-08-31",
    });
  });
});

describe("monthDescriptorOptions", () => {
  it("keeps bare month labels for a single-year list", () => {
    const options = monthDescriptorOptions([
      buildMonthDescriptor(2026, 6),
      buildMonthDescriptor(2026, 7),
    ]);
    expect(options.map((option) => option.label)).toEqual(["July", "August"]);
  });

  it("adds the year once the list spans several years", () => {
    const options = monthDescriptorOptions([
      buildMonthDescriptor(2026, 11),
      buildMonthDescriptor(2027, 0),
    ]);
    expect(options.map((option) => option.label)).toEqual([
      "December 2026",
      "January 2027",
    ]);
  });
});

function selectValue(label: string): string {
  const control = screen.getByLabelText(label);
  if (!(control instanceof HTMLSelectElement)) {
    throw new Error(`Expected ${label} to resolve to a select control.`);
  }
  return control.value;
}

function inputValue(label: string): string {
  const control = screen.getByLabelText(label);
  if (!(control instanceof HTMLInputElement)) {
    throw new Error(`Expected ${label} to resolve to an input control.`);
  }
  return control.value;
}

function hiddenInputValue(name: string): string {
  const control = document.querySelector(
    `input[type="hidden"][name="${name}"]`,
  );
  if (!(control instanceof HTMLInputElement)) {
    throw new Error(`Expected a hidden input named ${name}.`);
  }
  return control.value;
}
