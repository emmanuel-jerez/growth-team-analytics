# Frontend Interactions

## Date Range Pickers

- Every date or date-range picker uses the shared
  `DateRangeFields` component
  (`app/components/DateRangeFields/DateRangeFields.tsx`) — new pickers
  included. Do not build bespoke from/to input pairs.
- The standard interaction is a `Range` select offering `Month` and `Custom`.
  Month mode shows a month dropdown; custom mode shows From/To date inputs.
  Only the fields for the active mode are rendered — never disabled
  placeholders.
- In month mode the component submits the resolved month window through
  hidden inputs under the `from`/`to` field names, so loaders that read a
  from/to window keep working without changes.
- Extra range modes (for example "All 2026") go through
  `leadingRangeOptions`; custom field names (for example `coverageFrom`) go
  through `names`. Extend the shared component rather than forking it.
- Use `dateRangeStateForWindow` to open the picker in month mode when the
  current window exactly matches a month, and `readDateRangeSubmission` to
  decode the fields from a submitted form.

## Pointer Indicator

- Interactive elements use `cursor: pointer`.
- Apply `cursor-pointer` to buttons, links, toggles, tabs, clickable cards,
  icon buttons, dropdowns, and other action triggers that do not already inherit
  the desired cursor.

## Press Timing

- Prefer `onMouseDown` or `onPointerDown` for interactions where immediate
  response improves perceived speed.
- Do not use pointer/mouse-down when early firing disrupts the intended nature
  of the control: focus, drag, cancel, text selection, form submission, menu
  dismissal, or native browser behavior.
- Form submissions use `onSubmit` on the form.
- Standard navigation links use default link behavior.

Accessibility and keyboard shortcut parity are not project priorities unless a
task explicitly asks for them.
