import type {
  NewDestinationUrlMapping,
  NewMetaAdGroupUrlMapping,
} from "./db.types";
import { META_AD_GROUP_URL_MAPPING_ROWS } from "./meta-ad-group-url-mapping-seeds";

const BASE_DESTINATION_URL_MAPPING_ROWS: NewDestinationUrlMapping[] = [
  {
    destinationUrl: "https://amazon.beautyco.example/nc10",
    channelSlug: "meta",
    countryCode: "USA",
    productSlug: "neck_cream",
    label: "NC-10 / 4 Neck Cream",
  },
];

export const DESTINATION_URL_MAPPING_ROWS: NewDestinationUrlMapping[] =
  buildDestinationUrlMappingRows(
    BASE_DESTINATION_URL_MAPPING_ROWS,
    META_AD_GROUP_URL_MAPPING_ROWS,
  );

export function buildDestinationUrlMappingRows(
  baseRows: readonly NewDestinationUrlMapping[],
  adGroupRows: readonly NewMetaAdGroupUrlMapping[],
): NewDestinationUrlMapping[] {
  const rowsByUrl: Map<string, NewDestinationUrlMapping> = new Map();
  for (const row of baseRows) {
    rowsByUrl.set(row.destinationUrl, row);
  }

  for (const row of adGroupRows) {
    if (rowsByUrl.has(row.destinationUrl)) continue;
    rowsByUrl.set(row.destinationUrl, {
      destinationUrl: row.destinationUrl,
      channelSlug: row.channelSlug,
      countryCode: row.countryCode,
      productSlug: row.productSlug,
      label: row.label ?? row.adGroupName,
      notes: "Derived from Meta ad-group URL mapping seed.",
    });
  }

  return [...rowsByUrl.values()];
}
