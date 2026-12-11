import { assert } from "@effect/vitest"
import { Result } from "effect"
import {
  type Decision,
  evolveAll,
  type LobbyCode,
  type LobbyCommand,
  type LobbyEvent,
  type LobbyState,
  makeDecide,
  type PlayerId,
  type RejectionCode,
  type Settings
} from "../../src/domain/Lobby.ts"
import { quiz } from "../../src/domain/Quiz.ts"

export const decide = makeDecide(quiz)

export const T0 = 1_800_000_000_000
export const CODE = "K7QXM" as LobbyCode
export const HOST_TOKEN = "host-secret"
export const host = { _tag: "Host" } as const
export const playerId = (name: string) => `p-${name}` as PlayerId
export const asPlayer = (name: string) => ({ _tag: "Player", playerId: playerId(name) }) as const

/** Events to build a `given` state from. */
export const facts = {
  created: (at = T0): LobbyEvent => ({ _tag: "LobbyCreated", code: CODE, hostToken: HOST_TOKEN, at }),
  joined: (name: string, at = T0): LobbyEvent => ({
    _tag: "PlayerJoined",
    playerId: playerId(name),
    name,
    token: `token-${name}`,
    at
  }),
  configured: (settings: Settings, at = T0): LobbyEvent => ({ _tag: "GameConfigured", settings, at }),
  disconnected: (name: string, at = T0): LobbyEvent => ({ _tag: "PlayerDisconnected", playerId: playerId(name), at })
}

/**
 * A given / when / then story over the pure lobby: `given` replays events
 * into a state, `when` decides a command at a time, and the `then` steps
 * check the events or the rejection.
 */
export const given = (...events: ReadonlyArray<LobbyEvent>) => {
  let state: LobbyState | undefined = evolveAll(undefined, events)
  const story = {
    get state() {
      return state
    },
    /** Decides a command and applies its events, so the story can go on. */
    and(command: LobbyCommand, now = T0) {
      const decision = decide(state, command, now)
      if (Result.isFailure(decision)) {
        assert.fail(`expected ${command._tag} to be accepted, got ${decision.failure._tag}`)
      }
      state = evolveAll(state, decision.success)
      return story
    },
    when(command: LobbyCommand, now = T0) {
      const decision: Decision = decide(state, command, now)
      return {
        decision,
        thenEvents(...tags: ReadonlyArray<LobbyEvent["_tag"]>): ReadonlyArray<LobbyEvent> {
          if (Result.isFailure(decision)) {
            return assert.fail(`expected events ${tags.join(", ")}, got rejection ${decision.failure._tag}`)
          }
          assert.deepStrictEqual(
            decision.success.map((event) => event._tag),
            [...tags]
          )
          return decision.success
        },
        thenRejected(code: RejectionCode) {
          if (Result.isSuccess(decision)) {
            return assert.fail(`expected rejection ${code}, got events ${decision.success.map((e) => e._tag).join(", ")}`)
          }
          assert.strictEqual(decision.failure._tag, code)
          return decision.failure
        },
        thenState(): LobbyState | undefined {
          if (Result.isFailure(decision)) return assert.fail(`rejected with ${decision.failure._tag}`)
          return evolveAll(state, decision.success)
        }
      }
    }
  }
  return story
}
