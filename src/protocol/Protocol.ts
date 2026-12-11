import { Schema } from "effect"
import { AnswerIndex, CategoryChoice } from "../domain/Content.ts"
import { PlayerId, RejectionCode, SecondsPerQuestion } from "../domain/Lobby.ts"
import { LobbyView } from "../domain/LobbyView.ts"

/**
 * The WebSocket protocol between a browser and a lobby: JSON text frames,
 * each one a `ClientMessage` or a `ServerMessage`. A socket first introduces
 * itself (`HostHello`, `Join` or `Rejoin`). After every change the lobby
 * sends each socket its own `Snapshot`.
 */
export const ClientMessage = Schema.TaggedUnion({
  HostHello: { hostToken: Schema.String.check(Schema.isMaxLength(128)) },
  Join: { name: Schema.String.check(Schema.isMaxLength(200)) },
  Rejoin: { playerToken: Schema.String.check(Schema.isMaxLength(128)) },
  Configure: { category: CategoryChoice, seconds: SecondsPerQuestion },
  Start: {},
  Answer: { questionIndex: Schema.Int, choice: AnswerIndex },
  RevealNow: {},
  Next: {},
  Ping: {}
})
export type ClientMessage = typeof ClientMessage.Type

export const ServerMessage = Schema.TaggedUnion({
  /** Sent once a socket is known. A player keeps `playerToken` to reconnect. */
  Welcome: {
    role: Schema.Literals(["host", "player"]),
    playerId: Schema.NullOr(PlayerId),
    playerToken: Schema.NullOr(Schema.String)
  },
  Snapshot: { view: LobbyView },
  Rejected: { code: RejectionCode, message: Schema.String },
  /** The socket sent something the protocol does not allow. */
  ProtocolError: { message: Schema.String },
  Pong: {},
  Closed: { reason: Schema.String }
})
export type ServerMessage = typeof ServerMessage.Type

export const ClientMessageJson = Schema.fromJsonString(ClientMessage)
export const ServerMessageJson = Schema.fromJsonString(ServerMessage)

export const decodeClientMessage = Schema.decodeUnknownResult(ClientMessageJson)
export const encodeClientMessage = Schema.encodeSync(ClientMessageJson)
export const decodeServerMessage = Schema.decodeUnknownResult(ServerMessageJson)
export const encodeServerMessage = Schema.encodeSync(ServerMessageJson)

/** WebSocket close codes the lobby uses. */
export const CloseCode = {
  /** The first message did not identify the socket. */
  unidentified: 4001,
  /** The host token or player token is wrong. */
  forbidden: 4003,
  /** The lobby does not exist or has expired. */
  notFound: 4004,
  /** The socket sent a frame that is not a `ClientMessage`. */
  badMessage: 4400
} as const
