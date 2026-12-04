import { z } from "zod";

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, "must use YYYY-MM-DD");
const nullableMetricSchema = z.number().finite().nullable();

export const dailySummaryInputSchema = z.object({
  since: isoDateSchema.describe("Inclusive UTC calendar date (YYYY-MM-DD)."),
  until: isoDateSchema.describe(
    "Inclusive UTC calendar date (YYYY-MM-DD), no more than 92 days after since.",
  ),
});

export const attributionGridInputSchema = dailySummaryInputSchema.extend({
  channel: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe("Optional canonical channel slug, such as meta or tiktok."),
  country: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .optional()
    .describe("Optional canonical country code, such as USA or CAN."),
  product: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe("Optional canonical product slug, such as neck_cream."),
});

export const channelTargetsInputSchema = z.object({
  channel: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe("Optional canonical channel slug."),
  country: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .optional()
    .describe("Optional canonical country code."),
  product: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe(
      "Optional canonical product slug; requires channel and country and resolves the effective fallback.",
    ),
  date: isoDateSchema
    .optional()
    .describe("Effective UTC date (YYYY-MM-DD); defaults to today."),
});

export const ingestHealthInputSchema = z.object({
  days: z
    .number()
    .int()
    .min(1)
    .max(30)
    .optional()
    .describe("Inclusive lookback in days; defaults to 7 and is capped at 30."),
});

/**
 * Tri-state metric availability from
 * `app/lib/attribution/daily-spend-reconciliation.types.ts`: `reported` is a
 * recorded value, `resolved` is derived from in-scope spend facts, and
 * `unknown` means the metric is null and must stay hidden rather than read as 0.
 */
const metricAvailabilitySchema = z.enum(["reported", "resolved", "unknown"]);

const dailySummaryDataSchema = z.object({
  since: isoDateSchema,
  until: isoDateSchema,
  currency: z.literal("USD"),
  spendScope: z.object({
    label: z.string(),
    pairs: z.array(
      z.object({ channelSlug: z.string(), countryCode: z.string() }),
    ),
  }),
  days: z
    .array(
      z.object({
        date: isoDateSchema,
        totalAdSpend: nullableMetricSchema,
        totalAdSpendAvailability: metricAvailabilitySchema,
        totalAmazonRevenue: nullableMetricSchema,
        mer: nullableMetricSchema,
        merAvailability: metricAvailabilitySchema,
        contributionMargin: nullableMetricSchema,
        notes: z.string().nullable(),
        isPending: z.boolean(),
      }),
    )
    .max(92),
  totals: z.object({
    totalAdSpend: nullableMetricSchema,
    totalAmazonRevenue: nullableMetricSchema,
    contributionMargin: nullableMetricSchema,
    mer: nullableMetricSchema,
    amazonRevenueWithResolvedSpend: nullableMetricSchema,
    spendCoveredDays: z.number().int().min(0),
  }),
});

const attributionGridDataSchema = z.object({
  since: isoDateSchema,
  until: isoDateSchema,
  currency: z.literal("USD"),
  cells: z
    .array(
      z.object({
        channelSlug: z.string(),
        countryCode: z.string(),
        productSlug: z.string(),
        adSpend: nullableMetricSchema,
        revenueWithBrb: z.number().finite(),
        clickThroughs: z.number().finite(),
        purchases: z.number().finite(),
        roas: nullableMetricSchema,
      }),
    )
    .max(200),
  truncated: z.boolean(),
});

const channelTargetRowSchema = z.object({
  channelSlug: z.string(),
  countryCode: z.string(),
  productSlug: z.string().nullable(),
  effectiveFrom: isoDateSchema,
  roasTarget: z.number().finite(),
  notes: z.string().nullable(),
});

const channelTargetsDataSchema = z.object({
  asOfDate: isoDateSchema,
  targets: z.array(channelTargetRowSchema).max(1_000),
  resolved: z
    .object({
      channelSlug: z.string(),
      countryCode: z.string(),
      productSlug: z.string(),
      roasTarget: z.number().finite(),
      effectiveFrom: isoDateSchema,
      matchedProductSlug: z.string().nullable(),
    })
    .nullable(),
});

const ingestRunSchema = z.object({
  source: z.string(),
  status: z.string(),
  windowStart: isoDateSchema,
  windowEnd: isoDateSchema,
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  rowsWritten: z.number().int(),
  errorMessage: z.string().nullable(),
});

const ingestHealthDataSchema = z.object({
  lookbackDays: z.number().int().min(1).max(30),
  latestRunsBySource: z.array(ingestRunSchema).max(100),
  problemRuns: z.array(ingestRunSchema).max(50),
  metaToken: z.object({
    status: z.enum(["valid", "manual_rotation_required", "unavailable"]),
    expiresInSeconds: z.number().finite().nullable(),
  }),
  metaUrlSpendCoverage: z.object({
    asOf: z.string().datetime().nullable(),
    byMatchStatus: z
      .array(
        z.object({
          matchStatus: z.string(),
          rows: z.number().finite(),
          adSpend: z.number().finite(),
        }),
      )
      .max(100),
  }),
});

export const dailySummaryOutputSchema = z.object({
  summary: z.string(),
  data: dailySummaryDataSchema,
});

export const attributionGridOutputSchema = z.object({
  summary: z.string(),
  data: attributionGridDataSchema,
});

export const channelTargetsOutputSchema = z.object({
  summary: z.string(),
  data: channelTargetsDataSchema,
});

export const ingestHealthOutputSchema = z.object({
  summary: z.string(),
  data: ingestHealthDataSchema,
});

export type DailySummaryData = z.infer<typeof dailySummaryDataSchema>;
export type AttributionGridData = z.infer<typeof attributionGridDataSchema>;
export type ChannelTargetsData = z.infer<typeof channelTargetsDataSchema>;
export type IngestHealthData = z.infer<typeof ingestHealthDataSchema>;
