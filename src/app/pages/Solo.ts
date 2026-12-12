import { Effect, Layer, Schema, Stream } from "effect"
import { Command, Component, Head, Subscription, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { AnswerIndex, CategoryChoice, categoryChoiceLabel, type Question } from "../../domain/Content.ts"
import { quiz } from "../../domain/Quiz.ts"
import {
  answer,
  chooseCategory,
  decodeProgress,
  emptyProgress,
  encodeProgress,
  jumpTo,
  neighbour,
  nextUnanswered,
  numberOf,
  Progress,
  questionAt,
  resumeAt,
  scoreText,
  STORAGE_KEY,
  summarize,
  visibleQuestions
} from "../../solo/SoloProgress.ts"
import { AppNavigation, AppRoute, SoloRoute } from "../routes.ts"
import { Celebrate } from "../services/Confetti.ts"
import { QuizStorage } from "../services/QuizStorage.ts"
import { formatSeconds } from "../live/live.ts"
import { percentage } from "../../domain/Rank.ts"
import {
  UiAlertDialog,
  UiAlertDialogBackdrop,
  UiAlertDialogClose,
  UiAlertDialogContent,
  UiAlertDialogDescription,
  UiAlertDialogTitle,
  UiAlertDialogTrigger,
  UiSegmentedControl,
  UiSegmentedControlIndicator,
  UiSegmentedControlItem
} from "../ui/sdk.ts"
import { answerList, LETTERS, liveRegion, markup, plain, proofBlock, rankLadder, verdictStatus } from "../ui/views.ts"

export const SoloMessage = UiSchema.TaggedEnum({
  LoadedProgress: { stored: Schema.NullOr(Schema.String), durable: Schema.Boolean },
  RequestedResume: {},
  VisitedQuestion: { number: Schema.Int },
  TickedTimer: { deltaMs: Schema.Finite },
  PickedAnswer: { choice: AnswerIndex },
  PressedPrevious: {},
  PressedNext: {},
  PressedSkip: {},
  ChoseCategory: { category: CategoryChoice },
  ConfirmedStartOver: {},
  ClickedCopyScore: {},
  CopiedScore: {},
  FailedCopyScore: {}
})
export type SoloMessage = typeof SoloMessage.Type

export class LoadProgress extends Command.Service<LoadProgress>()("footgun-quiz/solo/LoadProgress", {
  success: SoloMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const storage = yield* QuizStorage
    return () =>
      storage.get(STORAGE_KEY).pipe(
        Effect.map((stored) => SoloMessage.LoadedProgress({ stored, durable: storage.durable }))
      )
  }))
}

export class SaveProgress extends Command.Service<SaveProgress>()("footgun-quiz/solo/SaveProgress", {
  args: { text: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const storage = yield* QuizStorage
    return ({ text }) => storage.set(STORAGE_KEY, text)
  }))
}

export class CopyScore extends Command.Service<CopyScore>()("footgun-quiz/solo/CopyScore", {
  args: { text: Schema.String },
  success: SoloMessage
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ text }) =>
    Effect.tryPromise(() => globalThis.navigator.clipboard.writeText(text)).pipe(
      Effect.match({
        onSuccess: () => SoloMessage.CopiedScore(),
        onFailure: () => SoloMessage.FailedCopyScore()
      })
    )
  ))
}

const SoloModel = Schema.Struct({
  loaded: Schema.Boolean,
  durable: Schema.Boolean,
  progress: Progress,
  announcement: Schema.String,
  copied: Schema.Literals(["idle", "copied", "failed"]),
  /** The question answered last in this visit, so only its verdict animates. */
  stamped: Schema.NullOr(Schema.String),
  /** Active time spent on the current unanswered question. */
  questionElapsedMs: Schema.Finite
})
type SoloModel = typeof SoloModel.Type

const questionOf = (route: SoloRoute): Question | undefined =>
  route._tag === "SoloQuestion" ? questionAt(quiz, route.params.number) : undefined

const save = (progress: Progress) => SaveProgress.make({ text: encodeProgress(progress) })

const goTo = (question: Question) =>
  AppNavigation.SoloQuestion.push({ params: { number: numberOf(quiz, question.id) } }).pipe(Command.asNoop)

const goToResults = AppNavigation.SoloResults.push().pipe(Command.asNoop)

