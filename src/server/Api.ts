import * as Cloudflare from "@alchemy.run/cloudflare"
import { Effect, Layer, Path, Result, Schema } from "effect"
import { Etag, HttpPlatform, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { LobbyCode, normalizeLobbyCode } from "../domain/Lobby.ts"
import { LOBBY_SOCKET_PATTERN, LobbyCodeUnavailable, QuizApi } from "../protocol/Api.ts"
import Lobby from "./LobbyObject.ts"
import { randomLobbyCode, randomToken } from "./secrets.ts"

// Workers have no file system, so the API gets a platform without file
// responses, and with no compression algorithms the compression middleware
// never engages.
const HttpPlatformStub = Layer.succeed(HttpPlatform.HttpPlatform, {
  platform: "web",
  compression: {
    algorithms: new Set<HttpPlatform.CompressionAlgorithm>(),
    compressResponse: (response) => Effect.succeed(response)
  },
  fileResponse: () => Effect.die("HttpPlatform.fileResponse is not supported on Workers"),
  fileWebResponse: () => Effect.die("HttpPlatform.fileWebResponse is not supported on Workers")
})

const decodeCode = Schema.decodeUnknownResult(LobbyCode)

/**
 * The game's API Worker: the `QuizApi` HttpApi for lobbies, and the
 * WebSocket route that hands each connection to its lobby's Durable Object.
 */
export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url },
  Effect.gen(function*() {
    const lobbies = yield* Lobby

    const lobbiesGroup = HttpApiBuilder.group(QuizApi, "lobbies", (handlers) =>
      handlers
        .handle("createLobby", () =>
          Effect.gen(function*() {
            for (let attempt = 0; attempt < 5; attempt++) {
              const code = yield* randomLobbyCode
              const hostToken = yield* randomToken(24)
              const created = yield* lobbies.getByName(code).create(code, hostToken).pipe(Effect.orDie)
              if (created) return { code, hostToken }
            }
            return yield* new LobbyCodeUnavailable()
          }))
        .handle("getLobby", ({ params }) =>
          Effect.gen(function*() {
            const code = normalizeLobbyCode(params.code)
            const valid = decodeCode(code)
            if (Result.isFailure(valid)) {
              return { code, exists: false, joinable: false, phase: "missing" as const, playerCount: 0 }
            }
            return yield* lobbies.getByName(valid.success).status(code).pipe(Effect.orDie)
          }))
    )

    const api = yield* HttpRouter.toHttpEffect(
      HttpApiBuilder.layer(QuizApi).pipe(
        Layer.provide(lobbiesGroup),
        Layer.provide([Etag.layer, HttpPlatformStub, Path.layer])
      )
    )

    return {
      fetch: Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const pathname = new URL(request.url, "http://localhost").pathname
        const socketRoute = LOBBY_SOCKET_PATTERN.exec(pathname)
        if (socketRoute !== null) {
          const code = decodeCode(normalizeLobbyCode(decodeURIComponent(socketRoute[1]!)))
          if (Result.isFailure(code)) return HttpServerResponse.text("Unknown lobby code.", { status: 404 })
          if (request.headers.upgrade?.toLowerCase() !== "websocket") {
            return HttpServerResponse.text("Expected a WebSocket upgrade.", { status: 426 })
          }
          return yield* lobbies.getByName(code.success).fetch(request)
        }
        return yield* api
      })
    }
  })
) {}
