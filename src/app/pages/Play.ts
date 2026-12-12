import { Effect, Layer, Schema } from "effect"
import { Command, Component, Head, Subscription, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { AnswerIndex } from "../../domain/Content.ts"
import { MAX_NAME_LENGTH } from "../../domain/Lobby.ts"
import { PlayerView } from "../../domain/LobbyView.ts"
import type { ClientMessage } from "../../protocol/Protocol.ts"
import {
  awardsBoard,
  countdown,
  formatSeconds,
  livePulse,
  lobbyEvents,
  phaseLabel,
  podium,
  questionHeader,
  revealDetails,
  revealStats,
  scoreboard,
  SendToLobby,
  ticks
} from "../live/live.ts"
import { AppRoute } from "../routes.ts"
import { Celebrate } from "../services/Confetti.ts"
import { ConnectionEvent } from "../services/LobbyConnection.ts"
import { playerTokenKey, QuizStorage } from "../services/QuizStorage.ts"
import { answerList, liveRegion, markup, verdictStatus } from "../ui/views.ts"

export const PlayMessage = UiSchema.TaggedEnum({
  ChangedConnection: { event: ConnectionEvent, at: Schema.Finite },
  Ticked: { now: Schema.Finite },
  UpdatedName: { name: Schema.String },
  SubmittedJoin: {},
  PickedAnswer: { choice: AnswerIndex },
  ChoseDisplayMode: { mode: Schema.Literals(["compact", "full"]) },
  DismissedRemotePrompt: {}
})
export type PlayMessage = typeof PlayMessage.Type

/** Keeps a player's token for this lobby, so a reload reconnects them. */
export class SavePlayerToken extends Command.Service<SavePlayerToken>()("footgun-quiz/play/SavePlayerToken", {
  args: { code: Schema.String, token: Schema.NullOr(Schema.String) }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const storage = yield* QuizStorage
    return ({ code, token }) =>
      token === null ? storage.remove(playerTokenKey(code)) : storage.set(playerTokenKey(code), token)
  }))
}

const PlayModel = Schema.Struct({
  connection: Schema.Literals(["connecting", "open", "lost", "ended"]),
  retryInMs: Schema.Int,
  endedReason: Schema.String,
  joined: Schema.Boolean,
  view: Schema.NullOr(PlayerView),
  name: Schema.String,
  joining: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  offset: Schema.Finite,
  now: Schema.Finite,
  announcement: Schema.String,
  displayMode: Schema.Literals(["auto", "compact", "full"]),
  dismissedRemotePrompt: Schema.Boolean
})
type PlayModel = typeof PlayModel.Type

const ANSWER_KEYS = ["a", "b", "c", "d"].flatMap((letter, choice) => [
  { key: letter, message: PlayMessage.PickedAnswer({ choice }) },
  { key: letter.toUpperCase(), shift: true, message: PlayMessage.PickedAnswer({ choice }) },
  { key: String(choice + 1), message: PlayMessage.PickedAnswer({ choice }) }
])

/** What a fresh view means for the screen reader: a new phase, or the player's result. */
const announce = (before: PlayerView | null, view: PlayerView): string | undefined => {
  const phase = view.phase
  if (before?.phase._tag === phase._tag) {
    if (phase._tag !== "Question" || before.phase._tag !== "Question") return undefined
    if (before.phase.question.number === phase.question.number) return undefined
  }
  if (phase._tag === "Reveal" && view.me.result !== null) {
    return view.me.result.correct
      ? `Right! ${view.me.result.points} points. You are in place ${view.me.place}.`
      : `${view.me.result.choice === null ? "No answer." : "Not quite."} You are in place ${view.me.place}.`
  }
  return phaseLabel(phase)
}

