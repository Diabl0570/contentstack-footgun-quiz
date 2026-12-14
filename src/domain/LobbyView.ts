import { Schema } from "effect"
import { AnswerIndex, CategoryId, ProofKind, type QuizContent, Source } from "./Content.ts"
import {
  Distribution,
  LobbyCode,
  type LobbyState,
  PlayerId,
  type PlayerResult,
  RevealReason,
  Settings,
  SwitchedOutcome
} from "./Lobby.ts"
import { percentage } from "./Rank.ts"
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

/** Live click info while a question is open: never carries the picked option. */
export const LiveResponse = Schema.Struct({
  playerId: PlayerId,
  name: Schema.String,
  elapsedMs: Schema.Finite,
  switches: Schema.Int
})
export type LiveResponse = typeof LiveResponse.Type

export const FastestCorrectView = Schema.Struct({
  name: Schema.String,
  elapsedMs: Schema.Finite
})
export type FastestCorrectView = typeof FastestCorrectView.Type

/** What the reveal adds: the right answer, why, the proof, the spread and round stats. */
export const Revealed = Schema.Struct({
  answer: AnswerIndex,
  explain: Schema.String,
  note: Schema.String,
  kind: ProofKind,
  sources: Schema.Array(Source),
  distribution: Distribution,
  reason: RevealReason,
  answeredCount: Schema.Int,
  correctCount: Schema.Int,
  avgElapsedMs: Schema.NullOr(Schema.Finite),
  fastestCorrect: Schema.NullOr(FastestCorrectView),
  switches: Schema.Int
})
export type Revealed = typeof Revealed.Type

export const StandingView = Schema.Struct({
  id: PlayerId,
  name: Schema.String,
  score: Schema.Int,
  place: Schema.Int,
  connected: Schema.Boolean,
  correctCount: Schema.Int,
  streak: Schema.Int,
  bestStreak: Schema.Int,
  avgElapsedMs: Schema.NullOr(Schema.Finite),
  placeDelta: Schema.Int,
  lastPoints: Schema.Int
})
export type StandingView = typeof StandingView.Type

export const GameAward = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  winner: Schema.String,
  detail: Schema.String
})
export type GameAward = typeof GameAward.Type

export const QuestionHighlight = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  percent: Schema.Int
})
export type QuestionHighlight = typeof QuestionHighlight.Type

export const GameStats = Schema.Struct({
  awards: Schema.Array(GameAward),
  hardestQuestion: Schema.NullOr(QuestionHighlight),
  easiestQuestion: Schema.NullOr(QuestionHighlight),
  totalSwitches: Schema.Int,
  avgElapsedMs: Schema.NullOr(Schema.Finite)
})
export type GameStats = typeof GameStats.Type

export const PhaseView = Schema.TaggedUnion({
  Lobby: {},
  Question: {
    question: OpenQuestion,
    startedAt: Schema.Finite,
    deadline: Schema.Finite,
    answered: Schema.Int,
    expected: Schema.Int,
    switches: Schema.Int,
    avgElapsedMs: Schema.NullOr(Schema.Finite),
    activity: Schema.Array(LiveResponse)
  },
  Reveal: {
    question: OpenQuestion,
    revealed: Revealed,
    activity: Schema.optionalKey(Schema.Array(LiveResponse)),
    answered: Schema.Int,
    isLast: Schema.Boolean
  },
  Finished: {
    stats: GameStats
  }
})
export type PhaseView = typeof PhaseView.Type

export const MyResult = Schema.Struct({
  choice: Schema.NullOr(AnswerIndex),
  correct: Schema.Boolean,
  points: Schema.Int,
  basePoints: Schema.Int,
  speedBonus: Schema.Int,
  elapsedMs: Schema.Finite,
  switches: Schema.Int,
  switchedOutcome: SwitchedOutcome,
  streak: Schema.Int,
  placeDelta: Schema.Int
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
    result: Schema.NullOr(MyResult),
    /** True when the player shares the host's public IP, false when remote, null when unknown. */
    sameNetwork: Schema.NullOr(Schema.Boolean)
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

const formatSeconds = (ms: number): string => `${(Math.max(0, ms) / 1000).toFixed(1)} s`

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
    reason: phase.reason,
    answeredCount: phase.summary.answeredCount,
    correctCount: phase.summary.correctCount,
    avgElapsedMs: phase.summary.avgElapsedMs,
    fastestCorrect: phase.summary.fastestCorrect === null
      ? null
      : { name: phase.summary.fastestCorrect.name, elapsedMs: phase.summary.fastestCorrect.elapsedMs },
    switches: phase.summary.switches
  }
}

