import { Effect, Queue, Ref, Result, type Scope } from "effect"
import { Socket } from "effect/socket"
import { type ClientMessage, decodeServerMessage, encodeClientMessage, type ServerMessage } from "./Protocol.ts"

export interface LobbySocket {
  readonly send: (message: ClientMessage) => Effect.Effect<void, Socket.SocketError>
  /** The next message from the lobby. Frames that are not a `ServerMessage` are dropped. */
  readonly next: Effect.Effect<ServerMessage, Socket.SocketError>
  /** Every raw text frame received so far, before decoding. */
  readonly frames: Effect.Effect<ReadonlyArray<string>>
}

/**
 * Opens one WebSocket to a lobby and reads it in the background until the
 * scope closes. Each frame is decoded with the `ServerMessage` Schema.
 */
export const openLobbySocket = Effect.fnUntraced(function*(
  url: string
): Effect.fn.Return<LobbySocket, Socket.SocketError, Scope.Scope | Socket.WebSocketConstructor> {
  const socket = yield* Socket.makeWebSocket(url)
  const writer = yield* socket.writer
  const pull = yield* Socket.readerString(socket)
  const inbox = yield* Queue.unbounded<ServerMessage, Socket.SocketError>()
  const frames = yield* Ref.make<ReadonlyArray<string>>([])

  const readLoop = Effect.forever(
    Effect.flatMap(pull, (batch) =>
      Ref.update(frames, (all) => [...all, ...batch]).pipe(Effect.andThen(Queue.offerAll(
        inbox,
        batch.flatMap((frame) => {
          const decoded = decodeServerMessage(frame)
          return Result.isSuccess(decoded) ? [decoded.success] : []
        })
      ))))
  ).pipe(Effect.catch((error) => Queue.fail(inbox, error)))
  yield* Effect.forkScoped(readLoop)

  return {
    send: (message) => writer.write(encodeClientMessage(message)),
    next: Queue.take(inbox),
    frames: Ref.get(frames)
  }
})
