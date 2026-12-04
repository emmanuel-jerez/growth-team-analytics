import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { MetricSummaryGrid } from "~/components/MetricSummaryGrid/MetricSummaryGrid";
import type { AttributionProductsMetricSet } from "~/lib/attribution-products/attribution-products.types";
import {
  formatAttributionProductsCurrency,
  formatAttributionProductsInteger,
} from "../AttributionProducts.formatting";
import type { AttributionProductsSummaryProps } from "./AttributionProductsSummary.types";

interface SummaryMetric {
  id: keyof AttributionProductsMetricSet;
  label: string;
  value: string;
}

export function AttributionProductsSummary({
  totals,
}: AttributionProductsSummaryProps) {
  const metrics: ReadonlyArray<SummaryMetric> = [
    {
      id: "detailPageViews",
      label: "Detail-page views",
      value: formatAttributionProductsInteger(totals.detailPageViews),
    },
    {
      id: "addToCarts",
      label: "Add-to-carts",
      value: formatAttributionProductsInteger(totals.addToCarts),
    },
    {
      id: "purchases",
      label: "Purchases",
      value: formatAttributionProductsInteger(totals.purchases),
    },
    {
      id: "totalProductSales",
      label: "Total product sales",
      value: formatAttributionProductsCurrency(totals.totalProductSales),
    },
    {
      id: "unitsSold",
      label: "Units sold",
      value: formatAttributionProductsInteger(totals.unitsSold),
    },
  ];

  return (
    <section aria-labelledby="attribution-products-summary-heading">
      <h2 id="attribution-products-summary-heading" className="sr-only">
        Selected range totals
      </h2>
      <MetricSummaryGrid metricCount={5}>
        {metrics.map((metric: SummaryMetric) => (
          <Card key={metric.id} size="sm">
            <CardHeader>
              <CardTitle className="text-sm text-muted-foreground">
                {metric.label}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="font-heading text-2xl font-semibold tabular-nums">
                {metric.value}
              </p>
            </CardContent>
          </Card>
        ))}
      </MetricSummaryGrid>
    </section>
  );
}
