import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Test from "@alchemy.run/test/Vitest"
import { assert } from "@effect/vitest"
import * as Alchemy from "alchemy"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Socket } from "effect/socket"
import Stack from "../../alchemy.run.ts"
import { quiz } from "../../src/domain/Quiz.ts"
import { lobbySocketPath, QuizApi } from "../../src/protocol/Api.ts"
import { type LobbySocket, openLobbySocket } from "../../src/protocol/LobbySocket.ts"
import type { ServerMessage } from "../../src/protocol/Protocol.ts"

// The whole stack in local dev mode: both Workers and the Lobby Durable Object
// run in workerd, so no Cloudflare account is needed.
const { test, beforeAll, deploy } = Test.make({
  providers: Cloudflare.providers(),
  state: Alchemy.localState(),
  dev: true
})

const stack = beforeAll(deploy(Stack), { timeout: 180_000 })

const next = <A>(socket: LobbySocket, pick: (message: ServerMessage) => A | undefined) =>
  Effect.gen(function*() {
    while (true) {
      const picked = pick(yield* socket.next)
      if (picked !== undefined) return picked
    }
  }).pipe(Effect.timeout("10 seconds"))

test(
  "a host and a player play one question through the Lobby Durable Object",
  Effect.gen(function*() {
    const { url } = yield* stack
    const client = yield* HttpApiClient.make(QuizApi, { baseUrl: url })
    const { code, hostToken } = yield* client.lobbies.createLobby()
    assert.isTrue((yield* client.lobbies.getLobby({ params: { code } })).joinable)

    const socketUrl = url.replace(/^http/, "ws") + lobbySocketPath(code)
    const host = yield* openLobbySocket(socketUrl)
    yield* host.send({ _tag: "HostHello", hostToken })
    yield* next(host, (m) => (m._tag === "Welcome" ? m : undefined))

    const player = yield* openLobbySocket(socketUrl)
    yield* player.send({ _tag: "Join", name: "Ada" })
    yield* next(player, (m) => (m._tag === "Welcome" ? m : undefined))

    yield* host.send({ _tag: "Start" })
    const open = yield* next(player, (m) =>
      m._tag === "Snapshot" && m.view._tag === "Player" && m.view.view.phase._tag === "Question" ? m.view.view : undefined)
    assert.notInclude(JSON.stringify(open.phase), "\"answer\"")

    yield* player.send({ _tag: "Answer", questionIndex: 0, choice: quiz.questions[0]!.answer })
    const revealed = yield* next(player, (m) =>
      m._tag === "Snapshot" && m.view._tag === "Player" && m.view.view.me.result !== null ? m.view.view : undefined)
    assert.isTrue(revealed.me.result?.correct)
    assert.isAbove(revealed.me.result?.points ?? 0, 500)
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(FetchHttpClient.layer, Socket.layerWebSocketConstructorGlobal))
  ),
  { timeout: 60_000 }
)
