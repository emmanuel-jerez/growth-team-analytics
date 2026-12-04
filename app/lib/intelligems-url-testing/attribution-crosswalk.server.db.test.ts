import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../db";
import {
  channels,
  countries,
  dailyAttributionPerformance,
  intelligemsAttributionCrosswalk,
  products,
} from "../db/schema";
import {
  attributionCrosswalkRequestKey,
  AttributionCrosswalkValidationError,
  createAttributionCrosswalkDao,
  validateAttributionCrosswalkSourceRecord,
} from "./attribution-crosswalk.server";
import type { AttributionCrosswalkSourceRecordInput } from "./attribution-crosswalk.types";

const CAMPAIGN = "EYEGEL_META_USA_20990101";
const AD_GROUP = "DB CROSSWALK CONTROL_EGTE9901";
const OTHER_AD_GROUP = "DB CROSSWALK VARIANT_EGTE9902";
const LATEST_AD_GROUP = "DB CROSSWALK LATEST_EGTE9903";
const TAGS = [
  "maas_adg_db_crosswalk_exact",
  "maas_adg_db_crosswalk_inactive",
  "maas_adg_db_crosswalk_conflict",
  "maas_adg_db_crosswalk_historical",
  "maas_adg_db_crosswalk_reporting_conflict",
  "maas_adg_db_crosswalk_inactive_transition",
  "maas_adg_db_crosswalk_identity_transition",
  "maas_adg_db_crosswalk_out_of_order_transition",
  "maas_adg_db_crosswalk_authoritative_bound",
] as const;
const EFFECTIVE_AT = new Date("2100-01-01T00:00:00.000Z");
const OBSERVED_AT = new Date("2100-01-02T00:00:00.000Z");
const LATER_EFFECTIVE_AT = new Date("2100-01-03T00:00:00.000Z");
const LATER_OBSERVED_AT = new Date("2100-01-04T00:00:00.000Z");
const LATEST_EFFECTIVE_AT = new Date("2100-01-05T00:00:00.000Z");
const LATEST_OBSERVED_AT = new Date("2100-01-06T00:00:00.000Z");

beforeEach(async () => {
  await db
    .insert(channels)
    .values({ slug: "meta", displayName: "Meta" })
    .onConflictDoNothing();
  await db
    .insert(countries)
    .values({ code: "USA", displayName: "United States" })
    .onConflictDoNothing();
  await db
    .insert(products)
    .values({ slug: "eye_gel", displayName: "Eye Gel" })
    .onConflictDoNothing();
});

afterEach(async () => {
  await db
    .delete(intelligemsAttributionCrosswalk)
    .where(inArray(intelligemsAttributionCrosswalk.attributionTag, [...TAGS]));
  await db
    .delete(dailyAttributionPerformance)
    .where(eq(dailyAttributionPerformance.campaignName, CAMPAIGN));
});

