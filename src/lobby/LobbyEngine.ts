import { Clock, Context, Effect, Result } from "effect"
import {
  evolveAll,
  type LobbyCommand,
  type LobbyEvent,
  type LobbyRejection,
  type LobbyState,
  makeDecide,
  nextAlarmAt
} from "../domain/Lobby.ts"
import { quiz } from "../domain/Quiz.ts"

/** Where a lobby keeps its state: Durable Object storage, or memory in tests. */
export class LobbyStore extends Context.Service<LobbyStore, {
  readonly load: Effect.Effect<LobbyState | undefined>
  readonly save: (state: LobbyState) => Effect.Effect<void>
  readonly clear: Effect.Effect<void>
}>()("footgun-quiz/lobby/LobbyStore") {}

/** The lobby's one alarm: a Durable Object alarm, or a sleeping fiber in tests. */
export class LobbyAlarm extends Context.Service<LobbyAlarm, {
  readonly set: (at: number) => Effect.Effect<void>
  readonly clear: Effect.Effect<void>
}>()("footgun-quiz/lobby/LobbyAlarm") {}

export interface Outcome {
  /** The state after the command, or undefined when the lobby is gone. */
  readonly state: LobbyState | undefined
  readonly events: ReadonlyArray<LobbyEvent>
}

const decide = makeDecide(quiz)

/**
 * Runs one command against the stored lobby: decide with the time from
 * `Clock`, persist the evolved state and move the alarm. A rejection fails
 * with the domain's tagged error and changes nothing.
 */
export const execute = Effect.fn("LobbyEngine.execute")(function*(
  command: LobbyCommand
): Effect.fn.Return<Outcome, LobbyRejection, LobbyStore | LobbyAlarm> {
  const store = yield* LobbyStore
  const alarm = yield* LobbyAlarm
  const now = yield* Clock.currentTimeMillis
  const before = yield* store.load
  const decision = decide(before, command, now)
  if (Result.isFailure(decision)) return yield* decision.failure
  const events = decision.success
  if (events.length === 0) return { state: before, events }
  const after = evolveAll(before, events)
  if (after === undefined) {
    yield* store.clear
    yield* alarm.clear
  } else {
    yield* store.save(after)
    yield* alarm.set(nextAlarmAt(after))
  }
  return { state: after, events }
})
