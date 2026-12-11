import { Context, Effect, Layer } from "effect"

/**
 * Small text values the app keeps between visits: solo progress, the host
 * token of a lobby, a player token. It uses `localStorage` when the browser
 * allows it, and memory otherwise; `durable` says which, so the UI can tell
 * the player that a reload will lose their progress.
 */
export class QuizStorage extends Context.Service<QuizStorage, {
  readonly durable: boolean
  readonly get: (key: string) => Effect.Effect<string | null>
  readonly set: (key: string, value: string) => Effect.Effect<void>
  readonly remove: (key: string) => Effect.Effect<void>
}>()("footgun-quiz/app/QuizStorage") {
  static readonly memory = (initial: Record<string, string> = {}): QuizStorage["Service"] => {
    const values = new Map(Object.entries(initial))
    return QuizStorage.of({
      durable: false,
      get: (key) => Effect.sync(() => values.get(key) ?? null),
      set: (key, value) => Effect.sync(() => void values.set(key, value)),
      remove: (key) => Effect.sync(() => void values.delete(key))
    })
  }

  static readonly layerMemory = Layer.sync(QuizStorage, () => QuizStorage.memory())

  /** `localStorage`, or memory when storage is blocked (private mode, disabled site data). */
  static readonly layer = Layer.sync(QuizStorage, () => {
    const storage = probeLocalStorage()
    if (storage === undefined) return QuizStorage.memory()
    const fallback = QuizStorage.memory()
    return QuizStorage.of({
      durable: true,
      get: (key) =>
        Effect.try({ try: () => storage.getItem(key), catch: () => null }).pipe(
          Effect.catch(() => fallback.get(key))
        ),
      set: (key, value) =>
        Effect.try({ try: () => storage.setItem(key, value), catch: () => null }).pipe(
          Effect.catch(() => fallback.set(key, value))
        ),
      remove: (key) =>
        Effect.try({ try: () => storage.removeItem(key), catch: () => null }).pipe(Effect.ignore)
    })
  })
}

const probeLocalStorage = (): Storage | undefined => {
  try {
    const storage = globalThis.localStorage
    const probe = "footgun-quiz:probe"
    storage.setItem(probe, "1")
    storage.removeItem(probe)
    return storage
  } catch {
    return undefined
  }
}

export const hostTokenKey = (code: string) => `footgun-quiz:host:${code}`
export const playerTokenKey = (code: string) => `footgun-quiz:player:${code}`