const ANSWER_KEYS = ["a", "b", "c", "d"].flatMap((letter, choice) => [
  { key: letter, message: SoloMessage.PickedAnswer({ choice }) },
  { key: letter.toUpperCase(), shift: true, message: SoloMessage.PickedAnswer({ choice }) },
  { key: String(choice + 1), message: SoloMessage.PickedAnswer({ choice }) }
])

const announceAnswer = (question: Question, choice: number): string =>
  choice === question.answer
    ? `Correct. ${plain(question.explain)}`
    : `Not quite. The answer is ${LETTERS[question.answer]}: ${plain(question.options[question.answer] ?? "")}. ${
      plain(question.explain)
    }`

export const SoloNoDeps = Html.component({
  name: "Solo",
  props: Schema.Struct({ route: SoloRoute }),
  model: SoloModel,
  message: SoloMessage
}).make({
  init: ($) =>
    $.set({
      loaded: false,
      durable: true,
      progress: emptyProgress(),
      announcement: "",
      copied: "idle",
      stamped: null,
      questionElapsedMs: 0
    }).run(LoadProgress.make()),

  update: {
    LoadedProgress: ($, { stored, durable }) =>
      $.evolve({ loaded: true, durable, progress: () => decodeProgress(quiz, stored) }),

    RequestedResume: ($) =>
      $.run(
        AppNavigation.SoloQuestion.replace({
          params: { number: numberOf(quiz, resumeAt(quiz, $.model.progress).id) }
        }).pipe(Command.asNoop)
      ),

    VisitedQuestion: ($, { number }) => {
      const question = questionAt(quiz, number)
      if (question === undefined) return $.model
      const progress = jumpTo(quiz, $.model.progress, question.id)
      if (progress.currentId === $.model.progress.currentId && progress.category === $.model.progress.category) {
        return $.model
      }
      return $.evolve({ progress: () => progress, copied: "idle", questionElapsedMs: 0 }).run(save(progress))
    },

    TickedTimer: ($, { deltaMs }) =>
      $.evolve({ questionElapsedMs: $.model.questionElapsedMs + deltaMs }),

    PickedAnswer: ($, { choice }) => {
      const question = questionOf($.props.route)
      if (question === undefined || $.model.progress.answers[question.id] !== undefined) return $.model
      const elapsedMs = $.model.questionElapsedMs > 0 ? $.model.questionElapsedMs : undefined
      const progress = answer($.model.progress, question.id, choice, elapsedMs)
      const right = choice === question.answer
      const next = $.evolve({
        progress: () => progress,
        announcement: announceAnswer(question, choice),
        stamped: question.id,
        questionElapsedMs: 0
      }).run(save(progress))
      if (!right) return next
      const summary = summarize(quiz, progress)
      return next.run(Celebrate.make({ intensity: summary.done && summary.percent >= 70 ? "victory" : "burst" }))
    },

    PressedPrevious: ($) => {
      const question = questionOf($.props.route)
      const previous = question && neighbour(quiz, $.model.progress, question.id, -1)
      return previous === undefined ? $.model : $.run(goTo(previous))
    },

    PressedNext: ($) => {
      const question = questionOf($.props.route)
      if (question === undefined) return $.model
      const next = neighbour(quiz, $.model.progress, question.id, 1)
      return $.run(next === undefined ? goToResults : goTo(next))
    },

    PressedSkip: ($) => {
      const question = questionOf($.props.route)
      const next = nextUnanswered(quiz, $.model.progress, question?.id ?? null)
      return $.run(next === undefined ? goToResults : goTo(next))
    },

    ChoseCategory: ($, { category }) => {
      if (category === $.model.progress.category) return $.model
      const progress = chooseCategory(quiz, $.model.progress, category)
      const step = $.evolve({
        progress: () => progress,
        announcement: `Showing ${visibleQuestions(quiz, progress).length} questions: ${categoryChoiceLabel[category]}.`
      }).run(save(progress))
      const question = questionOf($.props.route)
      const stillVisible = question !== undefined &&
        visibleQuestions(quiz, progress).some((candidate) => candidate.id === question.id)
      const target = progress.currentId === null ? undefined : quiz.questions.find((q) => q.id === progress.currentId)
      return question !== undefined && !stillVisible && target !== undefined ? step.run(goTo(target)) : step
    },

    ConfirmedStartOver: ($) => {
      const progress = emptyProgress($.model.progress.category)
      const first = visibleQuestions(quiz, progress)[0]!
      return $.evolve({
        progress: () => ({ ...progress, currentId: first.id }),
        announcement: "Your answers are cleared. Question 1.",
        stamped: null,
        copied: "idle",
        questionElapsedMs: 0
      }).run(save({ ...progress, currentId: first.id }), goTo(first))
    },

    ClickedCopyScore: ($) => $.run(CopyScore.make({ text: shareText($.model.progress) })),
    CopiedScore: ($) => $.evolve({ copied: "copied", announcement: "Score copied to the clipboard." }),
    FailedCopyScore: ($) =>
      $.evolve({ copied: "failed", announcement: "The browser did not allow copying. Select the text instead." })
  },

  subscriptions: ({ model, props }) => {
    const route = props.route
    const question = questionOf(route)
    return [
      model.loaded && route._tag === "Solo" &&
      Subscription.make("resume", Stream.make(SoloMessage.RequestedResume())),
      model.loaded && route._tag === "SoloQuestion" &&
      Subscription.make("visit", route.params.number, (number) =>
        Stream.make(SoloMessage.VisitedQuestion({ number }))),
      question !== undefined && model.loaded && model.progress.answers[question.id] === undefined &&
      HtmlSubscription.shortcuts(ANSWER_KEYS, { capture: true }),
      question !== undefined && model.loaded && model.progress.answers[question.id] === undefined &&
      Subscription.make("solo-timer", question.id, () =>
        Stream.tick("250 millis").pipe(
          Stream.filter(() => typeof document === "undefined" || !document.hidden),
          Stream.map(() => SoloMessage.TickedTimer({ deltaMs: 250 }))
        )),
      question !== undefined && HtmlSubscription.shortcuts([
        { key: "ArrowLeft", message: SoloMessage.PressedPrevious() },
        { key: "ArrowRight", message: SoloMessage.PressedNext() }
      ])
    ]
  },

  head: ({ props }) => {
    const question = questionOf(props.route)
    return [
      Head.title(
        props.route._tag === "SoloResults"
          ? "Your results"
          : question === undefined
          ? "Solo"
          : `Question ${numberOf(quiz, question.id)}: ${question.title}`
      )
    ]
  },

  view: (h, model) => {
    const route = h.props.route
    const progress = model.progress
    const visible = visibleQuestions(quiz, progress)
    const question = questionOf(route)

    const categoryControl = h.div.class("controls").children(
      h.div.class("control").children(
        h.span.class("control-label").attr("id", "category-label").children("Category"),
        UiSegmentedControl(h)
          .class("segmented")
          .attr("aria-labelledby", "category-label")
          .value(progress.category)
          .on("valuechange", ({ value }) =>
            Schema.is(CategoryChoice)(value) ? SoloMessage.ChoseCategory({ category: value }) : undefined)
          .children(
            UiSegmentedControlIndicator(h).class("segmented-indicator"),
            CategoryChoice.literals.map((choice) =>
              UiSegmentedControlItem(h)
                .key(choice)
                .class("segment")
                .attr("value", choice)
                .children(
                  categoryChoiceLabel[choice],
                  h.span.class("segment-count").children(` ${choice === "both" ? quiz.questions.length : quiz.questions.filter((q) => q.category === choice).length}`)
                )
            )
          )
      ),
      startOverDialog(h)
    )

    const storageNote = model.loaded && !model.durable
      ? h.p.class("note-banner").attr("role", "note").children(
        "This browser blocks site storage, so a reload starts the quiz over. Your answers stay while this tab is open."
      )
      : null

    const navigator = h.nav.class("navigator").attr("aria-label", "Questions").children(
      groupsOf(visible).map(([topic, questions]) =>
        h.div.key(topic).class("nav-group").children(
          h.h3.class("nav-topic").children(topic),
          h.ol.class("nav-list").children(
            questions.map((candidate) => {
              const number = numberOf(quiz, candidate.id)
              const picked = progress.answers[candidate.id]
              const state = picked === undefined ? "open" : picked === candidate.answer ? "right" : "wrong"
              const current = question?.id === candidate.id
              return h.li.key(candidate.id).children(
                h.a
                  .attr("href", AppRoute.SoloQuestion.href({ params: { number } }))
                  .attr("aria-current", current ? "page" : undefined)
                  .attr(
                    "aria-label",
                    `Question ${number}: ${candidate.title}, ${
                      state === "open" ? "not answered" : state === "right" ? "right" : "wrong"
                    }`
                  )
                  .class("nav-item", `is-${state}`, current && "is-current")
                  .children(String(number))
              )
            })
          )
        )
      ),
      h.a
        .attr("href", AppRoute.SoloResults.href())
        .attr("aria-current", route._tag === "SoloResults" ? "page" : undefined)
        .class("nav-results")
        .children("Results")
    )

    const main = !model.loaded
      ? h.section.class("card").children(h.p.class("muted").children("Loading your progress…"))
      : route._tag === "SoloResults"
      ? resultsCard(h, model)
      : question === undefined
      ? route._tag === "Solo"
        ? h.section.class("card").children(h.p.class("muted").children("Opening your last question…"))
        : h.section.class("card").children(
          h.h2.class("question").children("There is no such question."),
          h.p.children(h.a.attr("href", AppRoute.Solo.href()).children("Go back to the quiz"))
        )
      : questionCard(h, model, question)

    return h.div.class("solo").children(
      h.header.class("intro").children(
        h.p.class("eyebrow").children("Solo · self-paced"),
        h.h1.children("Contentstack ", h.span.class("mark").children("Footgun"), " Quiz"),
        h.p.class("lede").children(
          "Fifteen questions about the Contentstack behaviour that surprises engineers and editors. The jokes are in the wrong answers. The facts are real, and every answer shows its proof."
        ),
        h.p.class("facts").children(
          h.span.children(`${visible.length} questions`),
          h.span.children(`${summarize(quiz, progress).answered} answered`),
          h.span.class("keys").children("Keys A–D or 1–4 answer · ← → move")
        )
      ),
      categoryControl,
      storageNote,
      navigator,
      h.main.children(main),
      liveRegion(h, model.announcement)
    )
  }
})

