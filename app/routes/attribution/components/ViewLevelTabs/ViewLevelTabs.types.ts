import type { AttributionLevel } from "~/lib/attribution/attribution-funnel.types";

export type AttributionViewLevel = AttributionLevel | "products";

export interface ViewLevelTabsProps {
  level: AttributionViewLevel;
  onChange: (next: string | number | null) => void;
}