describe("Attribution crosswalk DAO", () => {
  it("resolves one exact effective identity only after reporting validation", async () => {
    const dao = createAttributionCrosswalkDao(db);
    const input = sourceRecord({
      attributionTag: TAGS[0],
      sourceRecordId: "db-crosswalk-exact",
    });
    await dao.importSourceRecords([input]);
    await insertReportingFact(AD_GROUP);

    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[0],
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toMatchObject({
      status: "resolved",
      campaignName: CAMPAIGN,
      adGroupName: AD_GROUP,
      productSlug: "eye_gel",
      channelSlug: "meta",
      countryCode: "USA",
      sourceUpdatedAt: null,
    });
  });

  it("returns typed missing and inactive blocks", async () => {
    const dao = createAttributionCrosswalkDao(db);
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[1],
        sourceRecordId: "db-crosswalk-inactive",
        sourceStatus: "inactive",
      }),
    ]);

    await expect(
      dao.resolveAttributionTag({
        attributionTag: "maas_adg_db_crosswalk_missing",
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toEqual({
      status: "blocked",
      attributionTag: "maas_adg_db_crosswalk_missing",
      errorCode: "crosswalk_missing",
    });
    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[1],
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toEqual({
      status: "blocked",
      attributionTag: TAGS[1],
      errorCode: "crosswalk_inactive",
    });
  });

  it("fails closed when one effective tag has conflicting exact identities", async () => {
    const dao = createAttributionCrosswalkDao(db);
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[2],
        sourceRecordId: "db-crosswalk-conflict-a",
      }),
      sourceRecord({
        attributionTag: TAGS[2],
        adGroupName: OTHER_AD_GROUP,
        sourceRecordId: "db-crosswalk-conflict-b",
      }),
    ]);

    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[2],
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toEqual({
      status: "blocked",
      attributionTag: TAGS[2],
      errorCode: "crosswalk_conflict",
    });
  });

  it("preserves a verified row when a later snapshot omits it", async () => {
    const dao = createAttributionCrosswalkDao(db);
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[3],
        sourceRecordId: "db-crosswalk-historical",
      }),
    ]);
    await insertReportingFact(AD_GROUP);

    await dao.importSourceRecords([]);

    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[3],
        observedAt: new Date("2099-12-31T23:59:59.000Z"),
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      errorCode: "crosswalk_missing",
    });
    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[3],
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toMatchObject({
      status: "resolved",
      campaignName: CAMPAIGN,
      adGroupName: AD_GROUP,
    });
  });

  it("blocks a crosswalk identity absent from exact reporting facts", async () => {
    const dao = createAttributionCrosswalkDao(db);
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[4],
        sourceRecordId: "db-crosswalk-reporting-conflict",
      }),
    ]);

    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[4],
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toEqual({
      status: "blocked",
      attributionTag: TAGS[4],
      errorCode: "reporting_identity_conflict",
    });
  });

  it("closes the historical interval when an identity becomes inactive", async () => {
    const dao = createAttributionCrosswalkDao(db);
    const sourceRecordId = "db-crosswalk-inactive-transition";
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[5],
        sourceRecordId,
        sourceStatus: "active",
      }),
    ]);
    await insertReportingFact(AD_GROUP);
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[5],
        sourceRecordId,
        sourceStatus: "inactive",
        verifiedAt: LATER_EFFECTIVE_AT,
        effectiveFrom: LATER_EFFECTIVE_AT,
      }),
    ]);

    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[5],
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toMatchObject({
      status: "resolved",
      adGroupName: AD_GROUP,
    });
    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[5],
        observedAt: LATER_OBSERVED_AT,
      }),
    ).resolves.toEqual({
      status: "blocked",
      attributionTag: TAGS[5],
      errorCode: "crosswalk_inactive",
    });
  });

  it("preserves the old identity while resolving its effective replacement", async () => {
    const dao = createAttributionCrosswalkDao(db);
    const sourceRecordId = "db-crosswalk-identity-transition";
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[6],
        sourceRecordId,
      }),
    ]);
    await insertReportingFact(AD_GROUP);
    await insertReportingFact(OTHER_AD_GROUP);
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[6],
        adGroupName: OTHER_AD_GROUP,
        sourceRecordId,
        verifiedAt: LATER_EFFECTIVE_AT,
        effectiveFrom: LATER_EFFECTIVE_AT,
      }),
    ]);

    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[6],
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toMatchObject({
      status: "resolved",
      adGroupName: AD_GROUP,
    });
    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[6],
        observedAt: LATER_OBSERVED_AT,
      }),
    ).resolves.toMatchObject({
      status: "resolved",
      adGroupName: OTHER_AD_GROUP,
    });
  });

  it("shortens a finite prior interval for an out-of-order middle transition", async () => {
    const dao = createAttributionCrosswalkDao(db);
    const sourceRecordId = "db-crosswalk-out-of-order-transition";
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[7],
        sourceRecordId,
      }),
    ]);
    await insertReportingFact(AD_GROUP);
    await insertReportingFact(OTHER_AD_GROUP);
    await insertReportingFact(LATEST_AD_GROUP);

    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[7],
        adGroupName: LATEST_AD_GROUP,
        sourceRecordId,
        verifiedAt: LATEST_EFFECTIVE_AT,
        effectiveFrom: LATEST_EFFECTIVE_AT,
      }),
    ]);
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[7],
        adGroupName: OTHER_AD_GROUP,
        sourceRecordId,
        verifiedAt: LATER_EFFECTIVE_AT,
        effectiveFrom: LATER_EFFECTIVE_AT,
      }),
    ]);

    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[7],
        observedAt: OBSERVED_AT,
      }),
    ).resolves.toMatchObject({
      status: "resolved",
      adGroupName: AD_GROUP,
    });
    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[7],
        observedAt: LATER_OBSERVED_AT,
      }),
    ).resolves.toMatchObject({
      status: "resolved",
      adGroupName: OTHER_AD_GROUP,
    });
    await expect(
      dao.resolveAttributionTag({
        attributionTag: TAGS[7],
        observedAt: LATEST_OBSERVED_AT,
      }),
    ).resolves.toMatchObject({
      status: "resolved",
      adGroupName: LATEST_AD_GROUP,
    });

    const intervals = await db
      .select({
        effectiveFrom: intelligemsAttributionCrosswalk.effectiveFrom,
        effectiveTo: intelligemsAttributionCrosswalk.effectiveTo,
        effectiveToInferred:
          intelligemsAttributionCrosswalk.effectiveToInferred,
      })
      .from(intelligemsAttributionCrosswalk)
      .where(eq(intelligemsAttributionCrosswalk.attributionTag, TAGS[7]));
    expect(intervals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          effectiveFrom: EFFECTIVE_AT,
          effectiveTo: LATER_EFFECTIVE_AT,
          effectiveToInferred: true,
        }),
      ]),
    );
  });

  it("rejects a transition that overlaps a source-supplied finite bound", async () => {
    const dao = createAttributionCrosswalkDao(db);
    const sourceRecordId = "db-crosswalk-authoritative-bound";
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[8],
        sourceRecordId,
        effectiveTo: LATEST_EFFECTIVE_AT,
      }),
    ]);

    await expect(
      dao.importSourceRecords([
        sourceRecord({
          attributionTag: TAGS[8],
          adGroupName: OTHER_AD_GROUP,
          sourceRecordId,
          verifiedAt: LATER_EFFECTIVE_AT,
          effectiveFrom: LATER_EFFECTIVE_AT,
        }),
      ]),
    ).rejects.toThrowError(/overlaps authoritative bounds/u);

    await expect(
      db
        .select({
          effectiveTo: intelligemsAttributionCrosswalk.effectiveTo,
          effectiveToInferred:
            intelligemsAttributionCrosswalk.effectiveToInferred,
        })
        .from(intelligemsAttributionCrosswalk)
        .where(eq(intelligemsAttributionCrosswalk.attributionTag, TAGS[8])),
    ).resolves.toEqual([
      {
        effectiveTo: LATEST_EFFECTIVE_AT,
        effectiveToInferred: false,
      },
    ]);
  });

  it("resolves each request in a batch against its own observation instant", async () => {
    const dao = createAttributionCrosswalkDao(db);
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[0],
        sourceRecordId: "db-crosswalk-batch-exact",
      }),
      sourceRecord({
        attributionTag: TAGS[1],
        sourceRecordId: "db-crosswalk-batch-inactive",
        sourceStatus: "inactive",
      }),
      sourceRecord({
        attributionTag: TAGS[5],
        sourceRecordId: "db-crosswalk-batch-transition",
        sourceStatus: "active",
      }),
    ]);
    await insertReportingFact(AD_GROUP);
    // Closes TAGS[5]'s first interval, so the same tag resolves differently
    // depending on when it was observed. The batch filters intervals in
    // memory, so this is the case that would break if it drifted.
    await dao.importSourceRecords([
      sourceRecord({
        attributionTag: TAGS[5],
        sourceRecordId: "db-crosswalk-batch-transition",
        sourceStatus: "inactive",
        verifiedAt: LATER_EFFECTIVE_AT,
        effectiveFrom: LATER_EFFECTIVE_AT,
      }),
    ]);

    const requests = [
      { attributionTag: TAGS[0], observedAt: OBSERVED_AT },
      { attributionTag: TAGS[1], observedAt: OBSERVED_AT },
      { attributionTag: TAGS[5], observedAt: OBSERVED_AT },
      { attributionTag: TAGS[5], observedAt: LATER_OBSERVED_AT },
      {
        attributionTag: "maas_adg_db_crosswalk_missing",
        observedAt: OBSERVED_AT,
      },
      { attributionTag: "not-a-maas-tag", observedAt: OBSERVED_AT },
      // Repeated request: the batch must dedupe rather than double-resolve.
      { attributionTag: TAGS[0], observedAt: OBSERVED_AT },
    ];

    const batched = await dao.resolveAttributionTags(requests);

    // `resolveAttributionTag` delegates to this batch, so comparing the two
    // would only compare the batch with itself. The evidence that moving
    // interval selection out of the WHERE clause preserved behavior is the
    // absolute expectations below, plus the unchanged single-tag tests above
    // that now run through this path.
    expect(batched.size).toBe(6);
    expect(
      batched.get(
        attributionCrosswalkRequestKey({
          attributionTag: TAGS[0],
          observedAt: OBSERVED_AT,
        }),
      ),
    ).toMatchObject({ status: "resolved", adGroupName: AD_GROUP });
    expect(
      batched.get(
        attributionCrosswalkRequestKey({
          attributionTag: TAGS[1],
          observedAt: OBSERVED_AT,
        }),
      ),
    ).toEqual({
      status: "blocked",
      attributionTag: TAGS[1],
      errorCode: "crosswalk_inactive",
    });
    for (const tag of ["maas_adg_db_crosswalk_missing", "not-a-maas-tag"]) {
      expect(
        batched.get(
          attributionCrosswalkRequestKey({
            attributionTag: tag,
            observedAt: OBSERVED_AT,
          }),
        ),
      ).toEqual({
        status: "blocked",
        attributionTag: tag,
        errorCode: "crosswalk_missing",
      });
    }
    // The same tag at two instants straddling its transition: one interval
    // covers each, and the batch must not collapse them.
    expect(
      batched.get(
        attributionCrosswalkRequestKey({
          attributionTag: TAGS[5],
          observedAt: OBSERVED_AT,
        }),
      ),
    ).toMatchObject({ status: "resolved", adGroupName: AD_GROUP });
    expect(
      batched.get(
        attributionCrosswalkRequestKey({
          attributionTag: TAGS[5],
          observedAt: LATER_OBSERVED_AT,
        }),
      ),
    ).toEqual({
      status: "blocked",
      attributionTag: TAGS[5],
      errorCode: "crosswalk_inactive",
    });
  });

  it("refuses to overwrite one source record with another exact identity", async () => {
    const dao = createAttributionCrosswalkDao(db);
    const first = sourceRecord({
      attributionTag: TAGS[0],
      sourceRecordId: "db-crosswalk-immutable-source",
    });
    await dao.importSourceRecords([first]);

    await expect(
      dao.importSourceRecords([{ ...first, adGroupName: OTHER_AD_GROUP }]),
    ).rejects.toBeInstanceOf(AttributionCrosswalkValidationError);
  });
});

