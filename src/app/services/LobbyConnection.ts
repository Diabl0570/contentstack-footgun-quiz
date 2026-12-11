import { Context, Effect, Layer, Queue, Result, Schema, Stream } from "effect"
import { Socket } from "effect/socket"
import { lobbySocketPath } from "../../protocol/Api.ts"
import {
  type ClientMessage,
  CloseCode,
  decodeServerMessage,
  encodeClientMessage,
  ServerMessage
} from "../../protocol/Protocol.ts"

export const ConnectionEvent = Schema.TaggedUnion({
  Connected: {},
  Received: { message: ServerMessage },
  /** The socket dropped; the next try starts after `retryInMs`. */
  Lost: { attempt: Schema.Int, retryInMs: Schema.Int },
  /** The lobby closed the socket for good: no such lobby, or a wrong token. */
  Ended: { code: Schema.Int }
})
export type ConnectionEvent = typeof ConnectionEvent.Type

/** Exponential backoff with a cap: 0.5 s, 1 s, 2 s, 4 s, then 8 s. */
export const backoffMs = (attempt: number): number => Math.min(8000, 500 * 2 ** Math.max(0, attempt - 1))

const FINAL_CLOSE_CODES: ReadonlyArray<number> = [CloseCode.forbidden, CloseCode.notFound, CloseCode.badMessage]

const socketUrl = (code: string): string => {
  const origin = globalThis.location?.origin ?? "http://localhost"
  return origin.replace(/^http/, "ws") + lobbySocketPath(code)
}

/**
 * The WebSocket to a lobby. `events` connects while it is consumed, sends
 * the hello of the moment on every (re)connect, and reconnects with backoff
 * until the lobby ends the connection. `send` writes to the open socket.
 */
export class LobbyConnection extends Context.Service<LobbyConnection, {
  readonly events: (code: string, hello: Effect.Effect<ClientMessage | null>) => Stream.Stream<ConnectionEvent>
  readonly send: (code: string, message: ClientMessage) => Effect.Effect<boolean>
}>()("footgun-quiz/app/LobbyConnection") {
  static readonly layer = Layer.effect(
    LobbyConnection,
    Effect.gen(function*() {
      const makeWebSocket = yield* Socket.WebSocketConstructor
      const writers = new Map<string, Socket.Writer>()

      const events = (code: string, hello: Effect.Effect<ClientMessage | null>) =>
        Stream.callback<ConnectionEvent>((queue) =>
          Effect.gen(function*() {
            let attempt = 0
            const connectOnce = Effect.scoped(
              Effect.gen(function*() {
                const socket = yield* Socket.makeWebSocket(socketUrl(code)).pipe(
                  Effect.provideService(Socket.WebSocketConstructor, makeWebSocket)
                )
                const writer = yield* socket.writer
                const pull = yield* Socket.readerString(socket)
                attempt = 0
                writers.set(code, writer)
                yield* Queue.offer(queue, { _tag: "Connected" })
                const first = yield* hello
                if (first !== null) yield* writer.write(encodeClientMessage(first))
                while (true) {
                  for (const frame of yield* pull) {
                    const decoded = decodeServerMessage(frame)
                    if (Result.isSuccess(decoded)) yield* Queue.offer(queue, { _tag: "Received", message: decoded.success })
                  }
                }
              }).pipe(Effect.ensuring(Effect.sync(() => writers.delete(code))))
            )

            while (true) {
              const error = yield* Effect.flip(connectOnce)
              const reason = error.reason
              if (reason._tag === "SocketCloseError" && FINAL_CLOSE_CODES.includes(reason.code)) {
                yield* Queue.offer(queue, { _tag: "Ended", code: reason.code })
                return yield* Queue.end(queue)
              }
              attempt++
              const retryInMs = backoffMs(attempt)
              yield* Queue.offer(queue, { _tag: "Lost", attempt, retryInMs })
              yield* Effect.sleep(retryInMs)
            }
          })
        )

      const send = (code: string, message: ClientMessage) =>
        Effect.suspend(() => {
          const writer = writers.get(code)
          if (writer === undefined) return Effect.succeed(false)
          return writer.write(encodeClientMessage(message)).pipe(
            Effect.as(true),
            Effect.catch(() => Effect.succeed(false))
          )
        })

      return LobbyConnection.of({ events, send })
    })
  )
}
