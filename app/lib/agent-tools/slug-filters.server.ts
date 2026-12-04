/**
 * Lookup-table validation for the agent tools' `channel`/`country`/`product`
 * filters. LLM consumers routinely guess near-miss values (the classic trap
 * is `CANADA` for country code `CAN`); an unknown slug must be a 400 that
 * lists the valid vocabulary, not an empty 200 an agent could narrate as
 * "no spend or revenue".
 */

import { db } from "~/lib/db";
import { channels, countries, products } from "~/lib/db/schema";

export interface SlugFilters {
  channelSlug?: string | undefined;
  countryCode?: string | undefined;
  productSlug?: string | undefined;
}

export type SlugFilterValidation = { ok: true } | { ok: false; error: string };

export async function validateSlugFilters(
  filters: SlugFilters,
): Promise<SlugFilterValidation> {
  const checks: Array<Promise<string | null>> = [];
  if (filters.channelSlug !== undefined) {
    checks.push(
      checkValue(
        "channel",
        filters.channelSlug,
        db.select({ value: channels.slug }).from(channels),
      ),
    );
  }
  if (filters.countryCode !== undefined) {
    checks.push(
      checkValue(
        "country",
        filters.countryCode,
        db.select({ value: countries.code }).from(countries),
      ),
    );
  }
  if (filters.productSlug !== undefined) {
    checks.push(
      checkValue(
        "product",
        filters.productSlug,
        db.select({ value: products.slug }).from(products),
      ),
    );
  }

  const failures: string[] = (await Promise.all(checks)).filter(
    (message): message is string => message !== null,
  );
  if (failures.length > 0) {
    return { ok: false, error: failures.join("; ") };
  }
  return { ok: true };
}

async function checkValue(
  label: string,
  value: string,
  query: PromiseLike<Array<{ value: string }>>,
): Promise<string | null> {
  const rows = await query;
  const validValues: string[] = rows.map((row) => row.value).sort();
  if (validValues.includes(value)) return null;
  return `unknown ${label} "${value}"; valid values: ${validValues.join(", ")}`;
}
