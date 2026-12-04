import clsx from "clsx";
import type { ChartMetricToggleProps } from "./ChartMetricToggle.types";

export function ChartMetricToggle({
  isVisible,
  metrics,
  selectedMetricIds,
  onToggle,
}: ChartMetricToggleProps) {
  if (!isVisible) return null;

  return (
    <div
      aria-label="Chart metrics"
      className="flex flex-wrap items-center gap-2"
      role="group"
    >
      <span className="mr-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Metrics
      </span>
      {metrics.map((metric) => {
        const isSelected: boolean = selectedMetricIds.has(metric.id);
        return (
          <button
            key={metric.id}
            type="button"
            aria-pressed={isSelected}
            className={clsx(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              {
                "border-foreground/20 bg-muted text-foreground hover:bg-muted/70":
                  isSelected,
                "border-border bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground":
                  !isSelected,
              },
            )}
            onClick={() => onToggle(metric.id)}
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: metric.color }}
            />
            {metric.label}
          </button>
        );
      })}
    </div>
  );
}
