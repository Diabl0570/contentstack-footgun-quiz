import { Result, Schema } from "effect"
import { AnswerIndex, CategoryChoice, type QuizContent, questionsFor } from "./Content.ts"
import { pointsFor } from "./Scoring.ts"

// ---------------------------------------------------------------------------
// Identifiers and limits
// ---------------------------------------------------------------------------

/** Join codes leave out 0, O, 1, I and L, which people mix up. */
export const LOBBY_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
export const LOBBY_CODE_LENGTH = 5
export const MAX_PLAYERS = 50
export const MAX_NAME_LENGTH = 24
/** An idle lobby is deleted this long after its last event. */
export const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000

export const LobbyCode = Schema.String.check(
  Schema.isPattern(new RegExp(`^[${LOBBY_CODE_ALPHABET}]{${LOBBY_CODE_LENGTH}}$`))
).pipe(Schema.brand("LobbyCode"))
export type LobbyCode = typeof LobbyCode.Type

export const normalizeLobbyCode = (input: string): string => input.trim().toUpperCase()

export const PlayerId = Schema.String.pipe(Schema.brand("PlayerId"))
export type PlayerId = typeof PlayerId.Type

export const SecondsPerQuestion = Schema.Literals([20, 30, 45])
export type SecondsPerQuestion = typeof SecondsPerQuestion.Type

export const Settings = Schema.Struct({
  category: CategoryChoice,
  seconds: SecondsPerQuestion
})
export type Settings = typeof Settings.Type

export const defaultSettings: Settings = { category: "both", seconds: 30 }

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export const Player = Schema.Struct({
  id: PlayerId,
  name: Schema.String,
  token: Schema.String,
  connected: Schema.Boolean,
  joinedAt: Schema.Finite,
  score: Schema.Int,
  /** The sum of answer times over revealed questions; a missing answer counts the full limit. */
  answerTimeMs: Schema.Finite
})
export type Player = typeof Player.Type

export const SubmittedAnswer = Schema.Struct({
  choice: AnswerIndex,
  elapsedMs: Schema.Finite
})
export type SubmittedAnswer = typeof SubmittedAnswer.Type

export const RevealReason = Schema.Literals(["deadline", "all-answered", "host"])
export type RevealReason = typeof RevealReason.Type

export const PlayerResult = Schema.Struct({
  choice: Schema.NullOr(AnswerIndex),
  correct: Schema.Boolean,
  points: Schema.Int,
  elapsedMs: Schema.Finite
})
export type PlayerResult = typeof PlayerResult.Type

export const Distribution = Schema.Tuple([Schema.Int, Schema.Int, Schema.Int, Schema.Int])
export type Distribution = typeof Distribution.Type

/** The questions of a started game, with the right answer kept on the server. */
export const GameQuestion = Schema.Struct({ id: Schema.String, answer: AnswerIndex })
export type GameQuestion = typeof GameQuestion.Type

export const Phase = Schema.TaggedUnion({
  Lobby: {},
  Question: {
    index: Schema.Int,
    startedAt: Schema.Finite,
    deadline: Schema.Finite,
    answers: Schema.Record(Schema.String, SubmittedAnswer)
  },
  Reveal: {
    index: Schema.Int,
    reason: RevealReason,
    distribution: Distribution,
    results: Schema.Record(Schema.String, PlayerResult)
  },
  Finished: {}
})
export type Phase = typeof Phase.Type

export const LobbyState = Schema.Struct({
  code: LobbyCode,
  hostToken: Schema.String,
  createdAt: Schema.Finite,
  lastActivityAt: Schema.Finite,
  settings: Settings,
  players: Schema.Array(Player),
  questions: Schema.Array(GameQuestion),
  phase: Phase
})
export type LobbyState = typeof LobbyState.Type

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export const Actor = Schema.TaggedUnion({
  Host: {},
  Player: { playerId: PlayerId }
})
export type Actor = typeof Actor.Type

