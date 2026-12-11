import { Clock, Effect, Ref } from "effect"
import { type LobbyCommand, type LobbyState } from "../../src/domain/Lobby.ts"
import { execute, LobbyAlarm, LobbyStore } from "../../src/lobby/LobbyEngine.ts"

/**
 * A lobby that keeps its state in memory and runs its alarm in a background
 * fiber, so a test can move time with `TestClock` and see the alarm fire, as
 * the Durable Object alarm does when deployed.
 */
export const makeMemoryLobby = Effect.gen(function*() {
  const stored = yield* Ref.make<LobbyState | undefined>(undefined)
  const alarmAt = yield* Ref.make<number | null>(null)
  const fired = yield* Ref.make(0)

  const store = LobbyStore.of({
    load: Ref.get(stored),
    save: (state) => Ref.set(stored, state),
    clear: Ref.set(stored, undefined)
  })
  const alarm = LobbyAlarm.of({
    set: (at) => Ref.set(alarmAt, at),
    clear: Ref.set(alarmAt, null)
  })

  const run = (command: LobbyCommand) =>
    execute(command).pipe(Effect.provideService(LobbyStore, store), Effect.provideService(LobbyAlarm, alarm))

  // Wakes at least once a second, so an alarm moved earlier is never missed.
  const alarmLoop = Effect.gen(function*() {
    while (true) {
      const at = yield* Ref.get(alarmAt)
      const now = yield* Clock.currentTimeMillis
      if (at !== null && now >= at) {
        yield* Ref.set(alarmAt, null)
        yield* Ref.update(fired, (n) => n + 1)
        yield* run({ _tag: "Tick" }).pipe(Effect.ignore)
      } else {
        yield* Effect.sleep(at === null ? 1000 : Math.min(1000, at - now))
      }
    }
  })
  yield* Effect.forkScoped(alarmLoop)

  return {
    run,
    state: Ref.get(stored),
    alarmAt: Ref.get(alarmAt),
    alarmsFired: Ref.get(fired)
  }
})
