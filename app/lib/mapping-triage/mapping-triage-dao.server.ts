/**
 * The two mapping reads the triage assistant needs, kept apart from the
 * orchestration so the orchestration can be tested without a database.
 *
 * Both are deliberately the same reads the Meta URL-matched spend ingest makes
 * (`meta-url-matched-spend-dao.server.ts`): active destination URL mappings, and
 * every ad-group URL mapping. A proposal that reasoned from a different set than
 * the matcher uses could suggest a mapping that already exists, or miss one that
 * does.
 */

import { eq } from "drizzle-orm";

import type { Database } from "../db";
import type {
  DestinationUrlMapping,
  MetaAdGroupUrlMapping,
} from "../db/db.types";
import { destinationUrlMappings, metaAdGroupUrlMappings } from "../db/schema";

export interface MappingTriageMappings {
  mappings: DestinationUrlMapping[];
  adGroupMappings: MetaAdGroupUrlMapping[];
}

export interface MappingTriageDao {
  loadMappings: () => Promise<MappingTriageMappings>;
}

export function createMappingTriageDao(db: Database): MappingTriageDao {
  return {
    async loadMappings(): Promise<MappingTriageMappings> {
      const [mappings, adGroupMappings] = await Promise.all([
        db
          .select()
          .from(destinationUrlMappings)
          .where(eq(destinationUrlMappings.status, "active")),
        db.select().from(metaAdGroupUrlMappings),
      ]);
      return { mappings, adGroupMappings };
    },
  };
}