const standingsOf = (state: LobbyState): ReadonlyArray<StandingView> => {
  const revealResults = state.phase._tag === "Reveal" ? state.phase.results : undefined
  return rankStandings(state.players).map((player) => ({
    id: player.id,
    name: player.name,
    score: player.score,
    place: player.place,
    connected: player.connected,
    correctCount: player.correctCount,
    streak: player.streak,
    bestStreak: player.bestStreak,
    avgElapsedMs: player.answeredCount === 0 ? null : Math.round(player.answeredTimeMs / player.answeredCount),
    placeDelta: player.previousPlace === null ? 0 : player.previousPlace - player.place,
    lastPoints: revealResults?.[player.id]?.points ?? 0
  }))
}

const liveActivityOf = (
  state: LobbyState,
  phase: Extract<LobbyState["phase"], { readonly _tag: "Question" | "Reveal" }>
): {
  readonly activity: ReadonlyArray<LiveResponse>
  readonly switches: number
  readonly avgElapsedMs: number | null
} => {
  const playersById = new Map(state.players.map((player) => [player.id, player]))
  const items: Array<LiveResponse> = []
  let switches = 0
  let sum = 0
  const submissions = phase._tag === "Question" ? phase.answers : phase.results
  for (const [id, submission] of Object.entries(submissions)) {
    if (submission.choice === null) continue
    const player = playersById.get(id as PlayerId)
    if (player === undefined) continue
    switches += submission.switches
    sum += submission.elapsedMs
    items.push({
      playerId: player.id,
      name: player.name,
      elapsedMs: submission.elapsedMs,
      switches: submission.switches
    })
  }
  items.sort((a, b) => a.elapsedMs - b.elapsedMs || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return {
    activity: items,
    switches,
    avgElapsedMs: items.length === 0 ? null : Math.round(sum / items.length)
  }
}

const gameStatsOf = (content: QuizContent, state: LobbyState): GameStats => {
  const awards: Array<GameAward> = []
  const ranked = rankStandings(state.players)
  const questionTitle = (id: string) => content.questions.find((q) => q.id === id)?.title ?? id

  // Fastest single right answer
  let fastest: { name: string; elapsedMs: number; number: number } | null = null
  let buzzer: { name: string; remainingMs: number; number: number } | null = null
  let totalSwitches = 0
  let totalAnswered = 0
  let totalTimeSum = 0

  for (const round of state.history) {
    totalSwitches += round.switches
    if (round.avgElapsedMs !== null) {
      totalAnswered += round.answeredCount
      totalTimeSum += round.avgElapsedMs * round.answeredCount
    }
    if (round.fastestCorrect !== null && (fastest === null || round.fastestCorrect.elapsedMs < fastest.elapsedMs)) {
      fastest = { name: round.fastestCorrect.name, elapsedMs: round.fastestCorrect.elapsedMs, number: round.index + 1 }
    }
    if (
      round.buzzerBeater !== null &&
      round.buzzerBeater.remainingMs <= 5000 &&
      (buzzer === null || round.buzzerBeater.remainingMs < buzzer.remainingMs)
    ) {
      buzzer = { name: round.buzzerBeater.name, remainingMs: round.buzzerBeater.remainingMs, number: round.index + 1 }
    }
  }

  if (fastest !== null) {
    awards.push({
      id: "fastest",
      title: "Fastest right",
      winner: fastest.name,
      detail: `${formatSeconds(fastest.elapsedMs)} on Q${fastest.number}`
    })
  }

  const streakLeader = [...ranked]
    .filter((p) => p.bestStreak >= 2)
    .sort((a, b) => b.bestStreak - a.bestStreak || a.place - b.place)[0]
  if (streakLeader !== undefined) {
    awards.push({
      id: "streak",
      title: "Longest streak",
      winner: streakLeader.name,
      detail: `${streakLeader.bestStreak} right in a row`
    })
  }

  if (buzzer !== null) {
    awards.push({
      id: "buzzer",
      title: "Buzzer beater",
      winner: buzzer.name,
      detail: `${formatSeconds(buzzer.remainingMs)} left on Q${buzzer.number}`
    })
  }

  const comeback = [...ranked]
    .filter((p) => p.firstPlace !== null && p.firstPlace - p.place >= 1)
    .sort((a, b) => (b.firstPlace! - b.place) - (a.firstPlace! - a.place) || a.place - b.place)[0]
  if (comeback !== undefined) {
    const climbed = comeback.firstPlace! - comeback.place
    awards.push({
      id: "comeback",
      title: "Biggest comeback",
      winner: comeback.name,
      detail: `Climbed ${climbed} ${climbed === 1 ? "place" : "places"}`
    })
  }

  const clutchSwitcher = [...ranked]
    .filter((p) => p.savedSwitches > 0)
    .sort((a, b) => b.savedSwitches - a.savedSwitches || a.place - b.place)[0]
  if (clutchSwitcher !== undefined) {
    awards.push({
      id: "clutch-switch",
      title: "Clutch switcher",
      winner: clutchSwitcher.name,
      detail: `${clutchSwitcher.savedSwitches} winning ${clutchSwitcher.savedSwitches === 1 ? "switch" : "switches"}`
    })
  } else {
    const switcher = [...ranked]
      .filter((p) => p.switches > 0)
      .sort((a, b) => b.switches - a.switches || a.place - b.place)[0]
    if (switcher !== undefined) {
      awards.push({
        id: "mind-changer",
        title: "Mind changer",
        winner: switcher.name,
        detail: `Switched ${switcher.switches} ${switcher.switches === 1 ? "time" : "times"}`
      })
    }
  }

  const triggerHappy = ranked.length >= 2
    ? [...ranked]
      .filter((p) => p.answeredCount > 0 && p.correctCount < p.answeredCount)
      .sort((a, b) => (a.answeredTimeMs / a.answeredCount) - (b.answeredTimeMs / b.answeredCount))[0]
    : undefined
  if (triggerHappy !== undefined && (fastest === null || triggerHappy.name !== fastest.name) && awards.length < 6) {
    const avg = Math.round(triggerHappy.answeredTimeMs / triggerHappy.answeredCount)
    awards.push({
      id: "trigger-happy",
      title: "Quickest click",
      winner: triggerHappy.name,
      detail: `${formatSeconds(avg)} avg · ${triggerHappy.correctCount}/${triggerHappy.answeredCount} right`
    })
  }

  const answeredRounds = state.history.filter((round) => round.answeredCount > 0)
  let hardestQuestion: QuestionHighlight | null = null
  let easiestQuestion: QuestionHighlight | null = null
  for (const round of answeredRounds) {
    const pct = percentage(round.correctCount, round.answeredCount)
    const entry: QuestionHighlight = {
      number: round.index + 1,
      title: questionTitle(round.questionId),
      percent: pct
    }
    if (hardestQuestion === null || pct < hardestQuestion.percent) hardestQuestion = entry
    if (easiestQuestion === null || pct > easiestQuestion.percent) easiestQuestion = entry
  }
  if (hardestQuestion !== null && easiestQuestion !== null && hardestQuestion.number === easiestQuestion.number) {
    easiestQuestion = null
  }

  return {
    awards,
    hardestQuestion,
    easiestQuestion,
    totalSwitches,
    avgElapsedMs: totalAnswered === 0 ? null : Math.round(totalTimeSum / totalAnswered)
  }
}

const phaseView = (content: QuizContent, state: LobbyState): PhaseView => {
  const phase = state.phase
  switch (phase._tag) {
    case "Lobby":
      return { _tag: "Lobby" }
    case "Finished":
      return { _tag: "Finished", stats: gameStatsOf(content, state) }
    case "Question": {
      const live = liveActivityOf(state, phase)
      return {
        _tag: "Question",
        question: openQuestion(content, state, phase.index),
        startedAt: phase.startedAt,
        deadline: phase.deadline,
        answered: live.activity.length,
        expected: state.players.filter((player) => player.connected || phase.answers[player.id] !== undefined).length,
        switches: live.switches,
        avgElapsedMs: live.avgElapsedMs,
        activity: live.activity
      }
    }
    case "Reveal":
      return {
        _tag: "Reveal",
        question: openQuestion(content, state, phase.index),
        revealed: revealed(content, state, phase),
        activity: liveActivityOf(state, phase).activity,
        answered: phase.summary.answeredCount,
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
  const playerRecord = state.players.find((candidate) => candidate.id === playerId)
  const sameNetwork = state.hostNetwork === null || playerRecord === undefined || playerRecord.network === null
    ? null
    : state.hostNetwork === playerRecord.network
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
      result: result === undefined
        ? null
        : {
          choice: result.choice,
          correct: result.correct,
          points: result.points,
          basePoints: result.basePoints,
          speedBonus: result.speedBonus,
          elapsedMs: result.elapsedMs,
          switches: result.switches,
          switchedOutcome: result.switchedOutcome,
          streak: me.streak,
          placeDelta: me.placeDelta
        },
      sameNetwork
    },
    standings,
    serverNow: now
  }
}
