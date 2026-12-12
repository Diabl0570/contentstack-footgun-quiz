import * as Cloudflare from "@alchemy.run/cloudflare"
import type { RuntimeContext } from "alchemy/RuntimeContext"
import { Clock, Effect, Result, Schema } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import {
  describeRejection,
  type LobbyCode,
  type LobbyCommand,
  type LobbyRejection,
  LobbyState,
  MAX_PLAYERS,
  PlayerId
} from "../domain/Lobby.ts"
import { hostView, playerView } from "../domain/LobbyView.ts"
import { quiz } from "../domain/Quiz.ts"
import { execute, LobbyAlarm, LobbyStore, type Outcome } from "../lobby/LobbyEngine.ts"
import type { LobbyStatus } from "../protocol/Api.ts"
import { CloseCode, decodeClientMessage, encodeServerMessage, type ServerMessage } from "../protocol/Protocol.ts"
import { hashNetwork, randomToken, sameSecret } from "./secrets.ts"

/** Who a socket belongs to. It is stored on the socket, so it survives hibernation. */
const SocketIdentity = Schema.TaggedUnion({
  Pending: { ipHash: Schema.NullOr(Schema.String) },
  Host: { ipHash: Schema.NullOr(Schema.String) },
  Player: { playerId: PlayerId, ipHash: Schema.NullOr(Schema.String) }
})
type SocketIdentity = typeof SocketIdentity.Type

const clientIpOf = (headers: Record<string, string | undefined>): string | null => {
  const cf = headers["cf-connecting-ip"]?.trim()
  if (cf) return cf
  const xff = headers["x-forwarded-for"]?.split(",")[0]?.trim()
  if (xff) return xff
  const real = headers["x-real-ip"]?.trim()
  if (real) return real
  return null
}

const STATE_KEY = "lobby"
const decodeStored = Schema.decodeUnknownResult(LobbyState)
const encodeStored = Schema.encodeSync(LobbyState)

const statusOf = (code: string, lobby: LobbyState | undefined): LobbyStatus => {
  if (lobby === undefined) return { code, exists: false, joinable: false, phase: "missing", playerCount: 0 }
  const phase = lobby.phase._tag === "Lobby" ? "lobby" : lobby.phase._tag === "Finished" ? "finished" : "playing"
  return {
    code,
    exists: true,
    joinable: phase === "lobby" && lobby.players.length < MAX_PLAYERS,
    phase,
    playerCount: lobby.players.length
  }
}

/**
 * One lobby of a live game. The state lives in Durable Object storage, the
 * deadline and the idle cleanup run on the object's alarm, and the sockets
 * are hibernatable: each one carries its identity as an attachment.
 */
