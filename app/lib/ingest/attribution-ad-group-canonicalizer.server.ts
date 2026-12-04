import type { CanonicalAttributionAdGroupIdentity } from "./attribution-ad-group-canonicalizer.types";

const TRACKING_SUFFIX_RE: RegExp = /^(?:\d{3,}|[A-Z]{2,}\d{3,})$/;

export function canonicalizeAttributionAdGroup(
  campaignName: string,
  adGroupName: string,
): CanonicalAttributionAdGroupIdentity {
  const canonicalCampaignName: string = normalizeNameToken(campaignName);
  const rawAdGroupName: string = adGroupName.trim();
  const canonicalBaseName: string = canonicalizeAdGroupBase(rawAdGroupName);

  return {
    rawAdGroupName,
    canonicalBaseName,
    canonicalAdGroupKey: `${canonicalCampaignName}|${canonicalBaseName}`,
  };
}

function canonicalizeAdGroupBase(adGroupName: string): string {
  const parts: string[] = adGroupName
    .split("_")
    .map((part: string): string => normalizeNameToken(part))
    .filter((part: string): boolean => part.length > 0);

  if (parts.length === 0) return "(UNNAMED)";

  const lastPart: string | undefined = parts[parts.length - 1];
  if (lastPart !== undefined && TRACKING_SUFFIX_RE.test(lastPart)) {
    const withoutSuffix: string[] = parts.slice(0, -1);
    if (withoutSuffix.length > 0) return withoutSuffix.join("_");
  }

  return parts.join("_");
}

function normalizeNameToken(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}