export const LobbyCommand = Schema.TaggedUnion({
  CreateLobby: { code: LobbyCode, hostToken: Schema.String },
  Join: { playerId: PlayerId, name: Schema.String, token: Schema.String },
  Rejoin: { token: Schema.String },
  Disconnect: { playerId: PlayerId },
  Configure: { actor: Actor, settings: Settings },
  StartGame: { actor: Actor },
  SubmitAnswer: { actor: Actor, index: Schema.Int, choice: AnswerIndex },
  RevealNow: { actor: Actor },
  NextQuestion: { actor: Actor },
  /** The alarm fired: reveal a question past its deadline, or expire an idle lobby. */
  Tick: {}
})
export type LobbyCommand = typeof LobbyCommand.Type

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export const LobbyEvent = Schema.TaggedUnion({
  LobbyCreated: { code: LobbyCode, hostToken: Schema.String, at: Schema.Finite },
  PlayerJoined: { playerId: PlayerId, name: Schema.String, token: Schema.String, at: Schema.Finite },
  PlayerReconnected: { playerId: PlayerId, at: Schema.Finite },
  PlayerDisconnected: { playerId: PlayerId, at: Schema.Finite },
  GameConfigured: { settings: Settings, at: Schema.Finite },
  GameStarted: { questions: Schema.Array(GameQuestion), at: Schema.Finite },
  QuestionStarted: { index: Schema.Int, startedAt: Schema.Finite, deadline: Schema.Finite },
  AnswerSubmitted: {
    playerId: PlayerId,
    index: Schema.Int,
    choice: AnswerIndex,
    elapsedMs: Schema.Finite,
    at: Schema.Finite
  },
  QuestionRevealed: {
    index: Schema.Int,
    reason: RevealReason,
    distribution: Distribution,
    results: Schema.Record(Schema.String, PlayerResult),
    limitMs: Schema.Finite,
    at: Schema.Finite
  },
  GameFinished: { at: Schema.Finite },
  LobbyExpired: { at: Schema.Finite }
})
export type LobbyEvent = typeof LobbyEvent.Type

// ---------------------------------------------------------------------------
// Rejections
// ---------------------------------------------------------------------------

export class LobbyNotFound extends Schema.TaggedError<LobbyNotFound>()("LobbyNotFound", {}) {}
export class LobbyAlreadyExists extends Schema.TaggedError<LobbyAlreadyExists>()("LobbyAlreadyExists", {}) {}
export class NotHost extends Schema.TaggedError<NotHost>()("NotHost", {}) {}
export class NotAPlayer extends Schema.TaggedError<NotAPlayer>()("NotAPlayer", {}) {}
export class UnknownPlayer extends Schema.TaggedError<UnknownPlayer>()("UnknownPlayer", {}) {}
export class InvalidName extends Schema.TaggedError<InvalidName>()("InvalidName", {
  maxLength: Schema.Int
}) {}
export class NameTaken extends Schema.TaggedError<NameTaken>()("NameTaken", { taken: Schema.String }) {}
export class LobbyFull extends Schema.TaggedError<LobbyFull>()("LobbyFull", { max: Schema.Int }) {}
export class GameAlreadyStarted extends Schema.TaggedError<GameAlreadyStarted>()("GameAlreadyStarted", {}) {}
export class NoPlayers extends Schema.TaggedError<NoPlayers>()("NoPlayers", {}) {}
export class NoQuestions extends Schema.TaggedError<NoQuestions>()("NoQuestions", {}) {}
export class AlreadyAnswered extends Schema.TaggedError<AlreadyAnswered>()("AlreadyAnswered", {}) {}
export class QuestionClosed extends Schema.TaggedError<QuestionClosed>()("QuestionClosed", {}) {}
export class QuestionStillOpen extends Schema.TaggedError<QuestionStillOpen>()("QuestionStillOpen", {}) {}
export class NotPlaying extends Schema.TaggedError<NotPlaying>()("NotPlaying", {}) {}

export type LobbyRejection =
  | LobbyNotFound
  | LobbyAlreadyExists
  | NotHost
  | NotAPlayer
  | UnknownPlayer
  | InvalidName
  | NameTaken
  | LobbyFull
  | GameAlreadyStarted
  | NoPlayers
  | NoQuestions
  | AlreadyAnswered
  | QuestionClosed
  | QuestionStillOpen
  | NotPlaying