export const PlayNoDeps = Html.component({
  name: "Play",
  props: Schema.Struct({ code: Schema.String }),
  model: PlayModel,
  message: PlayMessage
}).make({
  init: () => ({
    connection: "connecting" as const,
    retryInMs: 0,
    endedReason: "",
    joined: false,
    view: null,
    name: "",
    joining: false,
    error: null,
    offset: 0,
    now: 0,
    announcement: "",
    displayMode: "auto" as const,
    dismissedRemotePrompt: false
  }),

  update: ($, message) => {
    const code = $.props.code
    const send = (outgoing: ClientMessage) => SendToLobby.make({ code, message: outgoing })
    switch (message._tag) {
      case "Ticked":
        return $.evolve({ now: message.now })
      case "ChoseDisplayMode":
        return $.evolve({
          displayMode: message.mode,
          dismissedRemotePrompt: true,
          announcement: message.mode === "full" ? "Full game UI enabled on your screen." : "Compact player view enabled."
        })
      case "DismissedRemotePrompt":
        return $.evolve({ displayMode: "compact", dismissedRemotePrompt: true })
      case "UpdatedName":
        return $.evolve({ name: message.name })
      case "SubmittedJoin": {
        const name = $.model.name.trim()
        if (name.length === 0) return $.evolve({ error: "Type a name first." })
        return $.evolve({ joining: true, error: null }).run(send({ _tag: "Join", name }))
      }
      case "PickedAnswer": {
        const view = $.model.view
        if (view === null || view.phase._tag !== "Question" || view.me.answer === message.choice) return $.model
        const switched = view.me.answer !== null
        // Shows the choice at once; the next snapshot confirms it.
        return $.evolve({
          view: () => ({ ...view, me: { ...view.me, answer: message.choice } }),
          announcement: switched ? "Answer switched." : "Answer locked in."
        }).run(send({ _tag: "Answer", questionIndex: view.phase.question.number - 1, choice: message.choice }))
      }
      case "ChangedConnection": {
        const event = message.event
        switch (event._tag) {
          case "Connected":
            return $.evolve({ connection: "open", now: message.at })
          case "Lost":
            return $.evolve({ connection: "lost", retryInMs: event.retryInMs })
          case "Ended":
            return $.evolve({
              connection: "ended",
              endedReason: "This lobby does not exist any more. Check the code with your host."
            })
          case "Received": {
            const incoming = event.message
            switch (incoming._tag) {
              case "Welcome":
                return $.evolve({ joined: true, joining: false, error: null }).run(
                  SavePlayerToken.make({ code, token: incoming.playerToken })
                )
              case "Snapshot": {
                if (incoming.view._tag !== "Player") return $.model
                const before = $.model.view
                const view = incoming.view.view
                const phaseChanged = before?.phase._tag !== view.phase._tag ||
                  (before?.phase._tag === "Reveal" && view.phase._tag === "Reveal" &&
                    before.phase.question.number !== view.phase.question.number)
                const next = $.evolve({
                  view: () => view,
                  joined: true,
                  offset: view.serverNow - message.at,
                  now: message.at,
                  announcement: announce(before, view) ?? $.model.announcement
                })
                if (phaseChanged && view.phase._tag === "Reveal" && view.me.result?.correct === true) {
                  return next.run(Celebrate.make({ intensity: "burst" }))
                }
                if (phaseChanged && view.phase._tag === "Finished" && view.me.place === 1) {
                  return next.run(Celebrate.make({ intensity: "victory" }))
                }
                return next
              }
              case "Rejected":
                if (incoming.code === "UnknownPlayer") {
                  return $.evolve({ joined: false, view: null, joining: false, error: incoming.message }).run(
                    SavePlayerToken.make({ code, token: null })
                  )
                }
                return $.evolve({ joining: false, error: incoming.message })
              case "Closed":
                return $.evolve({ connection: "ended", endedReason: incoming.reason })
              default:
                return $.model
            }
          }
        }
      }
    }
  },

  subscriptions: ({ model, props }) => {
    const phase = model.view?.phase
    return [
      model.connection !== "ended" &&
      Subscription.make("lobby", props.code, (code) =>
        lobbyEvents(
          code,
          Effect.gen(function*() {
            const storage = yield* QuizStorage
            const token = yield* storage.get(playerTokenKey(code))
            return token === null ? null : ({ _tag: "Rejoin", playerToken: token } as const)
          }),
          (event, at) => PlayMessage.ChangedConnection({ event, at })
        )),
      phase?._tag === "Question" && Subscription.make("tick", ticks((now) => PlayMessage.Ticked({ now }))),
      phase?._tag === "Question" &&
      HtmlSubscription.shortcuts(ANSWER_KEYS, { capture: true })
    ]
  },

  head: ({ props }) => [Head.title(`Play · ${props.code}`)],

  view: (h, model) => {
    const code = h.props.code
    const status = model.connection === "lost"
      ? h.p.class("note-banner").attr("role", "status").children(
        `Connection lost. Trying again in ${Math.ceil(model.retryInMs / 1000)} s…`
      )
      : null
    const error = model.error === null ? null : h.p.class("error").attr("role", "alert").children(model.error)

    if (model.connection === "ended") {
      return h.section.class("card").children(
        h.h1.class("page-title").children(`Lobby ${code}`),
        h.p.attr("role", "alert").children(model.endedReason),
        h.p.children(h.a.attr("href", AppRoute.Home.href()).children("Back to the start"))
      )
    }

    const view = model.view
    const body = !model.joined || view === null
      ? joinForm(h, model, code)
      : playScreen(h, model, view)

    return h.div.class("live", "play").children(status, error, body, liveRegion(h, model.announcement))
  }
})

