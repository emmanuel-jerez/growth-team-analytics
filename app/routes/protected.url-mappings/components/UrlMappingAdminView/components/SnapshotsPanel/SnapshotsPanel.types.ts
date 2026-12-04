import type { DestinationUrlMapping } from "~/lib/db/db.types";

import type { UrlMappingAdminLoaderData } from "../../../../../protected.url-mappings.types";

export interface SnapshotsPanelProps {
  mapping: DestinationUrlMapping | null;
  snapshots: UrlMappingAdminLoaderData["snapshots"];
  isSubmitting: boolean;
  canMutate: boolean;
}

export interface SnapshotRestoreFormProps {
  mapping: DestinationUrlMapping;
  snapshotId: string;
  canMutate: boolean;
  isSubmitting: boolean;
}