export const RejectionCode = Schema.Literals([
  "LobbyNotFound",
  "LobbyAlreadyExists",
  "NotHost",
  "NotAPlayer",
  "UnknownPlayer",
  "InvalidName",
  "NameTaken",
  "LobbyFull",
  "GameAlreadyStarted",
  "NoPlayers",
  "NoQuestions",
  "AlreadyAnswered",
  "QuestionClosed",
  "QuestionStillOpen",
  "NotPlaying"
])
export type RejectionCode = typeof RejectionCode.Type

export const describeRejection = (rejection: LobbyRejection): string => {
  switch (rejection._tag) {
    case "LobbyNotFound":
      return "This lobby does not exist, or it has expired."
    case "LobbyAlreadyExists":
      return "A lobby with this code already exists."
    case "NotHost":
      return "Only the host can do that."
    case "NotAPlayer":
      return "Only a player can answer."
    case "UnknownPlayer":
      return "This lobby does not know you any more. Join again with a name."
    case "InvalidName":
      return `Use a name of 1 to ${rejection.maxLength} characters.`
    case "NameTaken":
      return `Somebody in this lobby is already called “${rejection.taken}”.`
    case "LobbyFull":
      return `This lobby is full. It takes ${rejection.max} players.`
    case "GameAlreadyStarted":
      return "The game has already started."
    case "NoPlayers":
      return "Wait for at least one player to join."
    case "NoQuestions":
      return "This category has no questions."
    case "AlreadyAnswered":
      return "You already answered this question."
    case "QuestionClosed":
      return "Time is up for this question."
    case "QuestionStillOpen":
      return "Reveal the answer first."
    case "NotPlaying":
      return "No question is open right now."
  }
}

// ---------------------------------------------------------------------------
// decide
// ---------------------------------------------------------------------------

export type Decision = Result.Result<ReadonlyArray<LobbyEvent>, LobbyRejection>

const accept = (...events: ReadonlyArray<LobbyEvent>): Decision => Result.succeed(events)
const reject = (rejection: LobbyRejection): Decision => Result.fail(rejection)

const limitMsOf = (state: LobbyState): number => state.settings.seconds * 1000

const connectedPlayers = (state: LobbyState): ReadonlyArray<Player> =>
  state.players.filter((player) => player.connected)

type QuestionPhase = Extract<Phase, { readonly _tag: "Question" }>

/** Scores the open question and builds the event that reveals it. */
const revealEvent = (state: LobbyState, phase: QuestionPhase, reason: RevealReason, now: number): LobbyEvent => {
  const question = state.questions[phase.index]!
  const limitMs = limitMsOf(state)
  const distribution: [number, number, number, number] = [0, 0, 0, 0]
  const results: Record<string, PlayerResult> = {}
  for (const player of state.players) {
    const answer = phase.answers[player.id]
    if (answer === undefined) {
      results[player.id] = { choice: null, correct: false, points: 0, elapsedMs: limitMs }
      continue
    }
    distribution[answer.choice] = distribution[answer.choice]! + 1
    const correct = answer.choice === question.answer
    results[player.id] = {
      choice: answer.choice,
      correct,
      points: pointsFor({ correct, elapsedMs: answer.elapsedMs, limitMs }),
      elapsedMs: Math.min(answer.elapsedMs, limitMs)
    }
  }
  return LobbyEvent.cases.QuestionRevealed.make({
    index: phase.index,
    reason,
    distribution,
    results,
    limitMs,
    at: now
  })
}

/** True when every connected player has answered the open question. */
const everyoneAnswered = (
  players: ReadonlyArray<Player>,
  answers: Readonly<Record<string, SubmittedAnswer>>
): boolean => players.length > 0 && players.every((player) => answers[player.id] !== undefined)

const startQuestion = (state: LobbyState, index: number, now: number): LobbyEvent =>
  LobbyEvent.cases.QuestionStarted.make({ index, startedAt: now, deadline: now + limitMsOf(state) })

/**
 * Decides what a command does to a lobby. It is pure: the caller passes the
 * time, read from the Effect `Clock`. The content supplies the questions and
 * their right answers when a game starts.
 */