const shareText = (progress: Progress): string =>
  scoreText(
    summarize(quiz, progress),
    categoryChoiceLabel[progress.category],
    `${globalThis.location?.origin ?? ""}${AppRoute.Solo.href()}`
  )

const groupsOf = (questions: ReadonlyArray<Question>): ReadonlyArray<readonly [string, ReadonlyArray<Question>]> => {
  const groups = new Map<string, Array<Question>>()
  for (const question of questions) {
    const topic = quiz.topics[question.topic] ?? ""
    groups.set(topic, [...(groups.get(topic) ?? []), question])
  }
  return [...groups.entries()]
}

const startOverDialog = <M extends SoloMessage>(h: Html.H<M>) =>
  UiAlertDialog(h).class("start-over").children(
    UiAlertDialogTrigger(h).children(h.button.attr("type", "button").class("btn", "btn-quiet").children("Start over")),
    UiAlertDialogBackdrop(h).class("backdrop"),
    UiAlertDialogContent(h).class("dialog").children(
      UiAlertDialogTitle(h).class("dialog-title").children("Start over?"),
      UiAlertDialogDescription(h).class("dialog-text").children(
        "This clears every answer in this browser. Your category choice stays."
      ),
      h.div.class("dialog-actions").children(
        UiAlertDialogClose(h).children(h.button.attr("type", "button").class("btn", "btn-quiet").children("Keep my answers")),
        UiAlertDialogClose(h).attr("value", "confirm").children(
          h.button.attr("type", "button").class("btn").on("click", SoloMessage.ConfirmedStartOver() as M).children(
            "Clear and start over"
          )
        )
      )
    )
  )

