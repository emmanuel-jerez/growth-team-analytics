import { describe, expect, it } from "vitest";
import {
  naturalKey,
  parseCsvRecords,
  transformNorthbeamCsv,
} from "./northbeam-transform.server";
import type { NorthbeamAttributionOptions } from "./northbeam-client.types";

const ATTRIBUTION: NorthbeamAttributionOptions = {
  model: "northbeam_custom",
  windowDays: 7,
  accountingMode: "accrual",
};

const HEADER =
  "date,campaign_name,campaign_id,adset_name,adset_id,ad_name,ad_id,kind,platform,status,accounting_mode,attribution_model,attribution_window,spend,attributed_rev,transactions,visits,imprs";

function csv(...rows: string[]): string {
  return [HEADER, ...rows].join("\n");
}

const FB_ROW =
  "2026-08-11,Neck Cream TOF,120234439586250329,US Broad,120242888885470329,NC Video 12,120242888885620329,,fb,Active,Accrual performance,Clicks only,7,48.94,12.265555555555554,0.1111111111111111,31,1593";

describe("transformNorthbeamCsv", () => {
  it("maps a Facebook ad row onto the fact-row shape", () => {
    const { rows } = transformNorthbeamCsv([csv(FB_ROW)], ATTRIBUTION);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      date: "2026-08-11",
      platform: "fb",
      campaignId: "120234439586250329",
      campaignName: "Neck Cream TOF",
      adSetId: "120242888885470329",
      adSetName: "US Broad",
      adId: "120242888885620329",
      adName: "NC Video 12",
      kind: "",
      status: "Active",
      attributionModel: "northbeam_custom",
      attributionWindowDays: 7,
      accountingMode: "accrual",
      spend: "48.94",
      attributedRevenue: "12.265555555555554",
      transactions: "0.1111111111111111",
      visits: "31",
      impressions: "1593",
    });
  });

  it("keeps fractional transactions and full revenue precision as strings", () => {
    const { rows } = transformNorthbeamCsv([csv(FB_ROW)], ATTRIBUTION);

    // Multi-touch attribution splits a conversion across touchpoints, so a
    // real row can report a fraction of a transaction. Rounding here would
    // erase every conversion on low-volume ads.
    expect(rows[0]?.transactions).toBe("0.1111111111111111");
    expect(rows[0]?.attributedRevenue).toBe("12.265555555555554");
  });

  it("keeps count-shaped metrics fractional too", () => {
    // Impressions are attributed the same fractional way. This value is a
    // real one from a live export; rounding it discarded attributed volume.
    const row = FB_ROW.replace(",31,1593", ",31,156922.70833333337");

    const { rows } = transformNorthbeamCsv([csv(row)], ATTRIBUTION);

    expect(rows[0]?.impressions).toBe("156922.70833333337");
  });

  it("records the requested attribution tuple, not the display names echoed back", () => {
    const { rows } = transformNorthbeamCsv([csv(FB_ROW)], ATTRIBUTION);

    expect(rows[0]?.attributionModel).toBe("northbeam_custom");
    expect(rows[0]?.accountingMode).toBe("accrual");
  });

  it("parses quoted fields containing commas and embedded JSON blobs", () => {
    const row =
      '2026-08-11,"(US) - Abandon Cart, Belly",flow,flow,flow,(no name),,utm,"{""medium"":""sms"",""source"":""postscript""}",,Accrual performance,Clicks only,7,0,4.5,0.25,3,0';

    const { rows } = transformNorthbeamCsv([csv(row)], ATTRIBUTION);

    expect(rows[0]?.campaignName).toBe("(US) - Abandon Cart, Belly");
    expect(rows[0]?.platform).toBe('{"medium":"sms","source":"postscript"}');
  });

  it("treats empty metric cells as null rather than zero", () => {
    const row =
      "2026-08-11,Camp,c1,Set,s1,Ad,a1,,fb,Active,Accrual performance,Clicks only,7,,,,,";

    const { rows } = transformNorthbeamCsv([csv(row)], ATTRIBUTION);

    expect(rows[0]?.spend).toBeNull();
    expect(rows[0]?.attributedRevenue).toBeNull();
    expect(rows[0]?.visits).toBeNull();
    expect(rows[0]?.impressions).toBeNull();
  });

  it("keeps non-ad rows with an empty ad id distinct by campaign and ad set", () => {
    const first =
      "2026-08-11,Klaviyo Welcome,flow-a,Email,set-a,(no name),,utm,klaviyo,,Accrual performance,Clicks only,7,0,10,1,5,0";
    const second =
      "2026-08-11,Postscript Winback,flow-b,SMS,set-b,(no name),,utm,klaviyo,,Accrual performance,Clicks only,7,0,20,2,7,0";

    const { rows, duplicatesCollapsed } = transformNorthbeamCsv(
      [csv(first, second)],
      ATTRIBUTION,
    );

    expect(rows).toHaveLength(2);
    expect(duplicatesCollapsed).toBe(0);
  });

  it("merges rows across CSV shards and counts collapsed duplicates", () => {
    const { rows, duplicatesCollapsed } = transformNorthbeamCsv(
      [csv(FB_ROW), csv(FB_ROW)],
      ATTRIBUTION,
    );

    expect(rows).toHaveLength(1);
    expect(duplicatesCollapsed).toBe(1);
  });

  it("fails when a metric column is missing rather than nulling it", () => {
    const headerWithoutRevenue = HEADER.replace(",attributed_rev", "");
    const row = FB_ROW.replace(",12.265555555555554", "");

    expect(() =>
      transformNorthbeamCsv(
        [[headerWithoutRevenue, row].join("\n")],
        ATTRIBUTION,
      ),
    ).toThrow(/missing expected column\(s\): attributed_rev/);
  });

  it("fails when the export reports a different attribution window than requested", () => {
    const row = FB_ROW.replace(",Clicks only,7,", ",Clicks only,30,");

    expect(() => transformNorthbeamCsv([csv(row)], ATTRIBUTION)).toThrow(
      /reports attribution window "30" but the export requested 7/,
    );
  });

  it("fails when one export mixes attribution settings", () => {
    const other = FB_ROW.replace(
      ",Accrual performance,Clicks only,7,",
      ",Cash performance,Clicks only,7,",
    );

    expect(() =>
      transformNorthbeamCsv([csv(FB_ROW, other)], ATTRIBUTION),
    ).toThrow(/mixes attribution settings/);
  });

  it("fails on an unparseable date", () => {
    const row = FB_ROW.replace("2026-08-11", "August 11 2026");

    expect(() => transformNorthbeamCsv([csv(row)], ATTRIBUTION)).toThrow(
      /unparseable date/,
    );
  });

  it("fails on a non-numeric metric value", () => {
    const row = FB_ROW.replace(",48.94,", ",n/a,");

    expect(() => transformNorthbeamCsv([csv(row)], ATTRIBUTION)).toThrow(
      /non-numeric value "n\/a"/,
    );
  });

  it("ignores trailing blank lines", () => {
    const { rows } = transformNorthbeamCsv([`${csv(FB_ROW)}\n\n`], ATTRIBUTION);

    expect(rows).toHaveLength(1);
  });
});

describe("naturalKey", () => {
  it("mirrors the fact table primary key", () => {
    const { rows } = transformNorthbeamCsv([csv(FB_ROW)], ATTRIBUTION);
    const row = rows[0];
    if (row === undefined) throw new Error("expected a row");

    expect(naturalKey(row)).toBe(
      [
        "2026-08-11",
        "fb",
        "120234439586250329",
        "120242888885470329",
        "120242888885620329",
        "northbeam_custom",
        "7",
        "accrual",
      ].join("\u0000"),
    );
  });
});

describe("parseCsvRecords", () => {
  it("round-trips escaped quotes", () => {
    expect(parseCsvRecords('a,"say ""hi""",c')).toEqual([
      ["a", 'say "hi"', "c"],
    ]);
  });

  it("handles CRLF line endings", () => {
    expect(parseCsvRecords("a,b\r\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("rejects an unterminated quoted field", () => {
    expect(() => parseCsvRecords('a,"unterminated')).toThrow(
      /unterminated quoted field/,
    );
  });
});