const joinForm = <M extends PlayMessage>(h: Html.H<M>, model: PlayModel, code: string) =>
  h.section.class("card", "join").attr("aria-labelledby", "join-heading").children(
    h.p.class("eyebrow").children(`Lobby ${code}`),
    h.h1.attr("id", "join-heading").class("page-title").children("Join the game"),
    model.connection === "connecting"
      ? h.p.class("muted").attr("role", "status").children("Connecting…")
      : null,
    h.form.class("join-form").on("submit", PlayMessage.SubmittedJoin() as M).children(
      h.label.attr("for", "player-name").children("Your name"),
      h.div.class("join-row").children(
        h.input
          .attr("id", "player-name")
          .attr("name", "nickname")
          .attr("autocomplete", "nickname")
          .attr("maxlength", String(MAX_NAME_LENGTH))
          .attr("required", "")
          .attr("aria-describedby", "name-hint")
          .value(model.name)
          .on("input", ({ value }) => PlayMessage.UpdatedName({ name: value }) as M),
        h.button.attr("type", "submit").class("btn").attr("aria-disabled", model.joining ? "true" : undefined).children(
          model.joining ? "Joining…" : "Join"
        )
      ),
      h.p.attr("id", "name-hint").class("hint").children(
        `1 to ${MAX_NAME_LENGTH} characters. Everybody in the lobby sees it.`
      )
    )
  )