export const makeDecide = (content: QuizContent) =>
(
  state: LobbyState | undefined,
  command: LobbyCommand,
  now: number
): Decision => {
  if (command._tag === "CreateLobby") {
    if (state !== undefined) return reject(new LobbyAlreadyExists())
    return accept(LobbyEvent.cases.LobbyCreated.make({ code: command.code, hostToken: command.hostToken, at: now }))
  }
  if (state === undefined) return reject(new LobbyNotFound())

  switch (command._tag) {
    case "Join": {
      if (state.phase._tag !== "Lobby") return reject(new GameAlreadyStarted())
      const name = command.name.trim()
      if (name.length < 1 || name.length > MAX_NAME_LENGTH) {
        return reject(new InvalidName({ maxLength: MAX_NAME_LENGTH }))
      }
      const lower = name.toLocaleLowerCase("en")
      if (state.players.some((player) => player.name.toLocaleLowerCase("en") === lower)) {
        return reject(new NameTaken({ taken: name }))
      }
      if (state.players.length >= MAX_PLAYERS) return reject(new LobbyFull({ max: MAX_PLAYERS }))
      return accept(
        LobbyEvent.cases.PlayerJoined.make({ playerId: command.playerId, name, token: command.token, at: now })
      )
    }

    case "Rejoin": {
      const player = state.players.find((candidate) => candidate.token === command.token)
      if (player === undefined) return reject(new UnknownPlayer())
      return accept(LobbyEvent.cases.PlayerReconnected.make({ playerId: player.id, at: now }))
    }

    case "Disconnect": {
      const player = state.players.find((candidate) => candidate.id === command.playerId)
      if (player === undefined || !player.connected) return accept()
      const disconnected = LobbyEvent.cases.PlayerDisconnected.make({ playerId: player.id, at: now })
      const phase = state.phase
      if (phase._tag === "Question") {
        const remaining = connectedPlayers(state).filter((candidate) => candidate.id !== player.id)
        if (everyoneAnswered(remaining, phase.answers)) {
          return accept(disconnected, revealEvent(state, phase, "all-answered", now))
        }
      }
      return accept(disconnected)
    }

    case "Configure": {
      if (command.actor._tag !== "Host") return reject(new NotHost())
      if (state.phase._tag !== "Lobby") return reject(new GameAlreadyStarted())
      return accept(LobbyEvent.cases.GameConfigured.make({ settings: command.settings, at: now }))
    }

    case "StartGame": {
      if (command.actor._tag !== "Host") return reject(new NotHost())
      if (state.phase._tag !== "Lobby") return reject(new GameAlreadyStarted())
      if (state.players.length === 0) return reject(new NoPlayers())
      const questions = questionsFor(content, state.settings.category).map((question) => ({
        id: question.id,
        answer: question.answer
      }))
      if (questions.length === 0) return reject(new NoQuestions())
      const started = LobbyEvent.cases.GameStarted.make({ questions, at: now })
      return accept(started, startQuestion(state, 0, now))
    }

    case "SubmitAnswer": {
      if (command.actor._tag !== "Player") return reject(new NotAPlayer())
      const playerId = command.actor.playerId
      if (!state.players.some((player) => player.id === playerId)) return reject(new UnknownPlayer())
      const phase = state.phase
      if (phase._tag !== "Question" || phase.index !== command.index || now > phase.deadline) {
        return reject(new QuestionClosed())
      }
      if (phase.answers[playerId] !== undefined) return reject(new AlreadyAnswered())
      const elapsedMs = now - phase.startedAt
      const submitted = LobbyEvent.cases.AnswerSubmitted.make({
        playerId,
        index: phase.index,
        choice: command.choice,
        elapsedMs,
        at: now
      })
      const answers = { ...phase.answers, [playerId]: { choice: command.choice, elapsedMs } }
      if (everyoneAnswered(connectedPlayers(state), answers)) {
        return accept(submitted, revealEvent(state, { ...phase, answers }, "all-answered", now))
      }
      return accept(submitted)
    }

    case "RevealNow": {
      if (command.actor._tag !== "Host") return reject(new NotHost())
      if (state.phase._tag !== "Question") return reject(new NotPlaying())
      return accept(revealEvent(state, state.phase, "host", now))
    }

    case "NextQuestion": {
      if (command.actor._tag !== "Host") return reject(new NotHost())
      const phase = state.phase
      if (phase._tag === "Question") return reject(new QuestionStillOpen())
      if (phase._tag !== "Reveal") return reject(new NotPlaying())
      const next = phase.index + 1
      if (next >= state.questions.length) return accept(LobbyEvent.cases.GameFinished.make({ at: now }))
      return accept(startQuestion(state, next, now))
    }

    case "Tick": {
      if (now >= state.lastActivityAt + IDLE_TIMEOUT_MS) {
        return accept(LobbyEvent.cases.LobbyExpired.make({ at: now }))
      }
      const phase = state.phase
      if (phase._tag === "Question" && now >= phase.deadline) {
        return accept(revealEvent(state, phase, "deadline", now))
      }
      return accept()
    }
  }
}

