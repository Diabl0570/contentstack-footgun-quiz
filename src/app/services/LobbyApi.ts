import { Context, Effect, Layer, Schema } from "effect"
import { HttpApiClient } from "effect/http-api"
import { type CreatedLobby, type LobbyStatus, QuizApi } from "../../protocol/Api.ts"

export class LobbyApiError extends Schema.TaggedError<LobbyApiError>()("LobbyApiError", {
  message: Schema.String
}) {}

/** The lobby endpoints of the Worker's `QuizApi`, through its typed client. */
export class LobbyApi extends Context.Service<LobbyApi, {
  readonly create: Effect.Effect<CreatedLobby, LobbyApiError>
  readonly status: (code: string) => Effect.Effect<LobbyStatus, LobbyApiError>
}>()("footgun-quiz/app/LobbyApi") {
  static readonly layer = Layer.effect(
    LobbyApi,
    Effect.gen(function*() {
      const client = yield* HttpApiClient.make(QuizApi, { baseUrl: globalThis.location?.origin ?? "" })
      const failed = (message: string) => () => new LobbyApiError({ message })
      return LobbyApi.of({
        create: client.lobbies.createLobby().pipe(
          Effect.mapError(failed("The server could not create a lobby. Try again in a moment."))
        ),
        status: (code) =>
          client.lobbies.getLobby({ params: { code } }).pipe(
            Effect.mapError(failed("The server could not check that code. Try again in a moment."))
          )
      })
    })
  )
}
