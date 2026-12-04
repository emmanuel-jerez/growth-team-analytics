import type { FunnelTemperatureBucket } from "~/lib/attribution/attribution-funnel.types";
import {
  fmtCurrency,
  fmtInt,
  fmtPreciseCurrency,
  fmtRatio,
} from "../../../attribution.grid";
import type { FunnelTemperatureBreakdownSectionProps } from "./FunnelTemperatureBreakdownSection.types";

function TemperatureDisclosure({ isVisible }: { isVisible: boolean }) {
  if (!isVisible) return null;

  return (
    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-100">
      CRO split-test caveat: variant revenue can be Attribution-backed while
      spend remains tied to the control URL mapping.
    </p>
  );
}

function TemperatureRow({ bucket }: { bucket: FunnelTemperatureBucket }) {
  return (
    <tr className="border-b border-border last:border-b-0">
      <th
        scope="row"
        className="p-2 text-left text-sm font-medium whitespace-nowrap"
      >
        {bucket.label}
      </th>
      <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
        {fmtCurrency(bucket.adSpend)}
      </td>
      <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
        {fmtInt(bucket.clickThroughs)}
      </td>
      <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
        {fmtCurrency(bucket.revenueWithBrb)}
      </td>
      <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
        {fmtRatio(bucket.roas)}
      </td>
      <td className="p-2 text-right text-sm tabular-nums whitespace-nowrap">
        {fmtPreciseCurrency(bucket.epv)}
      </td>
    </tr>
  );
}

export function FunnelTemperatureBreakdownSection({
  buckets,
  hasCroDisclosure,
  reportingWindow,
}: FunnelTemperatureBreakdownSectionProps) {
  return (
    <section
      aria-labelledby="funnel-temperature-heading"
      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="funnel-temperature-heading"
          className="font-heading text-base font-semibold tracking-tight"
        >
          Funnel Temperature
        </h2>
        <p className="text-xs text-muted-foreground">
          Meta ad-group performance by BOF, non-BOF, and Influencer labels for{" "}
          {reportingWindow.label}.
        </p>
      </div>
      <TemperatureDisclosure isVisible={hasCroDisclosure} />
      <div className="overflow-auto rounded-md border border-border bg-background">
        <table className="min-w-[620px] w-full border-separate border-spacing-0">
          <thead>
            <tr className="border-b border-border">
              <th className="p-2 text-left text-xs font-medium text-muted-foreground">
                Bucket
              </th>
              <th className="p-2 text-right text-xs font-medium text-muted-foreground">
                Spend
              </th>
              <th className="p-2 text-right text-xs font-medium text-muted-foreground">
                Clicks
              </th>
              <th className="p-2 text-right text-xs font-medium text-muted-foreground">
                Revenue with BRB
              </th>
              <th className="p-2 text-right text-xs font-medium text-muted-foreground">
                ROAS
              </th>
              <th className="p-2 text-right text-xs font-medium text-muted-foreground">
                EPV
              </th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((bucket: FunnelTemperatureBucket) => (
              <TemperatureRow key={bucket.id} bucket={bucket} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
