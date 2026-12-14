import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Component } from "effect/ui"
import { Story } from "effect/ui/testing"
import { latestResponse, perfectRound, responseText, SendToLobby } from "../../src/app/live/live.ts"
import { PlayMessage, PlayNoDeps } from "../../src/app/pages/Play.ts"
import { hostView, playerView } from "../../src/domain/LobbyView.ts"
import { quiz } from "../../src/domain/Quiz.ts"
import { asPlayer, CODE, facts, given, host, playerId, T0 } from "../support/lobbyStory.ts"

describe("Room activity", () => {
  it.effect("sends a join submitted while connecting once the socket opens", () =>
    Effect.gen(function*() {
      const story = yield* Story.make(PlayNoDeps, { code: CODE })
      story.send(PlayMessage.UpdatedName({ name: " Ada " }))
      story.send(PlayMessage.SubmittedJoin()).expectNone()
      story.send(PlayMessage.ChangedConnection({ event: { _tag: "Connected" }, at: T0 })).expectExact(SendToLobby)
      assert.deepStrictEqual(story.pending[0]!.command.args, { code: CODE, message: { _tag: "Join", name: "Ada" } })
      story.resolve(SendToLobby, Component.noop)
      story.send(PlayMessage.SubmittedJoin()).expectNone()
    }))

  it("reports timing and switches without choices, including the answer that triggers reveal", () => {
    const right = quiz.questions[0]!.answer
    const game = given(facts.created(), facts.joined("Ada"), facts.joined("Lin"))
      .and({ _tag: "StartGame", actor: host }, T0)
      .and({ _tag: "SubmitAnswer", actor: asPlayer("Ada"), index: 0, choice: (right + 1) % 4 }, T0 + 1000)
    const open = playerView(quiz, game.state!, playerId("Lin"), T0 + 1000)!.phase
    if (open._tag !== "Question") return assert.fail("Expected a question")
    assert.deepStrictEqual(open.activity, [{ playerId: playerId("Ada"), name: "Ada", elapsedMs: 1000, switches: 0 }])
    assert.strictEqual(responseText(open.activity[0]!), "Ada answered in 1.0 s")
    assert.isUndefined(latestResponse(open.activity, playerId("Ada")))
    game.and({ _tag: "SubmitAnswer", actor: asPlayer("Ada"), index: 0, choice: right }, T0 + 2500)
      .and({ _tag: "SubmitAnswer", actor: asPlayer("Lin"), index: 0, choice: right }, T0 + 3200)
    const view = hostView(quiz, game.state!, T0 + 3200)
    if (view.phase._tag !== "Reveal") return assert.fail("Expected automatic reveal")
    const activity = view.phase.activity!
    assert.strictEqual(responseText(latestResponse(activity, playerId("Lin"))!), "Ada switched at 2.5 s")
    assert.strictEqual(responseText(latestResponse(activity, playerId("Ada"))!), "Lin answered in 3.2 s")
    assert.isTrue(perfectRound(view.phase.revealed.correctCount, view.standings.length))
  })

  it("reserves shared celebrations for a whole multiplayer room", () => {
    assert.isFalse(perfectRound(0, 0))
    assert.isFalse(perfectRound(1, 1))
    assert.isFalse(perfectRound(2, 3))
    assert.isTrue(perfectRound(3, 3))
  })
})
