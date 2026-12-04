import type { DestinationUrlMapping } from "~/lib/db/db.types";

export interface StatusFormsProps {
  mapping: DestinationUrlMapping | null;
  canMutate: boolean;
  isSubmitting: boolean;
}
