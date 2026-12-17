import { Effect, Layer, Schema } from "effect"
import { Command, Component, Head, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { CategoryChoice, categoryChoiceLabel, questionsFor } from "../../domain/Content.ts"
import { SecondsPerQuestion, type Settings } from "../../domain/Lobby.ts"
import { HostView } from "../../domain/LobbyView.ts"
import { quiz } from "../../domain/Quiz.ts"
import type { ClientMessage } from "../../protocol/Protocol.ts"
import {
  activityLine,
  awardsBoard,
  perfectRound,
  roundMoment,
  countdown,
  livePulse,
  LiveScreen,
  showLiveScreen,
  lobbyEvents,
  optionBoard,
  phaseLabel,
  podium,
  questionHeader,
  revealDetails,
  revealStats,
  scoreboard,
  SendToLobby,
  ticks
} from "../live/live.ts"
import { AppNavigation, AppRoute, quizHref } from "../routes.ts"
import { Celebrate } from "../services/Confetti.ts"
import { ConnectionEvent } from "../services/LobbyConnection.ts"
import { hostTokenKey, QuizStorage } from "../services/QuizStorage.ts"
import { actionButton, UiSegmentedControl, UiSegmentedControlIndicator, UiSegmentedControlItem } from "../ui/sdk.ts"
import { encodeQr, qrSvgPath } from "../ui/qr.ts"
import { liveRegion, localeSetup, markup } from "../ui/views.ts"

export const HostMessage = UiSchema.TaggedEnum({
  LoadedHostToken: { token: Schema.NullOr(Schema.String) },
  ChangedConnection: { event: ConnectionEvent, at: Schema.Finite },
  Ticked: { now: Schema.Finite },
  ChoseCategory: { category: CategoryChoice },
  ChoseSeconds: { seconds: SecondsPerQuestion },
  ClickedStart: {},
  ClickedReveal: {},
  ClickedNext: {}
})
export type HostMessage = typeof HostMessage.Type

export class LoadHostToken extends Command.Service<LoadHostToken>()("footgun-quiz/host/LoadHostToken", {
  args: { code: Schema.String },
  success: HostMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const storage = yield* QuizStorage
    return ({ code }) => storage.get(hostTokenKey(code)).pipe(Effect.map((token) => HostMessage.LoadedHostToken({ token })))
  }))
}

const HostModel = Schema.Struct({
  token: Schema.Literals(["loading", "missing", "present"]),
  hostToken: Schema.NullOr(Schema.String),
  connection: Schema.Literals(["connecting", "open", "lost", "ended"]),
  retryInMs: Schema.Int,
  endedReason: Schema.String,
  view: Schema.NullOr(HostView),
  /** Server time minus local time, from the last snapshot. */
  offset: Schema.Finite,
  now: Schema.Finite,
  error: Schema.NullOr(Schema.String),
  announcement: Schema.String
})
type HostModel = typeof HostModel.Type

const SECONDS: ReadonlyArray<SecondsPerQuestion> = SecondsPerQuestion.literals