const questionCard = <M extends SoloMessage>(h: Html.H<M>, model: SoloModel, question: Question) => {
  const progress = model.progress
  const visible = visibleQuestions(quiz, progress)
  const position = visible.findIndex((candidate) => candidate.id === question.id)
  const picked = progress.answers[question.id] ?? null
  const answered = picked !== null
  const right = picked === question.answer
  const summary = summarize(quiz, progress)
  const previous = neighbour(quiz, progress, question.id, -1)
  const next = neighbour(quiz, progress, question.id, 1)
  const number = numberOf(quiz, question.id)
  const recordedMs = progress.timesMs?.[question.id]

  return h.section.class("card").attr("aria-labelledby", "q-heading").children(
    h.div.class("card-meta").children(
      h.span.class("round").children(quiz.topics[question.topic] ?? ""),
      h.span.class("meta-right").children(
        answered
          ? recordedMs === undefined
            ? null
            : h.span.class("timer-pill").children(formatSeconds(recordedMs))
          : h.span.class("timer-pill", "is-live").attr("aria-hidden", "true").children(formatSeconds(model.questionElapsedMs)),
        h.span.class("count").children(
          position === -1 ? `Question ${number}` : `Question ${position + 1} of ${visible.length}`
        )
      )
    ),
    h.h2.attr("id", "q-heading").class("question").attr("tabindex", "-1").children(markup(h, question.prompt)),
    answerList(h, {
      label: "Answers",
      options: question.options,
      picked,
      answer: answered ? question.answer : null,
      locked: answered,
      pick: (choice) => SoloMessage.PickedAnswer({ choice }) as M
    }),
    answered
      ? h.div.class("feedback", !right && "is-wrong").children(
        h.div.class("verdict").children(
          h.strong.class(model.stamped === question.id && "stamp").children(right ? "Correct." : "Not quite."),
          recordedMs === undefined ? null : h.span.class("time-badge").children(formatSeconds(recordedMs)),
          right && summary.currentStreak >= 2
            ? h.span.class("streak-pill").children(`🔥 ${summary.currentStreak} in a row`)
            : null,
          h.span.class("status").children(verdictStatus(right))
        ),
        h.p.children(
          right ? null : h.strong.children(`The answer is ${LETTERS[question.answer]}. `),
          markup(h, question.explain)
        ),
        question.note === "" ? null : h.p.class("note").children(h.strong.children("Note: "), markup(h, question.note)),
        proofBlock(h, question)
      )
      : null,
    h.div.class("actions").children(
      h.p.class("tally").children(
        summary.answered === 0 ? "No answers yet" : `Score ${summary.right} of ${summary.answered} answered`,
        summary.currentStreak >= 2 ? h.span.class("streak-pill").children(`🔥 ${summary.currentStreak}`) : null
      ),
      h.div.class("nav-buttons").children(
        h.button
          .attr("type", "button")
          .class("btn", "btn-quiet")
          .attr("aria-disabled", previous === undefined ? "true" : undefined)
          .on("click", SoloMessage.PressedPrevious() as M)
          .children("← Previous"),
        answered
          ? null
          : h.button.attr("type", "button").class("btn", "btn-quiet").on("click", SoloMessage.PressedSkip() as M).children(
            "Skip"
          ),
        h.button
          .attr("type", "button")
          .class("btn")
          .on("click", SoloMessage.PressedNext() as M)
          .children(next === undefined ? "See results" : "Next →")
      )
    )
  )
}