const playScreen = <M extends PlayMessage>(h: Html.H<M>, model: PlayModel, view: PlayerView) => {
  const phase = view.phase
  const me = view.me
  const fullUi = model.displayMode === "full"
  const showRemotePrompt = me.sameNetwork === false && model.displayMode === "auto" && !model.dismissedRemotePrompt

  const header = h.div.class("player-bar").children(
    h.p.class("eyebrow").children(
      `${me.name} · ${me.score} points`,
      view.standings.length > 1 ? ` · place ${me.place} of ${view.standings.length}` : ""
    ),
    h.button
      .attr("type", "button")
      .class("mode-toggle")
      .attr("aria-pressed", fullUi ? "true" : "false")
      .on("click", PlayMessage.ChoseDisplayMode({ mode: fullUi ? "compact" : "full" }) as M)
      .children(fullUi ? "Full UI: On" : "Full UI")
  )

  const remotePrompt = showRemotePrompt
    ? h.div.class("remote-banner").attr("role", "region").attr("aria-label", "Remote screen prompt").children(
      h.p.children(
        "Different network from the host — not looking at the shared screen? Show round stats and live standings on your screen too."
      ),
      h.div.class("remote-actions").children(
        h.button
          .attr("type", "button")
          .class("btn", "btn-sm")
          .on("click", PlayMessage.ChoseDisplayMode({ mode: "full" }) as M)
          .children("Show full UI"),
        h.button
          .attr("type", "button")
          .class("btn", "btn-quiet", "btn-sm")
          .on("click", PlayMessage.DismissedRemotePrompt() as M)
          .children("Keep compact")
      )
    )
    : null

  switch (phase._tag) {
    case "Lobby":
      return h.section.class("card").attr("aria-labelledby", "wait-heading").children(
        header,
        remotePrompt,
        h.h1.attr("id", "wait-heading").class("page-title").children(`You are in, ${me.name}.`),
        h.p.children("Wait for the host to start. Keep this page open."),
        h.ul.class("players").attr("aria-label", "Players").children(
          view.standings.map((player) => h.li.key(player.id).class(player.id === me.id && "is-you").children(player.name))
        )
      )
    case "Question": {
      const othersAnswered = phase.activity.filter((item) => item.playerId !== me.id)
      const firstOther = othersAnswered[0]
      return h.section.class("card", "stage").attr("aria-labelledby", "play-q").children(
        header,
        remotePrompt,
        questionHeader(h, phase.question),
        countdown(h, {
          deadline: phase.deadline,
          startedAt: phase.startedAt,
          now: model.now,
          offset: model.offset,
          activity: phase.activity,
          highlight: me.id
        }),
        me.answer === null && firstOther !== undefined
          ? h.p.class("pressure-line").attr("role", "status").children(
            othersAnswered.length === 1
              ? `${firstOther.name} locked in at ${formatSeconds(firstOther.elapsedMs)} — pick fast for more speed points!`
              : `${othersAnswered.length} others already locked in (${firstOther.name} at ${formatSeconds(firstOther.elapsedMs)})!`
          )
          : null,
        h.h2.attr("id", "play-q").class("question").children(markup(h, phase.question.prompt)),
        answerList(h, {
          label: "Answers",
          options: phase.question.options,
          picked: me.answer,
          answer: null,
          locked: false,
          pick: (choice) => PlayMessage.PickedAnswer({ choice }) as M
        }),
        h.p.class("tally").children(
          me.answer === null
            ? "Pick an answer. You can switch until everyone answers or time runs out."
            : "Locked in — pick another option to switch before the reveal."
        ),
        livePulse(h, {
          answered: phase.answered,
          expected: phase.expected,
          switches: phase.switches,
          avgElapsedMs: phase.avgElapsedMs,
          activity: phase.activity,
          standings: view.standings,
          highlight: me.id,
          pressure: me.answer === null
        })
      )
    }
    case "Reveal": {
      const result = me.result
      const right = result?.correct === true
      const switchNote = result?.switchedOutcome === "saved"
        ? "Clutch switch! Changing your answer paid off."
        : result?.switchedOutcome === "overthought"
        ? "Overthought it — your first pick was right."
        : null
      return h.section.class("card", "stage").attr("aria-labelledby", "play-q").children(
        header,
        remotePrompt,
        questionHeader(h, phase.question),
        h.div.class("feedback", "result", !right && "is-wrong").children(
          h.div.class("verdict").children(
            h.strong.class("stamp").children(right ? "Right!" : result?.choice === null ? "No answer." : "Not quite."),
            result !== null && result.streak >= 2
              ? h.span.class("streak-pill").children(`🔥 ${result.streak} in a row`)
              : null,
            result !== null && result.placeDelta !== 0
              ? h.span.class("rank-delta", result.placeDelta > 0 ? "is-up" : "is-down").children(
                result.placeDelta > 0 ? `↑${result.placeDelta}` : `↓${Math.abs(result.placeDelta)}`
              )
              : null,
            h.span.class("status").children(verdictStatus(right))
          ),
          h.p.class("points-line").children(
            right && result !== null
              ? `+${result.points} pts (${result.basePoints} base + ${result.speedBonus} speed) · ${
                formatSeconds(result.elapsedMs)
              } · `
              : result?.choice === null
              ? "No answer in time · "
              : `No points · ${formatSeconds(result?.elapsedMs ?? 0)} · `,
            `Place ${me.place} of ${view.standings.length}.`
          ),
          switchNote === null ? null : h.p.class("switch-note").children(switchNote)
        ),
        h.h2.attr("id", "play-q").class("question").children(markup(h, phase.question.prompt)),
        answerList(h, {
          label: "Answers",
          options: phase.question.options,
          picked: me.answer,
          answer: phase.revealed.answer,
          locked: true,
          pick: (choice) => PlayMessage.PickedAnswer({ choice }) as M,
          counts: phase.revealed.distribution
        }),
        fullUi ? revealStats(h, phase.revealed) : null,
        revealDetails(h, phase.revealed),
        fullUi
          ? scoreboard(h, view.standings, {
            limit: 5,
            label: "Top 5",
            highlight: me.id,
            questionCount: phase.question.number,
            showRoundDelta: true
          })
          : null
      )
    }
    case "Finished":
      return h.section.class("card", "stage").attr("aria-labelledby", "final-heading").children(
        header,
        h.h1.attr("id", "final-heading").class("page-title").children(
          me.place === 1 ? "You won!" : `You finished in place ${me.place}.`
        ),
        podium(h, view.standings),
        awardsBoard(h, phase.stats),
        scoreboard(h, view.standings, { highlight: me.id, questionCount: view.questionCount }),
        h.p.children(h.a.attr("href", AppRoute.Solo.href()).children("Play the full quiz solo, with every proof"))
      )
  }
}

export const Play = PlayNoDeps.pipe(
  Component.provide(Layer.mergeAll(SavePlayerToken.layer, SendToLobby.layer, Celebrate.layer))
)