export const HostNoDeps = Html.component({
  name: "Host",
  props: Schema.Struct({ code: Schema.String }),
  model: HostModel,
  message: HostMessage
}).make({
  init: ($) =>
    $.set({
      token: "loading",
      hostToken: null,
      connection: "connecting",
      retryInMs: 0,
      endedReason: "",
      view: null,
      offset: 0,
      now: 0,
      error: null,
      announcement: ""
    }).run(LoadHostToken.make({ code: $.props.code })),

  update: ($, message) => {
    const send = (outgoing: ClientMessage) =>
      $.evolve({ error: null }).run(SendToLobby.make({ code: $.props.code, message: outgoing }))
    const settings = $.model.view?.settings
    switch (message._tag) {
      case "LoadedHostToken":
        return $.evolve({ token: message.token === null ? "missing" : "present", hostToken: message.token })
      case "Ticked":
        return $.evolve({ now: message.now })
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
              endedReason: event.code === 4003
                ? "This host link is not valid for this lobby."
                : "This lobby does not exist any more. Lobbies close 2 hours after their last move."
            })
          case "Received": {
            const incoming = event.message
            if (incoming._tag === "Snapshot" && incoming.view._tag === "Host") {
              const view = incoming.view.view
              const before = $.model.view?.phase
              const phase = view.phase
              const announcement = before?._tag === phase._tag &&
                  (phase._tag !== "Question" || (before._tag === "Question" && before.question.number === phase.question.number))
                ? $.model.announcement
                : phaseLabel(phase)
              const updated = $.evolve({
                view: () => view,
                offset: view.serverNow - message.at,
                now: message.at,
                announcement
              })
              const synced = settings?.category === view.settings.category ? updated : updated.run(
                AppNavigation.Host.replace({
                  params: { code: $.props.code },
                  search: { quiz: view.settings.category }
                }).pipe(Command.asNoop)
              )
              const next = before?._tag === phase._tag ? synced : synced.run(showLiveScreen())
              if (phase._tag === "Reveal" && before?._tag === "Question" &&
                perfectRound(phase.revealed.correctCount, view.standings.length)) {
                return next.run(Celebrate.make({ intensity: "sweep" }))
              }
              return phase._tag === "Finished" && before?._tag !== "Finished"
                ? next.run(Celebrate.make({ intensity: "victory" }))
                : next
            }
            if (incoming._tag === "Rejected") return $.evolve({ error: incoming.message })
            if (incoming._tag === "Closed") return $.evolve({ connection: "ended", endedReason: incoming.reason })
            return $.model
          }
        }
      }
      case "ChoseCategory":
        return settings === undefined || settings.category === message.category
          ? $.model
          : send({ _tag: "Configure", category: message.category, seconds: settings.seconds })
      case "ChoseSeconds":
        return settings === undefined || settings.seconds === message.seconds
          ? $.model
          : send({ _tag: "Configure", category: settings.category, seconds: message.seconds })
      case "ClickedStart":
        return send({ _tag: "Start" })
      case "ClickedReveal":
        return send({ _tag: "RevealNow" })
      case "ClickedNext":
        return send({ _tag: "Next" })
    }
  },

  subscriptions: ({ model, props }) => [
    model.hostToken !== null && model.connection !== "ended" &&
    Subscription.make("lobby", [props.code, model.hostToken], ([code, hostToken]) =>
      lobbyEvents(
        code,
        Effect.succeed<ClientMessage>({ _tag: "HostHello", hostToken }),
        (event, at) => HostMessage.ChangedConnection({ event, at })
      )),
    model.view?.phase._tag === "Question" && Subscription.make("tick", ticks((now) => HostMessage.Ticked({ now })))
  ],

  head: ({ props }) => [Head.title(`Host · ${props.code}`)],

  view: (h, model) => {
    const code = h.props.code
    const joinUrl = `${globalThis.location?.origin ?? ""}${AppRoute.Play.href({ params: { code } })}`
    const status = model.connection === "lost"
      ? h.p.class("note-banner").attr("role", "status").children(
        `Connection lost. Trying again in ${Math.ceil(model.retryInMs / 1000)} s…`
      )
      : null

    if (model.token === "missing") {
      return h.section.class("card").children(
        h.h1.class("page-title").children(`Lobby ${code}`),
        h.p.children(
          "This browser does not have the host key for this lobby. Only the browser that created a lobby can host it."
        ),
        h.p.children(h.a.attr("href", AppRoute.Home.href()).children("Host a new game"))
      )
    }
    if (model.connection === "ended") {
      return h.section.class("card").children(
        h.h1.class("page-title").children(`Lobby ${code}`),
        h.p.attr("role", "alert").children(model.endedReason),
        h.p.children(h.a.attr("href", AppRoute.Home.href()).children("Back to the start"))
      )
    }
    const view = model.view
    if (view === null) {
      return h.section.class("card").children(h.p.class("muted").attr("role", "status").children("Connecting to the lobby…"))
    }

    const error = model.error === null ? null : h.p.class("error").attr("role", "alert").children(model.error)
    const phase = view.phase

    const body = phase._tag === "Lobby"
      ? lobbyScreen(h, { code, joinUrl, view })
      : phase._tag === "Question"
      ? h.section.class("card", "stage").attr("aria-labelledby", "host-q").children(
        questionHeader(h, phase.question),
        localeSetup(h, "reference"),
        countdown(h, {
          deadline: phase.deadline,
          startedAt: phase.startedAt,
          now: model.now,
          offset: model.offset,
          activity: phase.activity
        }),
        h.h2.attr("id", "host-q").class("question").children(markup(h, phase.question.prompt)),
        activityLine(h, phase.activity),
        optionBoard(h, phase.question, null),
        livePulse(h, {
          answered: phase.answered,
          expected: phase.expected,
          switches: phase.switches,
          avgElapsedMs: phase.avgElapsedMs,
          activity: phase.activity,
          standings: view.standings
        }),
        h.div.class("actions").children(
          h.p.class("tally").attr("aria-live", "polite").children(`${phase.answered} of ${phase.expected} answered`),
          actionButton(h, "Reveal now", HostMessage.ClickedReveal())
        )
      )
      : phase._tag === "Reveal"
      ? h.section.class("card", "stage").attr("aria-labelledby", "host-q").children(
        questionHeader(h, phase.question),
        localeSetup(h, "reference"),
        h.h2.attr("id", "host-q").class("question").children(markup(h, phase.question.prompt)),
        roundMoment(h, phase, view.standings.length),
        optionBoard(h, phase.question, phase.revealed),
        revealStats(h, phase.revealed),
        revealDetails(h, phase.revealed),
        scoreboard(h, view.standings, {
          limit: 5,
          label: "Top 5",
          questionCount: phase.question.number,
          showRoundDelta: true
        }),
        h.div.class("actions").children(
          h.p.class("tally").children(`${phase.answered} answered`),
          actionButton(h, phase.isLast ? "Show the podium" : "Next question →", HostMessage.ClickedNext())
        )
      )
      : h.section.class("card", "stage").attr("aria-labelledby", "final-heading").children(
        h.p.class("eyebrow").children(`Lobby ${code} · game over`),
        h.h2.attr("id", "final-heading").class("page-title").children("Final scores"),
        podium(h, view.standings),
        awardsBoard(h, phase.stats),
        scoreboard(h, view.standings, { questionCount: view.questionCount }),
        h.p.children(h.a.attr("href", AppRoute.Home.href()).class("btn").children("Host another game"))
      )

    return h.div.ref(LiveScreen).class("live", "host").children(status, error, body, liveRegion(h, model.announcement))
  }
})