const resultsCard = <M extends SoloMessage>(h: Html.H<M>, model: SoloModel) => {
  const progress = model.progress
  const summary = summarize(quiz, progress)
  const visible = visibleQuestions(quiz, progress)
  return h.section.class("card", "results").attr("aria-labelledby", "result-heading").children(
    h.div.class("result-head").children(
      h.p.class("eyebrow").children(summary.done ? "Final score" : "Your score so far"),
      h.h2.attr("id", "result-heading").attr("tabindex", "-1").children(
        h.span.class("score").children(
          h.span.class("sr-only").children("You scored "),
          String(summary.right),
          h.span.class("of").children(
            h.span.attr("aria-hidden", "true").children("/"),
            h.span.class("sr-only").children(" of "),
            String(summary.total)
          )
        ),
        h.span.class("rank").children(h.span.class("sr-only").children("Your rank: "), summary.rank.title)
      ),
      h.p.class("rank-line").children(
        `${summary.percent}% right in ${categoryChoiceLabel[progress.category]}. `,
        markup(h, summary.rank.line)
      )
    ),
    summary.answered === 0
      ? null
      : h.div.class("stat-grid").attr("aria-label", "Your statistics").children(
        h.div.class("stat-tile").children(
          h.span.class("stat-label").children("Best streak"),
          h.strong.class("stat-value").children(String(summary.bestStreak)),
          h.span.class("stat-sub").children(
            summary.bestStreak >= 2 ? "right in a row" : summary.right > 0 ? "right answer" : "no streak yet"
          )
        ),
        summary.avgTimeMs === null
          ? null
          : h.div.class("stat-tile").children(
            h.span.class("stat-label").children("Avg speed"),
            h.strong.class("stat-value").children(formatSeconds(summary.avgTimeMs)),
            h.span.class("stat-sub").children(`Total ${formatSeconds(summary.totalTimeMs)}`)
          ),
        summary.fastestRight === null
          ? null
          : h.div.class("stat-tile").children(
            h.span.class("stat-label").children("Fastest right"),
            h.strong.class("stat-value").children(formatSeconds(summary.fastestRight.elapsedMs)),
            h.span.class("stat-sub").children(`Q${summary.fastestRight.number} · ${summary.fastestRight.title}`)
          ),
        summary.slowest === null || (summary.fastestRight !== null && summary.slowest.number === summary.fastestRight.number)
          ? null
          : h.div.class("stat-tile").children(
            h.span.class("stat-label").children("Longest pause"),
            h.strong.class("stat-value").children(formatSeconds(summary.slowest.elapsedMs)),
            h.span.class("stat-sub").children(`Q${summary.slowest.number} · ${summary.slowest.title}`)
          )
      ),
    summary.answered === 0
      ? null
      : h.div.class("breakdowns").children(
        h.div.children(
          h.h3.class("section-label").children("By topic"),
          h.ul.class("breakdown-list").children(
            summary.byTopic.map((item) => {
              const pct = percentage(item.right, item.total)
              return h.li.key(item.topic).class("breakdown-row").children(
                h.span.class("breakdown-head").children(
                  h.span.class("breakdown-name").children(item.topic),
                  h.span.class("breakdown-score").children(`${item.right}/${item.total}`)
                ),
                h.span.class("breakdown-bar").attr("aria-hidden", "true").children(
                  h.span.style({ "--fill": (pct / 100).toFixed(3) })
                )
              )
            })
          )
        ),
        summary.byCategory.length <= 1
          ? null
          : h.div.children(
            h.h3.class("section-label").children("Docs vs field notes"),
            h.ul.class("breakdown-list").children(
              summary.byCategory.map((item) => {
                const pct = percentage(item.right, item.total)
                return h.li.key(item.id).class("breakdown-row").children(
                  h.span.class("breakdown-head").children(
                    h.span.class("breakdown-name").children(item.title),
                    h.span.class("breakdown-score").children(`${item.right}/${item.total} (${pct}%)`)
                  ),
                  h.span.class("breakdown-bar").attr("aria-hidden", "true").children(
                    h.span.style({ "--fill": (pct / 100).toFixed(3) })
                  )
                )
              })
            )
          )
      ),
    rankLadder(h, summary.rank),
    h.div.children(
      h.h3.class("section-label").children("Your answers"),
      h.ol.class("review").children(
        visible.map((question) => {
          const picked = progress.answers[question.id]
          const state = picked === undefined ? "open" : picked === question.answer ? "right" : "wrong"
          const number = numberOf(quiz, question.id)
          const elapsed = progress.timesMs?.[question.id]
          return h.li.key(question.id).class(`is-${state}`).children(
            h.span.class("mark").attr("aria-hidden", "true").children(
              state === "right" ? "✓" : state === "wrong" ? "✗" : "–"
            ),
            h.a.attr("href", AppRoute.SoloQuestion.href({ params: { number } })).children(
              h.span.class("sr-only").children(
                state === "right" ? "Right: " : state === "wrong" ? "Wrong: " : "Not answered: "
              ),
              h.span.class("qn").children(`Q${number}`),
              " ",
              question.title,
              elapsed === undefined ? null : h.span.class("review-time").children(` · ${formatSeconds(elapsed)}`)
            )
          )
        })
      )
    ),
    summary.unanswered.length === 0 ? null : h.div.class("unanswered").children(
      h.h3.class("section-label").children(`Not answered yet (${summary.unanswered.length})`),
      h.ul.children(
        summary.unanswered.map((question) =>
          h.li.key(question.id).children(
            h.a.attr("href", AppRoute.SoloQuestion.href({ params: { number: numberOf(quiz, question.id) } })).children(
              `Q${numberOf(quiz, question.id)} ${question.title}`
            )
          )
        )
      )
    ),
    model.copied === "failed"
      ? h.div.class("share").children(
        h.label.attr("for", "share-text").children("The browser blocked copying. Select this text and copy it yourself:"),
        h.textarea.attr("id", "share-text").attr("readonly", "").attr("rows", "3").value(shareText(progress))
      )
      : null,
    h.div.class("actions").children(
      h.p.class("tally").attr("role", "status").children(
        model.copied === "copied" ? "Copied." : model.copied === "failed" ? "Copying was blocked." : ""
      ),
      h.div.class("nav-buttons").children(
        startOverDialog(h),
        h.button.attr("type", "button").class("btn", "btn-copy").on("click", SoloMessage.ClickedCopyScore() as M).children(
          model.copied === "copied" ? "Copied ✓" : "Copy my score"
        )
      )
    )
  )
}

/** The Solo page with its own Commands. It needs `QuizStorage` and the Router from above. */
export const Solo = SoloNoDeps.pipe(
  Component.provide(Layer.mergeAll(LoadProgress.layer, SaveProgress.layer, CopyScore.layer, Celebrate.layer))
)
