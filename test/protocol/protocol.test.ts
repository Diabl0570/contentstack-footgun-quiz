import { assert, describe, it } from "@effect/vitest"
import { Result } from "effect"
import { hostView, playerView } from "../../src/domain/LobbyView.ts"
import { quiz } from "../../src/domain/Quiz.ts"
import {
  type ClientMessage,
  decodeClientMessage,
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
  type ServerMessage
} from "../../src/protocol/Protocol.ts"
import { asPlayer, facts, given, host, playerId, T0 } from "../support/lobbyStory.ts"

const clientMessages: ReadonlyArray<ClientMessage> = [
  { _tag: "HostHello", hostToken: "secret" },
  { _tag: "Join", name: "Ada" },
  { _tag: "Rejoin", playerToken: "token" },
  { _tag: "Configure", category: "field-notes", seconds: 45 },
  { _tag: "Start" },
  { _tag: "Answer", questionIndex: 3, choice: 2 },
  { _tag: "RevealNow" },
  { _tag: "Next" },
  { _tag: "Ping" }
]

describe("wire protocol", () => {
  it("round-trips every client message through JSON", () => {
    for (const message of clientMessages) {
      const text = encodeClientMessage(message)
      assert.isString(text)
      const decoded = decodeClientMessage(text)
      assert.isTrue(Result.isSuccess(decoded), message._tag)
      if (Result.isSuccess(decoded)) assert.deepStrictEqual(decoded.success, message)
    }
  })

  it("round-trips server messages, with a host and a player snapshot", () => {
    const state = given(facts.created(), facts.joined("ada"))
      .and({ _tag: "StartGame", actor: host }, T0)
      .and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: 1 }, T0 + 500).state!
    const messages: ReadonlyArray<ServerMessage> = [
      { _tag: "Welcome", role: "player", playerId: playerId("ada"), playerToken: "token-ada" },
      { _tag: "Welcome", role: "host", playerId: null, playerToken: null },
      { _tag: "Snapshot", view: { _tag: "Host", view: hostView(quiz, state, T0) } },
      { _tag: "Snapshot", view: { _tag: "Player", view: playerView(quiz, state, playerId("ada"), T0)! } },
      { _tag: "Rejected", code: "NameTaken", message: "taken" },
      { _tag: "ProtocolError", message: "bad" },
      { _tag: "Pong" },
      { _tag: "Closed", reason: "expired" }
    ]
    for (const message of messages) {
      const decoded = decodeServerMessage(encodeServerMessage(message))
      assert.isTrue(Result.isSuccess(decoded), message._tag)
      if (Result.isSuccess(decoded)) assert.deepStrictEqual(decoded.success, message)
    }
  })

  it("rejects frames that are not a client message", () => {
    const bad = [
      "not json",
      "{}",
      JSON.stringify({ _tag: "Answer", questionIndex: 0, choice: 4 }),
      JSON.stringify({ _tag: "Answer", questionIndex: 0.5, choice: 1 }),
      JSON.stringify({ _tag: "Configure", category: "everything", seconds: 45 }),
      JSON.stringify({ _tag: "Configure", category: "both", seconds: 20 }),
      JSON.stringify({ _tag: "Configure", category: "both", seconds: 30 }),
      JSON.stringify({ _tag: "Join", name: "x".repeat(201) }),
      JSON.stringify({ _tag: "Shutdown" })
    ]
    for (const frame of bad) assert.isTrue(Result.isFailure(decodeClientMessage(frame)), frame)
  })
})
