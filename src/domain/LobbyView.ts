import { Schema } from "effect"
import { AnswerIndex, CategoryId, ProofKind, type QuizContent, Source } from "./Content.ts"
import {
  Distribution,
  LobbyCode,
  type LobbyState,
  PlayerId,
  type PlayerResult,
  RevealReason,
  Settings
} from "./Lobby.ts"
import { rankStandings } from "./Scoring.ts"

/**
 * A question as players see it while it is open. It has no `answer` field,
 * so a view cannot carry the right answer before the reveal.
 */
export const OpenQuestion = Schema.Struct({
  number: Schema.Int,
  total: Schema.Int,
  id: Schema.String,
  title: Schema.String,
  topic: Schema.String,
  category: CategoryId,
  prompt: Schema.String,
  options: Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String])
})
export type OpenQuestion = typeof OpenQuestion.Type

/** What the reveal adds: the right answer, why, the proof and the spread of answers. */
export const Revealed = Schema.Struct({
  answer: AnswerIndex,
  explain: Schema.String,
  note: Schema.String,
  kind: ProofKind,
  sources: Schema.Array(Source),
  distribution: Distribution,
  reason: RevealReason
})
export type Revealed = typeof Revealed.Type

export const StandingView = Schema.Struct({
  id: PlayerId,
  name: Schema.String,
  score: Schema.Int,
  place: Schema.Int,
  connected: Schema.Boolean
})
export type StandingView = typeof StandingView.Type

export const PhaseView = Schema.TaggedUnion({
  Lobby: {},
  Question: {
    question: OpenQuestion,
    startedAt: Schema.Finite,
    deadline: Schema.Finite,
    answered: Schema.Int,
    expected: Schema.Int
  },
  Reveal: {
    question: OpenQuestion,
    revealed: Revealed,
    answered: Schema.Int,
    isLast: Schema.Boolean
  },
  Finished: {}
})
export type PhaseView = typeof PhaseView.Type

export const MyResult = Schema.Struct({
  choice: Schema.NullOr(AnswerIndex),
  correct: Schema.Boolean,
  points: Schema.Int
})
export type MyResult = typeof MyResult.Type

export const HostView = Schema.Struct({
  code: LobbyCode,
  settings: Settings,
  questionCount: Schema.Int,
  phase: PhaseView,
  /** Every player, in place order. */
  standings: Schema.Array(StandingView),
  serverNow: Schema.Finite
})
export type HostView = typeof HostView.Type

export const PlayerView = Schema.Struct({
  code: LobbyCode,
  settings: Settings,
  questionCount: Schema.Int,
  phase: PhaseView,
  me: Schema.Struct({
    id: PlayerId,
    name: Schema.String,
    score: Schema.Int,
    place: Schema.Int,
    /** The answer to the current question, while it is open or revealed. */
    answer: Schema.NullOr(AnswerIndex),
    /** The result of the current question, after the reveal. */
    result: Schema.NullOr(MyResult)
  }),
  standings: Schema.Array(StandingView),
  serverNow: Schema.Finite
})
export type PlayerView = typeof PlayerView.Type

export const LobbyView = Schema.TaggedUnion({
  Host: { view: HostView },
  Player: { view: PlayerView }
})
export type LobbyView = typeof LobbyView.Type

const openQuestion = (content: QuizContent, state: LobbyState, index: number): OpenQuestion => {
  const id = state.questions[index]!.id
  const question = content.questions.find((candidate) => candidate.id === id)!
  return {
    number: index + 1,
    total: state.questions.length,
    id: question.id,
    title: question.title,
    topic: content.topics[question.topic] ?? "",
    category: question.category,
    prompt: question.prompt,
    options: question.options
  }
}

const revealed = (
  content: QuizContent,
  state: LobbyState,
  phase: Extract<LobbyState["phase"], { readonly _tag: "Reveal" }>
): Revealed => {
  const id = state.questions[phase.index]!.id
  const question = content.questions.find((candidate) => candidate.id === id)!
  return {
    answer: question.answer,
    explain: question.explain,
    note: question.note,
    kind: question.kind,
    sources: question.sources,
    distribution: phase.distribution,
    reason: phase.reason
  }
}

const standingsOf = (state: LobbyState): ReadonlyArray<StandingView> =>
  rankStandings(state.players).map((player) => ({
    id: player.id,
    name: player.name,
    score: player.score,
    place: player.place,
    connected: player.connected
  }))

const phaseView = (content: QuizContent, state: LobbyState): PhaseView => {
  const phase = state.phase
  switch (phase._tag) {
    case "Lobby":
      return { _tag: "Lobby" }
    case "Finished":
      return { _tag: "Finished" }
    case "Question":
      return {
        _tag: "Question",
        question: openQuestion(content, state, phase.index),
        startedAt: phase.startedAt,
        deadline: phase.deadline,
        answered: Object.keys(phase.answers).length,
        expected: state.players.filter((player) => player.connected).length
      }
    case "Reveal":
      return {
        _tag: "Reveal",
        question: openQuestion(content, state, phase.index),
        revealed: revealed(content, state, phase),
        answered: Object.values(phase.results).filter((result) => result.choice !== null).length,
        isLast: phase.index + 1 >= state.questions.length
      }
  }
}

export const hostView = (content: QuizContent, state: LobbyState, now: number): HostView => ({
  code: state.code,
  settings: state.settings,
  questionCount: state.questions.length,
  phase: phaseView(content, state),
  standings: standingsOf(state),
  serverNow: now
})

/** The view of one player. It is undefined when the lobby has no such player. */
export const playerView = (
  content: QuizContent,
  state: LobbyState,
  playerId: string,
  now: number
): PlayerView | undefined => {
  const standings = standingsOf(state)
  const me = standings.find((standing) => standing.id === playerId)
  if (me === undefined) return undefined
  const phase = state.phase
  const answer =
    phase._tag === "Question"
      ? (phase.answers[playerId]?.choice ?? null)
      : phase._tag === "Reveal"
        ? (phase.results[playerId]?.choice ?? null)
        : null
  const result: PlayerResult | undefined = phase._tag === "Reveal" ? phase.results[playerId] : undefined
  return {
    code: state.code,
    settings: state.settings,
    questionCount: state.questions.length,
    phase: phaseView(content, state),
    me: {
      id: me.id,
      name: me.name,
      score: me.score,
      place: me.place,
      answer,
      result: result === undefined ? null : { choice: result.choice, correct: result.correct, points: result.points }
    },
    standings,
    serverNow: now
  }
}