// ---------------------------------------------------------------------------
// evolve
// ---------------------------------------------------------------------------

const updatePlayer = (
  state: LobbyState,
  playerId: string,
  f: (player: Player) => Player
): ReadonlyArray<Player> => state.players.map((player) => (player.id === playerId ? f(player) : player))

const eventTime = (event: LobbyEvent): number => (event._tag === "QuestionStarted" ? event.startedAt : event.at)

/**
 * Applies an event to the state. `LobbyCreated` is the only event that
 * applies to a missing lobby, and `LobbyExpired` removes the lobby.
 */
export const evolve = (state: LobbyState | undefined, event: LobbyEvent): LobbyState | undefined => {
  if (event._tag === "LobbyCreated") {
    return {
      code: event.code,
      hostToken: event.hostToken,
      createdAt: event.at,
      lastActivityAt: event.at,
      settings: defaultSettings,
      players: [],
      questions: [],
      phase: { _tag: "Lobby" }
    }
  }
  if (state === undefined) return undefined
  const touched: LobbyState = { ...state, lastActivityAt: eventTime(event) }

  switch (event._tag) {
    case "PlayerJoined":
      return {
        ...touched,
        players: [
          ...state.players,
          {
            id: event.playerId,
            name: event.name,
            token: event.token,
            connected: true,
            joinedAt: event.at,
            score: 0,
            answerTimeMs: 0
          }
        ]
      }
    case "PlayerReconnected":
      return { ...touched, players: updatePlayer(state, event.playerId, (player) => ({ ...player, connected: true })) }
    case "PlayerDisconnected":
      return {
        ...touched,
        players: updatePlayer(state, event.playerId, (player) => ({ ...player, connected: false }))
      }
    case "GameConfigured":
      return { ...touched, settings: event.settings }
    case "GameStarted":
      return { ...touched, questions: event.questions }
    case "QuestionStarted":
      return {
        ...touched,
        phase: {
          _tag: "Question",
          index: event.index,
          startedAt: event.startedAt,
          deadline: event.deadline,
          answers: {}
        }
      }
    case "AnswerSubmitted": {
      const phase = state.phase
      if (phase._tag !== "Question" || phase.index !== event.index) return touched
      return {
        ...touched,
        phase: {
          ...phase,
          answers: { ...phase.answers, [event.playerId]: { choice: event.choice, elapsedMs: event.elapsedMs } }
        }
      }
    }
    case "QuestionRevealed":
      return {
        ...touched,
        players: state.players.map((player) => {
          const result = event.results[player.id]
          return result === undefined
            ? { ...player, answerTimeMs: player.answerTimeMs + event.limitMs }
            : { ...player, score: player.score + result.points, answerTimeMs: player.answerTimeMs + result.elapsedMs }
        }),
        phase: {
          _tag: "Reveal",
          index: event.index,
          reason: event.reason,
          distribution: event.distribution,
          results: event.results
        }
      }
    case "GameFinished":
      return { ...touched, phase: { _tag: "Finished" } }
    case "LobbyExpired":
      return undefined
  }
}

export const evolveAll = (
  state: LobbyState | undefined,
  events: ReadonlyArray<LobbyEvent>
): LobbyState | undefined => events.reduce(evolve, state)

/** When the alarm must next fire: the open question's deadline, or the idle timeout. */
export const nextAlarmAt = (state: LobbyState): number => {
  const idle = state.lastActivityAt + IDLE_TIMEOUT_MS
  return state.phase._tag === "Question" ? Math.min(state.phase.deadline, idle) : idle
}
