import { Html } from "effect/ui/html"
import { type ProofKind, proofKindLabel, type Source } from "../../domain/Content.ts"
import { quiz } from "../../domain/Quiz.ts"
import { type Rank, rankRange, RANKS } from "../../domain/Rank.ts"
import { UiCollapsible, UiCollapsiblePanel, UiCollapsibleTrigger, UiListbox, UiListboxItem } from "./sdk.ts"

export const LETTERS = ["A", "B", "C", "D"] as const

/** Text with `backticks` as an array of strings and `<code>` elements. */
export const markup = <M>(h: Html.H<M>, text: string) =>
  text.split("`").map((part, index) => (index % 2 === 1 ? h.code(part) : part))

export const localeSetup = <M>(h: Html.H<M>, mode: "intro" | "reference") =>
  UiCollapsible(h).key(mode).class("locale-setup").attr("default-open", mode === "intro" ? "" : undefined).children(
    UiCollapsibleTrigger(h).children(
      h.button.attr("type", "button").children(
        "Locale setup",
        h.span.attr("aria-hidden", "true").children("⌄")
      )
    ),
    UiCollapsiblePanel(h).attr("hidden", mode === "reference" ? "" : undefined).children(
      h.p.children(markup(h, quiz.localeSetup))
    )
  )

/** The same text without backticks, for screen reader announcements and the clipboard. */
export const plain = (text: string): string => text.replaceAll("`", "")

/** A polite live region. Its text changes when something worth hearing happens. */
export const liveRegion = <M>(h: Html.H<M>, text: string) =>
  h.div.attr("role", "status").attr("aria-live", "polite").class("sr-only").children(text)

export interface AnswerListOptions<M> {
  readonly label: string
  readonly options: ReadonlyArray<string>
  /** The player's choice, or null before they answer. */
  readonly picked: number | null
  /** The right answer, once it may be shown. */
  readonly answer: number | null
  readonly locked: boolean
  readonly pick: (choice: number) => M
  /** How many players picked each option, after a live reveal. */
  readonly counts?: ReadonlyArray<number> | undefined
}

/**
 * The four answers as a UI SDK listbox with manual activation: the arrow
 * keys browse without answering, and Space, Enter or a press picks.
 */
export const answerList = <M>(h: Html.H<M>, options: AnswerListOptions<M>) =>
  UiListbox(h)
    .class("options")
    .attr("aria-label", options.label)
    .attr("activation", "manual")
    .attr("read-only", options.locked ? "" : undefined)
    .value(options.picked === null ? null : String(options.picked))
    .on("valuechange", ({ value }) => {
      const choice = Number(value)
      return value === null || options.locked || !Number.isInteger(choice) ? undefined : options.pick(choice)
    })
    .children(
      options.options.map((text, index) => {
        const isAnswer = options.answer === index
        const isPicked = options.picked === index
        const note = options.answer === null
          ? isPicked ? ", your answer" : ""
          : isPicked
          ? isAnswer ? ", your answer, correct" : ", your answer, wrong"
          : isAnswer
          ? ", correct answer"
          : ""
        const count = options.counts?.[index]
        return UiListboxItem(h)
          .key(String(index))
          .attr("value", String(index))
          .attr("label", LETTERS[index])
          .class(
            "option",
            options.answer !== null && isAnswer && "is-right",
            options.answer !== null && isPicked && !isAnswer && "is-wrong",
            options.answer !== null && !isPicked && !isAnswer && "is-dim",
            options.answer === null && isPicked && "is-picked"
          )
          .children(
            h.span.class("key").attr("aria-hidden", "true").children(LETTERS[index] ?? ""),
            h.span.class("txt").children(markup(h, text)),
            count === undefined
              ? null
              : h.span.class("count").children(`${count}`, h.span.class("sr-only").children(count === 1 ? " player" : " players")),
            note === "" ? null : h.span.class("sr-only").children(note)
          )
      })
    )

/** The joke status line under a verdict. */
export const verdictStatus = (correct: boolean): string =>
  correct ? "publish_details.status: \"success\"" : "publish_details.status: \"skipped\""

/** Two sources of one question can quote the same page, so the key holds the quote too. */
export const sourceKey = (source: Source): string => `${source.url} ${source.quote}`

/** The "Proof" block: what kind of proof it is, and each source with its verbatim quote. */
export const proofBlock = <M>(h: Html.H<M>, proof: {
  readonly kind: ProofKind
  readonly sources: ReadonlyArray<Source>
}) =>
  h.section.class("proof").attr("aria-label", "Proof").children(
    h.div.class("proof-head").children(
      h.h3.class("section-label").children("Proof"),
      h.span.class("kind", `kind-${proof.kind}`).children(proofKindLabel[proof.kind])
    ),
    proof.sources.length === 0
      ? h.p.class("no-sources").children(
        proof.kind === "our-code"
          ? "This is a limit of our own preview code. No public page describes it."
          : "No public page documents this. It is what we saw on our test stack."
      )
      : h.ul.class("sources").children(
        proof.sources.map((source) =>
          h.li.key(sourceKey(source)).children(
            h.a
              .attr("href", source.url)
              .attr("target", "_blank")
              .attr("rel", "noopener noreferrer")
              .children(source.label, h.span.class("sr-only").children(" (opens in a new tab)")),
            h.blockquote.attr("cite", source.url).children(h.p.children(markup(h, source.quote)))
          )
        )
      )
  )

/** The rank ladder, with the player's rank marked. */
export const rankLadder = <M>(h: Html.H<M>, mine: Rank) =>
  h.div.children(
    h.h3.class("section-label").children("Rank ladder"),
    h.ol.class("ladder").children(
      RANKS.map((rank) =>
        h.li.key(rank.title).class(rank === mine && "is-you").children(
          h.span.class("range").children(rankRange(rank)),
          h.span.children(rank.title, rank === mine ? h.span.class("sr-only").children(" (your rank)") : null)
        )
      )
    )
  )