const lobbyScreen = <M extends HostMessage>(h: Html.H<M>, options: {
  readonly code: string
  readonly joinUrl: string
  readonly view: HostView
}) => {
  const { view } = options
  const settings: Settings = view.settings
  const players = view.standings
  const qr = qrSvgPath(encodeQr(options.joinUrl))
  return h.section.class("card", "lobby").attr("aria-labelledby", "lobby-heading").children(
    h.p.class("eyebrow").children("Host a live game · shared screen"),
    h.h1.attr("id", "lobby-heading").class("page-title").children("Join at ", h.span.class("mono").children(options.joinUrl.replace(/^https?:\/\//, ""))),
    h.div.class("join-hero").children(
      h.div.class("join-qr").children(
        h.svg
          .class("qr-svg")
          .attr("viewBox", qr.viewBox)
          .attr("role", "img")
          .attr("aria-label", `QR code to join lobby ${options.code} at ${options.joinUrl}`)
          .children(h.path.attr("d", qr.path).attr("fill", "currentColor")),
        h.span.class("join-label").children("Scan with your phone")
      ),
      h.div.class("join-code").children(
        h.span.class("join-label").children("Or enter code"),
        h.span.class("code").attr("aria-label", options.code.split("").join(" ")).children(options.code)
      )
    ),
    localeSetup(h, "intro"),
    h.div.class("controls").children(
      h.div.class("control").children(
        h.span.class("control-label").attr("id", "host-category").children("Quiz selection"),
        UiSegmentedControl(h)
          .class("segmented")
          .attr("aria-labelledby", "host-category")
          .value(settings.category)
          .on("valuechange", ({ value }) =>
            Schema.is(CategoryChoice)(value) ? HostMessage.ChoseCategory({ category: value }) as M : undefined)
          .children(
            UiSegmentedControlIndicator(h).class("segmented-indicator"),
            CategoryChoice.literals.map((choice) =>
              UiSegmentedControlItem(h).key(choice).class("segment").attr("value", choice).children(
                categoryChoiceLabel[choice],
                h.span.class("segment-count").children(
                  ` ${questionsFor(quiz, choice).length}`
                )
              )
            )
          )
      ),
      h.div.class("control").children(
        h.span.class("control-label").attr("id", "host-seconds").children("Time per question"),
        UiSegmentedControl(h)
          .class("segmented")
          .attr("aria-labelledby", "host-seconds")
          .value(String(settings.seconds))
          .on("valuechange", ({ value }) => {
            const seconds = Number(value)
            return Schema.is(SecondsPerQuestion)(seconds) ? HostMessage.ChoseSeconds({ seconds }) as M : undefined
          })
          .children(
            UiSegmentedControlIndicator(h).class("segmented-indicator"),
            SECONDS.map((seconds) =>
              UiSegmentedControlItem(h).key(String(seconds)).class("segment").attr("value", String(seconds)).children(
                seconds === 45 ? "45 s" : seconds === 60 ? "1 min" : "1 min 30 s"
              )
            )
          )
      )
    ),
    h.a.class("text-action").attr("href", quizHref(settings.category)).attr("target", "_blank")
      .attr("rel", "noopener").children(`Open ${categoryChoiceLabel[settings.category]} in Solo ↗`),
    h.div.children(
      h.h2.class("section-label").children(
        players.length === 0 ? "No players yet" : `${players.length} ${players.length === 1 ? "player" : "players"}`
      ),
      players.length === 0
        ? h.p.class("muted").children("Players join on their phone with the code above.")
        : h.ul.class("players").children(
          players.map((player) =>
            h.li.key(player.id).class(!player.connected && "is-away").children(
              player.name,
              player.connected ? null : h.span.class("away").children(" · away")
            )
          )
        )
    ),
    h.div.class("actions").children(
      h.p.class("tally").children(
        "Keep this tab open: it is the host screen. Share it on a big screen."
      ),
      actionButton(h, "Start the game", HostMessage.ClickedStart() as M, undefined, players.length === 0)
    )
  )
}

export const Host = HostNoDeps.pipe(
  Component.provide(Layer.mergeAll(LoadHostToken.layer, SendToLobby.layer, Celebrate.layer))
)
