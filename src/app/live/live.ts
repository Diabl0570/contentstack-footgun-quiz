import { Clock, Effect, Schema, Stream } from "effect"
import { Command } from "effect/ui"
import { Html } from "effect/ui/html"
import { proofKindLabel } from "../../domain/Content.ts"
import type { OpenQuestion, PhaseView, Revealed, StandingView } from "../../domain/LobbyView.ts"
import { ClientMessage } from "../../protocol/Protocol.ts"
import { type ConnectionEvent, LobbyConnection } from "../services/LobbyConnection.ts"
import { LETTERS, markup, proofBlock } from "../ui/views.ts"

/** Sends one message to the lobby's open socket. It is silent: the lobby answers with a snapshot. */
export class SendToLobby extends Command.Service<SendToLobby>()("footgun-quiz/live/SendToLobby", {
  args: { code: Schema.String, message: ClientMessage }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const connection = yield* LobbyConnection
    return ({ code, message }) => connection.send(code, message).pipe(Effect.asVoid)
  }))
}

/**
 * The lobby's connection events, each stamped with the local time it
 * arrived, so a view can line its countdown up with the server's clock.
 */
export const lobbyEvents = <Msg, R>(
  code: string,
  hello: Effect.Effect<ClientMessage | null, never, R>,
  toMessage: (event: ConnectionEvent, at: number) => Msg
) =>
  Stream.unwrap(Effect.gen(function*() {
    const connection = yield* LobbyConnection
    const context = yield* Effect.context<R>()
    return connection.events(code, Effect.provideContext(hello, context)).pipe(
      Stream.mapEffect((event) => Effect.map(Clock.currentTimeMillis, (at) => toMessage(event, at)))
    )
  }))

/** A clock tick four times a second, for countdowns. */
export const ticks = <Msg>(toMessage: (now: number) => Msg) =>
  Stream.tick("250 millis").pipe(Stream.mapEffect(() => Effect.map(Clock.currentTimeMillis, toMessage)))

/** Whole seconds left before `deadline` (server time), given the clock offset to the server. */
export const secondsLeft = (deadline: number, now: number, offset: number): number =>
  Math.max(0, Math.ceil((deadline - (now + offset)) / 1000))

export const countdown = <M>(h: Html.H<M>, options: {
  readonly deadline: number
  readonly startedAt: number
  readonly now: number
  readonly offset: number
}) => {
  const total = Math.max(1, options.deadline - options.startedAt)
  const left = secondsLeft(options.deadline, options.now, options.offset)
  const fraction = Math.min(1, Math.max(0, (options.deadline - (options.now + options.offset)) / total))
  return h.div.class("countdown", left <= 5 && "is-low").children(
    h.span.class("countdown-number").attr("aria-hidden", "true").children(String(left)),
    h.span.class("sr-only").children(`${left} seconds left`),
    h.div.class("countdown-bar").attr("aria-hidden", "true").children(
      h.span.style({ transform: `scaleX(${fraction.toFixed(3)})` })
    )
  )
}

export const questionHeader = <M>(h: Html.H<M>, question: OpenQuestion) =>
  h.div.class("card-meta").children(
    h.span.class("round").children(question.topic),
    h.span.class("count").children(`Question ${question.number} of ${question.total}`)
  )

/** The options as the host's screen shows them: letters, text and, after the reveal, the spread. */
export const optionBoard = <M>(h: Html.H<M>, question: OpenQuestion, revealed: Revealed | null) => {
  const most = revealed === null ? 0 : Math.max(1, ...revealed.distribution)
  return h.ol.class("board").attr("aria-label", "Answers").children(
    question.options.map((text, index) => {
      const count = revealed?.distribution[index] ?? 0
      const isAnswer = revealed?.answer === index
      return h.li.key(String(index)).class(
        "board-option",
        `tone-${index}`,
        revealed !== null && (isAnswer ? "is-right" : "is-dim")
      ).children(
        h.span.class("key").attr("aria-hidden", "true").children(LETTERS[index] ?? ""),
        h.span.class("txt").children(markup(h, text), isAnswer ? h.span.class("sr-only").children(", correct answer") : null),
        revealed === null ? null : h.span.class("bar").attr("aria-hidden", "true").children(
          h.span.style({ transform: `scaleX(${(count / most).toFixed(3)})` })
        ),
        revealed === null
          ? null
          : h.span.class("count").children(String(count), h.span.class("sr-only").children(count === 1 ? " player" : " players"))
      )
    })
  )
}

export const revealDetails = <M>(h: Html.H<M>, revealed: Revealed) =>
  h.div.class("feedback", "reveal").children(
    h.div.class("verdict").children(
      h.strong.class("stamp").children(`The answer is ${LETTERS[revealed.answer]}.`),
      h.span.class("status").children(
        revealed.reason === "deadline"
          ? "Time is up."
          : revealed.reason === "all-answered"
          ? "Everybody answered."
          : "The host revealed it."
      )
    ),
    h.p.children(markup(h, revealed.explain)),
    revealed.note === "" ? null : h.p.class("note").children(h.strong.children("Note: "), markup(h, revealed.note)),
    proofBlock(h, revealed),
    h.p.class("sr-only").children(`Proof: ${proofKindLabel[revealed.kind]}`)
  )

export const scoreboard = <M>(h: Html.H<M>, standings: ReadonlyArray<StandingView>, options: {
  readonly highlight?: string | undefined
  readonly limit?: number | undefined
  readonly label?: string | undefined
}) =>
  h.div.class("scoreboard").children(
    h.h3.class("section-label").children(options.label ?? "Scoreboard"),
    h.ol.class("standings").children(
      standings.slice(0, options.limit ?? standings.length).map((standing) =>
        h.li.key(standing.id).class(standing.id === options.highlight && "is-you", !standing.connected && "is-away")
          .children(
            h.span.class("place").children(`${standing.place}.`),
            h.span.class("name").children(
              standing.name,
              standing.id === options.highlight ? h.span.class("sr-only").children(" (you)") : null,
              standing.connected ? null : h.span.class("away").children(" · away")
            ),
            h.span.class("points").children(`${standing.score}`, h.span.class("sr-only").children(" points"))
          )
      )
    )
  )

export const podium = <M>(h: Html.H<M>, standings: ReadonlyArray<StandingView>) =>
  h.ol.class("podium").attr("aria-label", "Podium").children(
    standings.slice(0, 3).map((standing) =>
      h.li.key(standing.id).class(`podium-${standing.place}`).children(
        h.span.class("podium-name").children(standing.name),
        h.span.class("podium-score").children(`${standing.score} pts`),
        h.span.class("podium-step").attr("aria-hidden", "true").children(String(standing.place))
      )
    )
  )

export const phaseLabel = (phase: PhaseView): string =>
  phase._tag === "Lobby"
    ? "Waiting for players"
    : phase._tag === "Question"
    ? `Question ${phase.question.number}`
    : phase._tag === "Reveal"
    ? `Answer ${phase.question.number}`
    : "Final scores"
