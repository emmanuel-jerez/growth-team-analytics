import React from "react";

export type AutoDismissPhase = "visible" | "leaving" | "hidden";

export interface AutoDismissState {
  phase: AutoDismissPhase;
  /**
   * Increments on every reset. The notice uses it as a React `key` so a
   * replacement message gets a brand-new DOM node instead of inheriting a
   * half-finished fade from the message it replaced.
   */
  generation: number;
}

/** How long a notice stays fully opaque before it starts fading. */
export const NOTICE_VISIBLE_DURATION_MS = 5000;

/**
 * Length of the fade. The notice renders this as its transition duration, so
 * the unmount lands exactly when the element finishes fading.
 */
export const NOTICE_FADE_DURATION_MS = 500;

/**
 * Drives the visible -> leaving -> hidden countdown for a transient notice.
 *
 * The first render is always `visible` so a server-rendered notice hydrates
 * without a mismatch; the timers only exist on the client.
 */
export function useAutoDismiss(resetKey: unknown): AutoDismissState {
  const [phase, setPhase] = React.useState<AutoDismissPhase>("visible");
  const [shownKey, setShownKey] = React.useState<unknown>(resetKey);
  const [generation, setGeneration] = React.useState(0);

  // Adjusting state during render rather than from an effect: a new action
  // result must be opaque on its very first paint, with no frame of the faded
  // or unmounted box left over from the previous one.
  if (shownKey !== resetKey) {
    setShownKey(resetKey);
    setPhase("visible");
    setGeneration((current) => current + 1);
  }

  React.useEffect(() => {
    const fadeTimer = window.setTimeout(() => {
      setPhase("leaving");
    }, NOTICE_VISIBLE_DURATION_MS);
    const hideTimer = window.setTimeout(() => {
      setPhase("hidden");
    }, NOTICE_VISIBLE_DURATION_MS + NOTICE_FADE_DURATION_MS);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [resetKey]);

  return { phase, generation };
}
