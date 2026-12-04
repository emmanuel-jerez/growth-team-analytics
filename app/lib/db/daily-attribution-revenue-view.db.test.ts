import { neon } from "@neondatabase/serverless";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

const TEST_KEY_PREFIX = "DB_TEST_DAILY_ATTRIBUTION_REVENUE";

const viewRowsSchema = z.array(
  z.object({
    attributed_sales: z.string().nullable(),
    brb_bonus_amount: z.string().nullable(),
    revenue_with_brb: z.string(),
  }),
);

type ViewRow = z.infer<typeof viewRowsSchema>[number];

function requireDatabaseUrl(): string {
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for database integration tests");
  }
  return databaseUrl;
}

const query = neon(requireDatabaseUrl());

async function deleteTestRows(): Promise<void> {
  await query`
    DELETE FROM daily_attribution_performance
    WHERE canonical_ad_group_key LIKE ${`${TEST_KEY_PREFIX}%`}
  `;
}

async function selectViewRow(input: {
  attributedSales: string | null;
  brbBonusAmount: string | null;
  suffix: string;
}): Promise<ViewRow> {
  const canonicalAdGroupKey = `${TEST_KEY_PREFIX}_${input.suffix}`;

  await query`
    INSERT INTO daily_attribution_performance (
      date,
      campaign_id,
      ad_group_id,
      canonical_ad_group_key,
      publisher,
      campaign_name,
      ad_group_name,
      attributed_sales,
      brb_bonus_amount
    )
    VALUES (
      '2026-01-01',
      ${`campaign-${input.suffix}`},
      ${`ad-group-${input.suffix}`},
      ${canonicalAdGroupKey},
      'Meta',
      'Database Harness Campaign',
      'Database Harness Ad Group',
      ${input.attributedSales},
      ${input.brbBonusAmount}
    )
    ON CONFLICT (date, canonical_ad_group_key, publisher)
    DO UPDATE SET
      attributed_sales = EXCLUDED.attributed_sales,
      brb_bonus_amount = EXCLUDED.brb_bonus_amount
  `;

  const rows = viewRowsSchema.parse(
    await query`
      SELECT
        attributed_sales,
        brb_bonus_amount,
        TO_CHAR(revenue_with_brb, 'FM999999999990.00') AS revenue_with_brb
      FROM daily_attribution_revenue
      WHERE date = '2026-01-01'
        AND canonical_ad_group_key = ${canonicalAdGroupKey}
        AND publisher = 'Meta'
    `,
  );

  const row = rows[0];
  if (row === undefined) {
    throw new Error("daily_attribution_revenue did not return the seeded row");
  }

  return row;
}

afterEach(async () => {
  await deleteTestRows();
});

describe("daily_attribution_revenue view", () => {
  it("sums attributed_sales + brb when both are present", async () => {
    const row = await selectViewRow({
      attributedSales: "100.00",
      brbBonusAmount: "3.92",
      suffix: "BOTH",
    });

    expect(row.revenue_with_brb).toBe("103.92");
  });

  it("treats NULL brb as 0 so a real sale remains in ROAS revenue", async () => {
    const row = await selectViewRow({
      attributedSales: "100.00",
      brbBonusAmount: null,
      suffix: "SALE_ONLY",
    });

    expect(row.revenue_with_brb).toBe("100.00");
  });

  it("treats NULL attributed_sales as 0 so a bonus row still contributes", async () => {
    const row = await selectViewRow({
      attributedSales: null,
      brbBonusAmount: "3.92",
      suffix: "BONUS_ONLY",
    });

    expect(row.revenue_with_brb).toBe("3.92");
  });

  it("returns 0 when both revenue inputs are NULL", async () => {
    const row = await selectViewRow({
      attributedSales: null,
      brbBonusAmount: null,
      suffix: "EMPTY",
    });

    expect(row.revenue_with_brb).toBe("0.00");
  });
});
