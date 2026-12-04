import type React from "react";

export interface AutoDismissNoticeProps {
  /** Container classes for the notice box. The notice owns only the fade. */
  className: string;
  /**
   * Identity of the message being shown, compared by reference. When it
   * changes the countdown restarts, so a repeated action re-shows a notice
   * that already faded.
   *
   * Pass `useActionData()` straight through: React Router gives a fresh object
   * per action result and a stable one across unrelated re-renders, which is
   * exactly the contract this needs. An inline object or array literal breaks
   * it in the quiet direction — a new identity every render means the notice
   * never dismisses. A memoized-to-death value breaks it the other way, and a
   * repeated action never re-shows.
   */
  resetKey: unknown;
  children: React.ReactNode;
}