function sourceRecord(
  overrides: Partial<AttributionCrosswalkSourceRecordInput> = {},
): AttributionCrosswalkSourceRecordInput {
  return {
    attributionTag: TAGS[0],
    campaignName: CAMPAIGN,
    adGroupName: AD_GROUP,
    expectedProductSlug: "eye_gel",
    expectedChannelSlug: "meta",
    expectedCountryCode: "USA",
    sourceKind: "amazon_attribution_tag_registry",
    sourceRecordId: "db-crosswalk-source",
    sourceStatus: "unknown",
    sourceUpdatedAt: null,
    verifiedAt: EFFECTIVE_AT,
    effectiveFrom: EFFECTIVE_AT,
    ...overrides,
  };
}

async function insertReportingFact(adGroupName: string): Promise<void> {
  const identity = validateAttributionCrosswalkSourceRecord(
    sourceRecord({ adGroupName, sourceRecordId: `fact:${adGroupName}` }),
  );
  await db
    .insert(dailyAttributionPerformance)
    .values({
      date: "2100-01-01",
      campaignId: CAMPAIGN,
      adGroupId: adGroupName,
      canonicalAdGroupKey: identity.canonicalAdGroupKey,
      publisher: `db-crosswalk-${adGroupName}`,
      campaignName: CAMPAIGN,
      adGroupName,
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "eye_gel",
    })
    .onConflictDoNothing();
}
