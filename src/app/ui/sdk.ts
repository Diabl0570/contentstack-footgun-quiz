import { Schema } from "effect"
import { Html } from "effect/ui/html"

// Typed bindings for the UI SDK web components the app uses. The browser
// entry imports `@ui-sdk/web/<component>` to define the elements; tests can
// import these bindings without a DOM.
//
// A UI SDK change event carries `{ value, reason, event, source }` in its
// detail. The Schemas read the two fields the app needs.

const ChangeDetail = Schema.Struct({
  value: Schema.NullOr(Schema.String),
  reason: Schema.String
})

/** An answer list. With `activation="manual"`, arrows browse and Space, Enter or a press picks. */
export const UiListbox = Html.customElement({
  tag: "ui-listbox",
  properties: { value: Schema.NullOr(Schema.String) },
  events: { valuechange: ChangeDetail }
})
export const UiListboxItem = Html.customElement({ tag: "ui-listbox-item" })

/** A radio group drawn as segments, for the category and the time per question. */
export const UiSegmentedControl = Html.customElement({
  tag: "ui-segmented-control",
  properties: { value: Schema.NullOr(Schema.String) },
  events: { valuechange: ChangeDetail }
})
export const UiSegmentedControlItem = Html.customElement({ tag: "ui-segmented-control-item" })
export const UiSegmentedControlIndicator = Html.customElement({ tag: "ui-segmented-control-indicator" })

/** A modal question with a focus trap, for confirmations such as "Start over?". */
export const UiAlertDialog = Html.customElement({ tag: "ui-alert-dialog" })
export const UiAlertDialogTrigger = Html.customElement({ tag: "ui-alert-dialog-trigger" })
export const UiAlertDialogBackdrop = Html.customElement({ tag: "ui-alert-dialog-backdrop" })
export const UiAlertDialogContent = Html.customElement({ tag: "ui-alert-dialog-content" })
export const UiAlertDialogTitle = Html.customElement({ tag: "ui-alert-dialog-title" })
export const UiAlertDialogDescription = Html.customElement({ tag: "ui-alert-dialog-description" })
export const UiAlertDialogClose = Html.customElement({ tag: "ui-alert-dialog-close" })
