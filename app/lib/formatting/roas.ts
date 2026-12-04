export type { RoasToneThresholds } from "./roas.types";

export const DEFAULT_ROAS_TARGET: number = 0.75;

export function roasTone(roas: number, target: number): string {
  if (!Number.isFinite(roas)) return "text-muted-foreground";
  if (roas >= target * 1.2) return "text-emerald-600 dark:text-emerald-400";
  if (roas >= target) return "text-foreground";
  return "text-rose-600 dark:text-rose-400";
}

export function merTone(mer: number): string {
  if (mer >= 5) return "text-emerald-600 dark:text-emerald-400";
  if (mer >= 3.5) return "text-foreground";
  return "text-amber-600 dark:text-amber-400";
}
