import clsx from "clsx";

import type { AutoDismissNoticeProps } from "./AutoDismissNotice.types";
import {
  NOTICE_FADE_DURATION_MS,
  useAutoDismiss,
} from "./hooks/useAutoDismiss";

/**
 * A confirmation box that fades out on its own and then leaves the layout.
 *
 * `role="status"` matters here: the message is no longer available for a
 * screen-reader user to find later, so it has to be announced when it appears.
 */
export function AutoDismissNotice({
  className,
  resetKey,
  children,
}: AutoDismissNoticeProps) {
  const { phase, generation } = useAutoDismiss(resetKey);
  if (phase === "hidden") return null;

  return (
    <div
      // Remount on reset. Reusing the node would let a message that arrives
      // mid-fade animate up from whatever opacity its predecessor was at.
      key={generation}
      role="status"
      style={{ transitionDuration: `${NOTICE_FADE_DURATION_MS}ms` }}
      className={clsx(
        className,
        "transition-opacity motion-reduce:transition-none",
        { "opacity-0": phase === "leaving" },
      )}
    >
      {children}
    </div>
  );
}
