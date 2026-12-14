import { Clock, Effect, Schema, Stream } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import { proofKindLabel } from "../../domain/Content.ts"
import type { GameStats, LiveResponse, OpenQuestion, PhaseView, Revealed, StandingView } from "../../domain/LobbyView.ts"
import { percentage } from "../../domain/Rank.ts"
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

const initialsOf = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase()
  return (parts[0]?.slice(0, 2) ?? "?").toUpperCase()
}

export const countdown = <M>(h: Html.H<M>, options: {
  readonly deadline: number
  readonly startedAt: number
  readonly now: number
  readonly offset: number
  readonly activity?: ReadonlyArray<LiveResponse> | undefined
  readonly highlight?: string | undefined
}) => {
  const total = Math.max(1, options.deadline - options.startedAt)
  const totalSec = Math.round(total / 1000)
  const left = secondsLeft(options.deadline, options.now, options.offset)
  const fraction = Math.min(1, Math.max(0, (options.deadline - (options.now + options.offset)) / total))
  const activity = options.activity ?? []
  let lastPos = -100
  let alt = false

  return h.div.class("countdown", left <= 5 && "is-low").children(
    h.span.class("countdown-number").attr("aria-hidden", "true").children(String(left)),
    h.span.class("sr-only").children(`${left} seconds left`),
    h.div.class("countdown-track").children(
      h.div.class("countdown-timeline").children(
        h.div.class("countdown-bar").attr("aria-hidden", "true").children(
          h.span.style({ transform: `scaleX(${fraction.toFixed(3)})` })
        ),
        activity.length === 0
          ? null
          : h.ol.class("timeline-marks").attr("aria-label", "When players answered").children(
            activity.map((item, index) => {
              const pos = Math.min(98, Math.max(2, (item.elapsedMs / total) * 100))
              if (pos - lastPos < 6) alt = !alt
              else alt = false
              lastPos = pos
              const label = `${item.name} answered in ${formatSeconds(item.elapsedMs)}${
                item.switches > 0 ? ` (switched ${item.switches}x)` : ""
              }`
              return h.li
                .key(item.playerId)
                .class(
                  "timeline-mark",
                  index === 0 && "is-first",
                  item.playerId === options.highlight && "is-you",
                  item.switches > 0 && "is-switched",
                  alt && "is-alt"
                )
                .style({ left: `${pos.toFixed(2)}%` })
                .attr("title", label)
                .children(
                  h.span.class("mark-pin").attr("aria-hidden", "true").children(initialsOf(item.name)),
                  h.span.class("sr-only").children(label)
                )
            })
          )
      ),
      h.div.class("timeline-scale").attr("aria-hidden", "true").children(
        h.span.children("0 s"),
        h.span.children(`${Math.round(totalSec / 2)} s`),
        h.span.children(`${totalSec} s`)
      )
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
          h.span.style({ "--fill": (count / most).toFixed(3) })
        ),
        revealed === null
          ? null
          : h.span.class("count").children(String(count), h.span.class("sr-only").children(count === 1 ? " player" : " players"))
      )
    })
  )
}

