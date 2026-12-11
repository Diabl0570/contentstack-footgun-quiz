import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { LobbyCode } from "../domain/Lobby.ts"

export const CreatedLobby = Schema.Struct({
  code: LobbyCode,
  hostToken: Schema.String
})
export type CreatedLobby = typeof CreatedLobby.Type

export const LobbyStatus = Schema.Struct({
  code: Schema.String,
  exists: Schema.Boolean,
  joinable: Schema.Boolean,
  phase: Schema.Literals(["missing", "lobby", "playing", "finished"]),
  playerCount: Schema.Int
})
export type LobbyStatus = typeof LobbyStatus.Type

export class LobbyCodeUnavailable extends Schema.TaggedError<LobbyCodeUnavailable>()(
  "LobbyCodeUnavailable",
  {},
  { httpApiStatus: 503 }
) {}

const createLobby = HttpApiEndpoint.post("createLobby", "/api/lobbies", {
  success: CreatedLobby,
  error: LobbyCodeUnavailable
})

const getLobby = HttpApiEndpoint.get("getLobby", "/api/lobbies/:code", {
  params: Schema.Struct({ code: Schema.String.check(Schema.isMaxLength(16)) }),
  success: LobbyStatus
})

export class LobbiesGroup extends HttpApiGroup.make("lobbies").add(createLobby).add(getLobby) {}

/**
 * The HTTP API of the Worker. `GET /api/lobbies/:code/ws` is not part of it:
 * the Worker forwards that WebSocket upgrade to the lobby's Durable Object
 * before the API sees the request.
 */
export class QuizApi extends HttpApi.make("QuizApi").add(LobbiesGroup) {}

export const lobbySocketPath = (code: string): string => `/api/lobbies/${encodeURIComponent(code)}/ws`
export const LOBBY_SOCKET_PATTERN = /^\/api\/lobbies\/([^/]+)\/ws$/