export default class Lobby extends Cloudflare.DurableObject<Lobby>()(
  "Lobby",
  Effect.gen(function*() {
    const state = yield* Cloudflare.DurableObjectState

    return Effect.gen(function*() {
      // Storage calls need the runtime of this activation; the store and the
      // alarm are services without requirements, so they carry it with them.
      const runtime = yield* Effect.context<RuntimeContext>()
      const inRuntime = <A, E>(effect: Effect.Effect<A, E, RuntimeContext>) => Effect.provideContext(effect, runtime)

      const store = LobbyStore.of({
        load: inRuntime(state.storage.get<unknown>(STATE_KEY)).pipe(
          Effect.map((stored) => {
            if (stored === undefined) return undefined
            const decoded = decodeStored(stored)
            return Result.isSuccess(decoded) ? decoded.success : undefined
          })
        ),
        save: (lobby) => inRuntime(state.storage.put(STATE_KEY, encodeStored(lobby))),
        clear: inRuntime(state.storage.deleteAll())
      })
      const alarm = LobbyAlarm.of({
        set: (at) => inRuntime(state.storage.setAlarm(at)),
        clear: inRuntime(state.storage.deleteAlarm())
      })

      const run = (command: LobbyCommand): Effect.Effect<Outcome, LobbyRejection> =>
        execute(command).pipe(Effect.provideService(LobbyStore, store), Effect.provideService(LobbyAlarm, alarm))

      const send = (socket: Cloudflare.WebSocket, message: ServerMessage) =>
        socket.send(encodeServerMessage(message)).pipe(Effect.ignore)

      const identityOf = (socket: Cloudflare.WebSocket): Effect.Effect<SocketIdentity> =>
        socket.getAttachment(SocketIdentity).pipe(
          Effect.orElseSucceed((): SocketIdentity => ({ _tag: "Pending", ipHash: null }))
        )

      const reject = (socket: Cloudflare.WebSocket, rejection: LobbyRejection) =>
        send(socket, { _tag: "Rejected", code: rejection._tag, message: describeRejection(rejection) })

      const snapshotFor = (identity: SocketIdentity, lobby: LobbyState, now: number): ServerMessage | undefined => {
        switch (identity._tag) {
          case "Pending":
            return undefined
          case "Host":
            return { _tag: "Snapshot", view: { _tag: "Host", view: hostView(quiz, lobby, now) } }
          case "Player": {
            const view = playerView(quiz, lobby, identity.playerId, now)
            return view === undefined ? undefined : { _tag: "Snapshot", view: { _tag: "Player", view } }
          }
        }
      }

      /** Sends every socket its own view, or closes them all when the lobby is gone. */
      const broadcast = Effect.fn("Lobby.broadcast")(function*(lobby: LobbyState | undefined) {
        const now = yield* Clock.currentTimeMillis
        for (const socket of yield* state.getWebSockets()) {
          if (lobby === undefined) {
            yield* send(socket, { _tag: "Closed", reason: "The lobby has expired." })
            yield* socket.close(CloseCode.notFound, "lobby expired")
            continue
          }
          const snapshot = snapshotFor(yield* identityOf(socket), lobby, now)
          if (snapshot !== undefined) yield* send(socket, snapshot)
        }
      })

      /** Runs a command for a socket: a rejection goes back to that socket only. */
      const runFor = (socket: Cloudflare.WebSocket, command: LobbyCommand) =>
        run(command).pipe(
          Effect.tap((outcome) => broadcast(outcome.state)),
          Effect.tapError((rejection) => reject(socket, rejection)),
          Effect.option
        )

      const welcome = Effect.fn("Lobby.welcome")(function*(
        socket: Cloudflare.WebSocket,
        identity: SocketIdentity,
        playerToken: string | null
      ) {
        yield* socket.setAttachment(SocketIdentity, identity).pipe(Effect.orDie)
        yield* send(socket, {
          _tag: "Welcome",
          role: identity._tag === "Host" ? "host" : "player",
          playerId: identity._tag === "Player" ? identity.playerId : null,
          playerToken
        })
      })

      const protocolError = (socket: Cloudflare.WebSocket, message: string) =>
        send(socket, { _tag: "ProtocolError", message }).pipe(
          Effect.andThen(socket.close(CloseCode.badMessage, message))
        )

      /** Marks a player offline when their last socket goes away. */
      const disconnect = Effect.fn("Lobby.disconnect")(function*(socket: Cloudflare.WebSocket) {
        const identity = yield* identityOf(socket)
        if (identity._tag !== "Player") return
        for (const other of yield* state.getWebSockets()) {
          if (other.ws === socket.ws) continue
          const otherIdentity = yield* identityOf(other)
          if (otherIdentity._tag === "Player" && otherIdentity.playerId === identity.playerId) return
        }
        yield* run({ _tag: "Disconnect", playerId: identity.playerId }).pipe(
          Effect.flatMap((outcome) => broadcast(outcome.state)),
          Effect.ignore
        )
      })

      return {
        /** Creates the lobby. False when the code is already in use. */
        create: (code: LobbyCode, hostToken: string) =>
          run({ _tag: "CreateLobby", code, hostToken }).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false)
          ),

        status: (code: string) => store.load.pipe(Effect.map((lobby) => statusOf(code, lobby))),

        fetch: Effect.gen(function*() {
          const request = yield* HttpServerRequest.HttpServerRequest
          if (request.headers.upgrade?.toLowerCase() !== "websocket") {
            return HttpServerResponse.text("Expected a WebSocket upgrade.", { status: 426 })
          }
          const lobby = yield* store.load
          if (lobby === undefined) {
            return HttpServerResponse.text("This lobby does not exist.", { status: 404 })
          }
          const ip = clientIpOf(request.headers)
          const ipHash = ip === null ? null : yield* hashNetwork(lobby.code, ip)
          const [response, socket] = yield* Cloudflare.upgrade()
          yield* socket.setAttachment(SocketIdentity, { _tag: "Pending", ipHash }).pipe(Effect.orDie)
          return response
        }),

        webSocketMessage: Effect.fn("Lobby.webSocketMessage")(function*(
          socket: Cloudflare.WebSocket,
          message: string | ArrayBuffer
        ) {
          const text = typeof message === "string" ? message : new TextDecoder().decode(message)
          const decoded = decodeClientMessage(text)
          if (Result.isFailure(decoded)) return yield* protocolError(socket, "That is not a message of this game.")
          const incoming = decoded.success
          const identity = yield* identityOf(socket)

          switch (incoming._tag) {
            case "Ping":
              return yield* send(socket, { _tag: "Pong" })

            case "HostHello": {
              const lobby = yield* store.load
              if (lobby === undefined) {
                yield* send(socket, { _tag: "Closed", reason: "This lobby does not exist." })
                return yield* socket.close(CloseCode.notFound, "no such lobby")
              }
              if (!sameSecret(incoming.hostToken, lobby.hostToken)) {
                yield* send(socket, { _tag: "Rejected", code: "NotHost", message: "This host link is not valid." })
                return yield* socket.close(CloseCode.forbidden, "wrong host token")
              }
              yield* welcome(socket, { _tag: "Host", ipHash: identity.ipHash }, null)
              const identified = yield* run({ _tag: "IdentifyHost", network: identity.ipHash }).pipe(Effect.option)
              return yield* broadcast(identified._tag === "Some" ? identified.value.state : lobby)
            }

            case "Join": {
              if (identity._tag !== "Pending") return yield* protocolError(socket, "This socket has already joined.")
              const playerId = PlayerId.make(yield* randomToken(12))
              const token = yield* randomToken(24)
              const joined = yield* run({
                _tag: "Join",
                playerId,
                name: incoming.name,
                token,
                network: identity.ipHash
              }).pipe(
                Effect.tapError((rejection) => reject(socket, rejection)),
                Effect.option
              )
              if (joined._tag === "None") return
              yield* welcome(socket, { _tag: "Player", playerId, ipHash: identity.ipHash }, token)
              return yield* broadcast(joined.value.state)
            }

            case "Rejoin": {
              if (identity._tag !== "Pending") return yield* protocolError(socket, "This socket has already joined.")
              const rejoined = yield* run({
                _tag: "Rejoin",
                token: incoming.playerToken,
                network: identity.ipHash
              }).pipe(
                Effect.tapError((rejection) => reject(socket, rejection)),
                Effect.option
              )
              if (rejoined._tag === "None") return
              const event = rejoined.value.events[0]
              if (event?._tag !== "PlayerReconnected") return
              yield* welcome(socket, { _tag: "Player", playerId: event.playerId, ipHash: identity.ipHash }, incoming.playerToken)
              return yield* broadcast(rejoined.value.state)
            }

            default: {
              if (identity._tag === "Pending") {
                return yield* protocolError(socket, "Say who you are first: host or player.")
              }
              const actor = identity._tag === "Host"
                ? ({ _tag: "Host" } as const)
                : ({ _tag: "Player", playerId: identity.playerId } as const)
              const command: LobbyCommand = incoming._tag === "Configure"
                ? { _tag: "Configure", actor, settings: { category: incoming.category, seconds: incoming.seconds } }
                : incoming._tag === "Start"
                ? { _tag: "StartGame", actor }
                : incoming._tag === "Answer"
                ? { _tag: "SubmitAnswer", actor, index: incoming.questionIndex, choice: incoming.choice }
                : incoming._tag === "RevealNow"
                ? { _tag: "RevealNow", actor }
                : { _tag: "NextQuestion", actor }
              yield* runFor(socket, command)
              return
            }
          }
        }),

        webSocketClose: Effect.fn("Lobby.webSocketClose")(function*(
          socket: Cloudflare.WebSocket,
          code: number,
          reason: string
        ) {
          yield* disconnect(socket)
          yield* socket.close(code === 1005 || code === 1006 ? 1000 : code, reason)
        }),

        webSocketError: Effect.fn("Lobby.webSocketError")(function*(socket: Cloudflare.WebSocket) {
          yield* disconnect(socket)
        }),

        alarm: () =>
          run({ _tag: "Tick" }).pipe(
            Effect.flatMap((outcome) => (outcome.events.length > 0 ? broadcast(outcome.state) : Effect.void)),
            Effect.ignore
          )
      }
    })
  })
) {}