export const formatSeconds = (ms: number): string => {
  const clamped = Math.max(0, ms)
  if (clamped >= 60_000) {
    const totalSeconds = Math.round(clamped / 1000)
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`
  }
  return `${(clamped / 1000).toFixed(1)} s`
}

export const LiveScreen = Html.ref("Live.screen", "div")
export const showLiveScreen = () =>
  HtmlCommand.scrollIntoView(LiveScreen, () => Component.noop, { block: "start" })

export const latestResponse = (activity: ReadonlyArray<LiveResponse>, viewer?: string) =>
  activity.findLast((item) => item.playerId !== viewer)

export const responseText = (item: LiveResponse) =>
  `${item.name} ${item.switches > 0 ? "switched at" : "answered in"} ${formatSeconds(item.elapsedMs)}`

export const activityLine = <M>(h: Html.H<M>, activity: ReadonlyArray<LiveResponse>, viewer?: string) => {
  const item = latestResponse(activity, viewer)
  return h.div.class("activity-line").attr("role", "status").attr("aria-atomic", "true").children(
    item === undefined
      ? "Waiting for other answers…"
      : h.span.key(`${item.playerId}-${item.switches}`).children(responseText(item))
  )
}

export const perfectRound = (correct: number, players: number) => players > 1 && correct === players

export const roundMoment = <M>(
  h: Html.H<M>, phase: Extract<PhaseView, { readonly _tag: "Reveal" }>, players: number, viewer?: string
) => {
  const item = latestResponse(phase.activity ?? [], viewer)
  const perfect = perfectRound(phase.revealed.correctCount, players)
  return h.div.class("round-moment", perfect && "is-perfect").children(
    perfect ? h.strong.children(`Perfect round! All ${players} players got it right.`) : null,
    item === undefined ? null : h.span.children(responseText(item))
  )
}

export const livePulse = <M>(h: Html.H<M>, options: {
  readonly answered: number
  readonly expected: number
  readonly switches: number
  readonly avgElapsedMs: number | null
  readonly activity: ReadonlyArray<LiveResponse>
  readonly standings: ReadonlyArray<StandingView>
  readonly highlight?: string | undefined
}) => {
  const denominator = Math.max(1, options.expected)
  const ratio = Math.min(1, options.answered / denominator)
  const answeredIds = new Set<string>(options.activity.map((item) => item.playerId))
  const waiting = options.standings.filter((player) => player.connected && !answeredIds.has(player.id))
  return h.section.class("live-pulse").attr("aria-label", "Live player activity").children(
    h.div.class("pulse-head").children(
      h.span.class("pulse-title").children(
        h.span.class("pulse-dot").attr("aria-hidden", "true"),
        `${options.answered} of ${options.expected} answered`
      ),
      h.div.class("pulse-metrics").children(
        options.avgElapsedMs === null ? null : h.span.class("pulse-metric").children(`avg ${formatSeconds(options.avgElapsedMs)}`),
        options.switches === 0
          ? null
          : h.span.class("pulse-metric", "is-switch").children(
            `${options.switches} ${options.switches === 1 ? "switch" : "switches"}`
          )
      )
    ),
    h.div.class("pulse-bar").attr("aria-hidden", "true").children(
      h.span.style({ "--fill": ratio.toFixed(3) })
    ),
    h.ul.class("pulse-chips").children(
      options.activity.map((item, index) =>
        h.li.key(item.playerId).class(
          "pulse-chip",
          "is-locked",
          item.playerId === options.highlight && "is-you",
          index === 0 && "is-first"
        ).children(
          h.span.class("chip-mark").attr("aria-hidden", "true").children("✓"),
          h.span.class("chip-name").children(item.name),
          h.span.class("chip-time").children(formatSeconds(item.elapsedMs)),
          index === 0 ? h.span.class("chip-tag", "is-first").children("First") : null,
          item.switches > 0
            ? h.span.class("chip-tag", "is-switch").children(item.switches === 1 ? "switched" : `switched ×${item.switches}`)
            : null
        )
      ),
      waiting.map((player) =>
        h.li.key(`wait:${player.id}`).class("pulse-chip", "is-waiting", player.id === options.highlight && "is-you").children(
          h.span.class("chip-name").children(player.name),
          h.span.class("chip-time").children("thinking…")
        )
      )
    )
  )
}

export const revealStats = <M>(h: Html.H<M>, revealed: Revealed) => {
  const accuracy = revealed.answeredCount === 0 ? 0 : percentage(revealed.correctCount, revealed.answeredCount)
  return h.div.class("stat-grid").attr("aria-label", "Round statistics").children(
    h.div.class("stat-tile").children(
      h.span.class("stat-label").children("Accuracy"),
      h.strong.class("stat-value").children(`${accuracy}%`),
      h.span.class("stat-sub").children(`${revealed.correctCount} of ${revealed.answeredCount} answered`)
    ),
    h.div.class("stat-tile").children(
      h.span.class("stat-label").children("Avg speed"),
      h.strong.class("stat-value").children(revealed.avgElapsedMs === null ? "–" : formatSeconds(revealed.avgElapsedMs)),
      h.span.class("stat-sub").children(
        revealed.switches === 0
          ? "no switches"
          : `${revealed.switches} answer ${revealed.switches === 1 ? "switch" : "switches"}`
      )
    ),
    h.div.class("stat-tile").children(
      h.span.class("stat-label").children("Fastest right"),
      h.strong.class("stat-value").children(
        revealed.fastestCorrect === null ? "Nobody" : formatSeconds(revealed.fastestCorrect.elapsedMs)
      ),
      h.span.class("stat-sub").children(revealed.fastestCorrect === null ? "tough footgun" : revealed.fastestCorrect.name)
    )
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
  readonly questionCount?: number | undefined
  readonly showRoundDelta?: boolean | undefined
}) =>
  h.div.class("scoreboard").children(
    h.h3.class("section-label").children(options.label ?? "Scoreboard"),
    h.ol.class("standings").children(
      standings.slice(0, options.limit ?? standings.length).map((standing) =>
        h.li.key(standing.id).class(standing.id === options.highlight && "is-you", !standing.connected && "is-away")
          .children(
            h.span.class("place").children(
              `${standing.place}.`,
              options.showRoundDelta && standing.placeDelta !== 0
                ? h.span.class("rank-delta", standing.placeDelta > 0 ? "is-up" : "is-down").children(
                  standing.placeDelta > 0 ? `↑${standing.placeDelta}` : `↓${Math.abs(standing.placeDelta)}`
                )
                : null
            ),
            h.span.class("name").children(
              standing.name,
              standing.streak >= 2
                ? h.span.class("streak-pill").attr("title", `${standing.streak} right in a row`).children(`🔥 ${standing.streak}`)
                : null,
              standing.id === options.highlight ? h.span.class("sr-only").children(" (you)") : null,
              standing.connected ? null : h.span.class("away").children(" · away")
            ),
            h.span.class("standing-meta").children(
              options.questionCount === undefined
                ? null
                : h.span.class("meta-chip").children(`${standing.correctCount}/${options.questionCount}`),
              standing.avgElapsedMs === null
                ? null
                : h.span.class("meta-chip").children(formatSeconds(standing.avgElapsedMs)),
              options.showRoundDelta && standing.lastPoints > 0
                ? h.span.class("round-gain").children(`+${standing.lastPoints}`)
                : null
            ),
            h.span.class("points").children(`${standing.score}`, h.span.class("sr-only").children(" points"))
          )
      )
    )
  )

export const awardsBoard = <M>(h: Html.H<M>, stats: GameStats) =>
  stats.awards.length === 0 && stats.hardestQuestion === null && stats.avgElapsedMs === null
    ? null
    : h.div.class("game-recap").children(
      stats.awards.length === 0
        ? null
        : h.div.children(
          h.h3.class("section-label").children("Awards"),
          h.ul.class("awards").children(
            stats.awards.map((award) =>
              h.li.key(award.id).class("award-card").children(
                h.span.class("award-title").children(award.title),
                h.strong.class("award-winner").children(award.winner),
                h.span.class("award-detail").children(award.detail)
              )
            )
          )
        ),
      stats.hardestQuestion === null && stats.easiestQuestion === null && stats.avgElapsedMs === null
        ? null
        : h.div.children(
          h.h3.class("section-label").children("Match highlights"),
          h.div.class("stat-grid").children(
            stats.hardestQuestion === null
              ? null
              : h.div.class("stat-tile").children(
                h.span.class("stat-label").children("Biggest trap"),
                h.strong.class("stat-value").children(`${stats.hardestQuestion.percent}% right`),
                h.span.class("stat-sub").children(`Q${stats.hardestQuestion.number} · ${stats.hardestQuestion.title}`)
              ),
            stats.easiestQuestion === null
              ? null
              : h.div.class("stat-tile").children(
                h.span.class("stat-label").children("Easiest win"),
                h.strong.class("stat-value").children(`${stats.easiestQuestion.percent}% right`),
                h.span.class("stat-sub").children(`Q${stats.easiestQuestion.number} · ${stats.easiestQuestion.title}`)
              ),
            stats.avgElapsedMs === null
              ? null
              : h.div.class("stat-tile").children(
                h.span.class("stat-label").children("Room speed"),
                h.strong.class("stat-value").children(formatSeconds(stats.avgElapsedMs)),
                h.span.class("stat-sub").children(
                  stats.totalSwitches === 0
                    ? "0 mind changes"
                    : `${stats.totalSwitches} total ${stats.totalSwitches === 1 ? "switch" : "switches"}`
                )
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
