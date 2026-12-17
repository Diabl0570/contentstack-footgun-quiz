import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { questionsFor } from "../../src/domain/Content.ts"
import {
  IDLE_TIMEOUT_MS,
  type LobbyEvent,
  LobbyState,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  nextAlarmAt
} from "../../src/domain/Lobby.ts"
import { hostView, playerView } from "../../src/domain/LobbyView.ts"
import { quiz } from "../../src/domain/Quiz.ts"
import { makeMemoryLobby } from "../support/memoryLobby.ts"
import { asPlayer, CODE, facts, given, host, HOST_TOKEN, playerId, T0 } from "../support/lobbyStory.ts"

const both = questionsFor(quiz, "both")
const first = both[0]!
const second = both[1]!
const wrong = (answer: number) => (answer + 1) % 4

/** A lobby with two players in the middle of question 1 (45 seconds). */
const inQuestion = () =>
  given(facts.created(), facts.joined("ada"), facts.joined("lin")).and({ _tag: "StartGame", actor: host }, T0)

describe("Lobby: joining", () => {
  it("a player joins with a trimmed name", () => {
    const [joined] = given(facts.created())
      .when({ _tag: "Join", playerId: playerId("ada"), name: "  Ada  ", token: "t" })
      .thenEvents("PlayerJoined")
    assert.strictEqual(joined?._tag === "PlayerJoined" && joined.name, "Ada")
  })

  it("a name is unique in the lobby, ignoring case and spaces", () => {
    given(facts.created(), facts.joined("Ada"))
      .when({ _tag: "Join", playerId: playerId("other"), name: " ADA ", token: "t2" })
      .thenRejected("NameTaken")
  })

  it("a name has 1 to 24 characters after trimming", () => {
    const story = given(facts.created())
    story.when({ _tag: "Join", playerId: playerId("x"), name: "   ", token: "t" }).thenRejected("InvalidName")
    story
      .when({ _tag: "Join", playerId: playerId("x"), name: "x".repeat(MAX_NAME_LENGTH + 1), token: "t" })
      .thenRejected("InvalidName")
    story
      .when({ _tag: "Join", playerId: playerId("x"), name: "x".repeat(MAX_NAME_LENGTH), token: "t" })
      .thenEvents("PlayerJoined")
  })

  it("a lobby takes at most 50 players", () => {
    const players = Array.from({ length: MAX_PLAYERS }, (_, i) => facts.joined(`player ${i}`))
    given(facts.created(), ...players)
      .when({ _tag: "Join", playerId: playerId("late"), name: "Late", token: "t" })
      .thenRejected("LobbyFull")
  })

  it("nobody joins after the game started", () => {
    inQuestion()
      .when({ _tag: "Join", playerId: playerId("late"), name: "Late", token: "t" })
      .thenRejected("GameAlreadyStarted")
  })

  it("a command for a missing lobby is rejected", () => {
    given().when({ _tag: "StartGame", actor: host }).thenRejected("LobbyNotFound")
  })
})

describe("Lobby: host-only commands", () => {
  it("only the host configures, starts, reveals and moves on", () => {
    const lobby = given(facts.created(), facts.joined("ada"))
    lobby
      .when({ _tag: "Configure", actor: asPlayer("ada"), settings: { category: "documented", seconds: 60 } })
      .thenRejected("NotHost")
    lobby.when({ _tag: "StartGame", actor: asPlayer("ada") }).thenRejected("NotHost")
    const playing = inQuestion()
    playing.when({ _tag: "RevealNow", actor: asPlayer("ada") }).thenRejected("NotHost")
    playing.and({ _tag: "RevealNow", actor: host }, T0 + 1000)
    playing.when({ _tag: "NextQuestion", actor: asPlayer("lin") }).thenRejected("NotHost")
  })

  it("the host cannot answer", () => {
    inQuestion().when({ _tag: "SubmitAnswer", actor: host, index: 0, choice: 0 }).thenRejected("NotAPlayer")
  })

  it("the game needs a player before it starts", () => {
    given(facts.created()).when({ _tag: "StartGame", actor: host }).thenRejected("NoPlayers")
  })

  it("start picks the questions of the chosen category and opens question 1", () => {
    const events = given(facts.created(), facts.joined("ada"), facts.configured({ category: "field-notes", seconds: 60 }))
      .when({ _tag: "StartGame", actor: host }, T0)
      .thenEvents("GameStarted", "QuestionStarted")
    const started = events[0] as Extract<LobbyEvent, { _tag: "GameStarted" }>
    assert.deepStrictEqual(
      started.questions.map((question) => question.id),
      questionsFor(quiz, "field-notes").map((question) => question.id)
    )
    const opened = events[1] as Extract<LobbyEvent, { _tag: "QuestionStarted" }>
    assert.strictEqual(opened.deadline, T0 + 60_000)
  })

  it("starts the three content team questions in the configured order", () => {
    const game = given(facts.created(), facts.joined("ada"), facts.configured({ category: "content-team", seconds: 90 }))
      .when({ _tag: "StartGame", actor: host }, T0)
      .thenState()!
    assert.strictEqual(nextAlarmAt(game), T0 + 90_000)
    assert.deepStrictEqual(game.questions.map((q) => q.id), [...quiz.contentTeam])
  })

  it("upgrades old timers without moving the deadline of an open question", () => {
    const state = inQuestion().state!
    if (state.phase._tag !== "Question") return assert.fail("Expected an open question")
    for (const seconds of [20, 30]) {
      const deadline = T0 + seconds * 1000
      const restored = Schema.decodeUnknownSync(LobbyState)({
        ...state,
        settings: { ...state.settings, seconds },
        phase: { ...state.phase, deadline }
      })
      assert.strictEqual(restored.settings.seconds, 45)
      assert.strictEqual(nextAlarmAt(restored), deadline)
      assert.strictEqual(Schema.encodeSync(LobbyState)(restored).settings.seconds, 45)
    }
  })

  it("a game starts only once", () => {
    inQuestion().when({ _tag: "StartGame", actor: host }).thenRejected("GameAlreadyStarted")
  })
})

describe("Lobby: answering", () => {
  it("a player can switch answers before the reveal, updating time and switch count", () => {
    const initial = wrong(first.answer)
    const lobby = inQuestion().and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: initial }, T0 + 2000)
    // Picking the same choice again is a no-op.
    lobby.when({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: initial }, T0 + 2500).thenEvents()
    // Switching to another choice updates choice, elapsedMs and switches.
    const [switched] = lobby
      .when({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: first.answer }, T0 + 6000)
      .thenEvents("AnswerSubmitted")
    assert.strictEqual(switched?._tag === "AnswerSubmitted" && switched.switches, 1)
    assert.strictEqual(switched?._tag === "AnswerSubmitted" && switched.elapsedMs, 6000)

    const revealed = lobby
      .and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: first.answer }, T0 + 6000)
      .when({ _tag: "RevealNow", actor: host }, T0 + 8000)
      .thenState()!
    const view = playerView(quiz, revealed, playerId("ada"), T0 + 8000)!
    assert.strictEqual(view.me.result?.correct, true)
    assert.strictEqual(view.me.result?.elapsedMs, 6000)
    assert.strictEqual(view.me.result?.switches, 1)
    assert.strictEqual(view.me.result?.switchedOutcome, "saved")
    // Scored at the 6 s switch time, not the 2 s first click: 500 + round(500 * 39/45)
    assert.strictEqual(view.me.result?.points, 933)
    assert.strictEqual(view.me.result?.basePoints, 500)
    assert.strictEqual(view.me.result?.speedBonus, 433)
  })

  it("an answer after the deadline is rejected", () => {
    inQuestion()
      .when({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: 1 }, T0 + 45_001)
      .thenRejected("QuestionClosed")
  })

  it("an answer to another question is rejected", () => {
    inQuestion()
      .when({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 1, choice: 1 }, T0 + 1000)
      .thenRejected("QuestionClosed")
  })

  it("the question reveals when every connected player answered", () => {
    inQuestion()
      .and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: first.answer }, T0 + 1000)
      .when({ _tag: "SubmitAnswer", actor: asPlayer("lin"), index: 0, choice: wrong(first.answer) }, T0 + 2000)
      .thenEvents("AnswerSubmitted", "QuestionRevealed")
  })

  it("a disconnected player does not hold up the reveal", () => {
    const lobby = inQuestion().and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: 0 }, T0 + 1000)
    lobby.when({ _tag: "Disconnect", playerId: playerId("lin") }, T0 + 2000).thenEvents(
      "PlayerDisconnected",
      "QuestionRevealed"
    )
  })

  it("the host can reveal early", () => {
    const [revealed] = inQuestion().when({ _tag: "RevealNow", actor: host }, T0 + 5000).thenEvents("QuestionRevealed")
    assert.strictEqual(revealed?._tag === "QuestionRevealed" && revealed.reason, "host")
  })

  it("next is refused while the question is open, and ends the game after the last question", () => {
    const lobby = inQuestion()
    lobby.when({ _tag: "NextQuestion", actor: host }).thenRejected("QuestionStillOpen")
    const finished = given(
      facts.created(),
      facts.joined("ada"),
      facts.configured({ category: "field-notes", seconds: 60 })
    ).and({ _tag: "StartGame", actor: host }, T0)
    const total = questionsFor(quiz, "field-notes").length
    for (let index = 0; index < total; index++) {
      finished.and({ _tag: "RevealNow", actor: host }, T0 + index * 1000 + 500)
      if (index < total - 1) finished.and({ _tag: "NextQuestion", actor: host }, T0 + (index + 1) * 1000)
    }
    finished.when({ _tag: "NextQuestion", actor: host }, T0 + total * 1000).thenEvents("GameFinished")
  })
})

describe("Lobby: scoring", () => {
  it("a right answer gets 500 plus a linear speed bonus, a wrong or missing one 0", () => {
    const state = inQuestion()
      .and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: first.answer }, T0 + 6000)
      .when({ _tag: "RevealNow", actor: host }, T0 + 10_000)
      .thenState()!
    const ada = state.players.find((player) => player.name === "ada")!
    const lin = state.players.find((player) => player.name === "lin")!
    // 6 of 45 seconds used: 500 + round(500 * 39/45)
    assert.strictEqual(ada.score, 933)
    assert.strictEqual(lin.score, 0)
    assert.strictEqual(lin.answerTimeMs, 45_000)
  })

  it("ties break by the earlier total answer time, then by name", () => {
    const state = given(facts.created(), facts.joined("zoe"), facts.joined("bea"), facts.joined("amy"))
      .and({ _tag: "StartGame", actor: host }, T0)
      // zoe and amy are right after 3 s, bea is right after 3 s too: three equal scores.
      .and({ _tag: "SubmitAnswer", actor: asPlayer("zoe"), index: 0, choice: first.answer }, T0 + 3000)
      .and({ _tag: "SubmitAnswer", actor: asPlayer("bea"), index: 0, choice: first.answer }, T0 + 3000)
      .and({ _tag: "SubmitAnswer", actor: asPlayer("amy"), index: 0, choice: first.answer }, T0 + 3000)
      .and({ _tag: "NextQuestion", actor: host }, T0 + 4000)
      // Question 2: everybody is wrong, but zoe answers fastest.
      .and({ _tag: "SubmitAnswer", actor: asPlayer("zoe"), index: 1, choice: wrong(second.answer) }, T0 + 5000)
      .and({ _tag: "SubmitAnswer", actor: asPlayer("bea"), index: 1, choice: wrong(second.answer) }, T0 + 9000)
      .when({ _tag: "SubmitAnswer", actor: asPlayer("amy"), index: 1, choice: wrong(second.answer) }, T0 + 9000)
      .thenState()!
    const view = hostView(quiz, state, T0)
    assert.deepStrictEqual(
      view.standings.map((standing) => [standing.name, standing.place]),
      [["zoe", 1], ["amy", 2], ["bea", 3]]
    )
  })
})

describe("Lobby: views", () => {
  /** The paths of every `answer` key in a view. */
  const answerPaths = (value: unknown, path = "view"): Array<string> => {
    if (Array.isArray(value)) return value.flatMap((item, i) => answerPaths(item, `${path}[${i}]`))
    if (value === null || typeof value !== "object") return []
    return Object.entries(value).flatMap(([key, inner]) => [
      ...(key === "answer" ? [`${path}.${key}`] : []),
      ...answerPaths(inner, `${path}.${key}`)
    ])
  }

  it("no view carries the right answer before the reveal", () => {
    const lobby = inQuestion().and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: 2 }, T0 + 1000)
    const state = lobby.state!
    const ada = playerView(quiz, state, playerId("ada"), T0)!
    const lin = playerView(quiz, state, playerId("lin"), T0)!
    const views = [hostView(quiz, state, T0), ada, lin]
    // `me.answer` is the player's own choice, not the right answer.
    assert.deepStrictEqual(views.map((view) => answerPaths(view)), [[], ["view.me.answer"], ["view.me.answer"]])
    for (const view of views) {
      const json = JSON.stringify(view)
      assert.notInclude(json, first.explain)
      assert.notInclude(json, first.sources[0]?.quote ?? "never")
    }
    assert.strictEqual(ada.me.answer, 2)
    assert.strictEqual(lin.me.answer, null)
    // Live click activity is visible without revealing the choice.
    assert.strictEqual(ada.phase._tag, "Question")
    if (ada.phase._tag === "Question") {
      assert.strictEqual(ada.phase.activity.length, 1)
      assert.strictEqual(ada.phase.activity[0]?.name, "ada")
      assert.strictEqual(ada.phase.activity[0]?.elapsedMs, 1000)
      assert.strictEqual(ada.phase.avgElapsedMs, 1000)
    }
  })

  it("tracks streaks, rank movement, and end-of-game awards", () => {
    const finished = given(
      facts.created(),
      facts.joined("ada"),
      facts.joined("lin"),
      facts.configured({ category: "field-notes", seconds: 60 })
    ).and({ _tag: "StartGame", actor: host }, T0)
    const qs = questionsFor(quiz, "field-notes")
    for (let index = 0; index < qs.length; index++) {
      const q = qs[index]!
      const start = T0 + index * 25_000
      if (index > 0) finished.and({ _tag: "NextQuestion", actor: host }, start)
      // Q1: lin is right, ada is wrong. After Q1: ada switches to right on every question and climbs to #1!
      if (index === 0) {
        finished
          .and({ _tag: "SubmitAnswer", actor: asPlayer("lin"), index, choice: q.answer }, start + 2000)
          .and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index, choice: wrong(q.answer) }, start + 3000)
      } else {
        finished
          .and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index, choice: wrong(q.answer) }, start + 1000)
          .and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index, choice: q.answer }, start + 2500)
          .and({ _tag: "SubmitAnswer", actor: asPlayer("lin"), index, choice: wrong(q.answer) }, start + 4000)
      }
    }
    const endState = finished.when({ _tag: "NextQuestion", actor: host }, T0 + qs.length * 25_000).thenState()!
    const view = hostView(quiz, endState, T0 + qs.length * 25_000)
    assert.strictEqual(view.phase._tag, "Finished")
    if (view.phase._tag !== "Finished") return
    const ids = view.phase.stats.awards.map((award) => award.id)
    assert.include(ids, "fastest")
    assert.include(ids, "streak")
    assert.include(ids, "comeback")
    assert.include(ids, "clutch-switch")
    assert.isNotNull(view.phase.stats.hardestQuestion)
  })

  it("the reveal shows the answer, the proof, the spread and each player's result", () => {
    const state = inQuestion()
      .and({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: first.answer }, T0 + 1000)
      .when({ _tag: "RevealNow", actor: host }, T0 + 2000)
      .thenState()!
    const view = playerView(quiz, state, playerId("ada"), T0)!
    assert.strictEqual(view.phase._tag, "Reveal")
    if (view.phase._tag !== "Reveal") return
    assert.strictEqual(view.phase.revealed.answer, first.answer)
    assert.strictEqual(view.phase.revealed.distribution[first.answer], 1)
    assert.deepStrictEqual(view.phase.revealed.sources, first.sources)
    assert.isTrue(view.me.result?.correct)
    assert.strictEqual(view.me.place, 1)
  })

  it("a player view exists only for players of the lobby", () => {
    assert.isUndefined(playerView(quiz, inQuestion().state!, playerId("stranger"), T0))
  })

  it("compares hashed networks to detect remote players without exposing network hashes", () => {
    const lobby = given(facts.created())
      .and({ _tag: "IdentifyHost", network: "net-office" }, T0)
      .and({ _tag: "Join", playerId: playerId("local"), name: "Local", token: "t1", network: "net-office" }, T0)
      .and({ _tag: "Join", playerId: playerId("remote"), name: "Remote", token: "t2", network: "net-home" }, T0)
      .and({ _tag: "Join", playerId: playerId("unknown"), name: "Unknown", token: "t3" }, T0)
    const state = lobby.state!
    const localView = playerView(quiz, state, playerId("local"), T0)!
    const remoteView = playerView(quiz, state, playerId("remote"), T0)!
    const unknownView = playerView(quiz, state, playerId("unknown"), T0)!
    assert.strictEqual(localView.me.sameNetwork, true)
    assert.strictEqual(remoteView.me.sameNetwork, false)
    assert.isNull(unknownView.me.sameNetwork)
    // Network hashes must never leak into views
    assert.notInclude(JSON.stringify(localView), "net-office")
    assert.notInclude(JSON.stringify(remoteView), "net-home")
  })
})

describe("Lobby: reconnecting and expiry", () => {
  it("a player reconnects with their token", () => {
    given(facts.created(), facts.joined("ada"), facts.disconnected("ada"))
      .when({ _tag: "Rejoin", token: "token-ada" })
      .thenEvents("PlayerReconnected")
  })

  it("an unknown token is rejected", () => {
    given(facts.created(), facts.joined("ada")).when({ _tag: "Rejoin", token: "nope" }).thenRejected("UnknownPlayer")
  })

  it("an idle lobby expires 2 hours after its last event", () => {
    const lobby = given(facts.created(), facts.joined("ada", T0 + 1000))
    lobby.when({ _tag: "Tick" }, T0 + 1000 + IDLE_TIMEOUT_MS - 1).thenEvents()
    lobby.when({ _tag: "Tick" }, T0 + 1000 + IDLE_TIMEOUT_MS).thenEvents("LobbyExpired")
    assert.strictEqual(nextAlarmAt(lobby.state!), T0 + 1000 + IDLE_TIMEOUT_MS)
  })

  it("the state survives a round trip through its Schema, as it does in storage", () => {
    const state = inQuestion().state!
    const encoded = Schema.encodeSync(LobbyState)(state)
    assert.deepStrictEqual(Schema.decodeUnknownSync(LobbyState)(JSON.parse(JSON.stringify(encoded))), state)
  })
})

describe("Lobby engine with a clock", () => {
  it.effect("the question reveals itself at the deadline, through the alarm", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(T0)
      const lobby = yield* makeMemoryLobby
      yield* lobby.run({ _tag: "CreateLobby", code: CODE, hostToken: HOST_TOKEN })
      yield* lobby.run({ _tag: "Join", playerId: playerId("ada"), name: "ada", token: "t-ada" })
      yield* lobby.run({ _tag: "Join", playerId: playerId("lin"), name: "lin", token: "t-lin" })
      yield* lobby.run({ _tag: "StartGame", actor: host })
      yield* TestClock.adjust("10 seconds")
      yield* lobby.run({ _tag: "SubmitAnswer", actor: asPlayer("ada"), index: 0, choice: first.answer })

      assert.strictEqual((yield* lobby.state)?.phase._tag, "Question")
      assert.strictEqual(yield* lobby.alarmAt, T0 + 45_000)

      yield* TestClock.adjust("34 seconds")
      assert.strictEqual((yield* lobby.state)?.phase._tag, "Question")

      yield* TestClock.adjust("1 second")
      const state = yield* lobby.state
      assert.strictEqual(state?.phase._tag, "Reveal")
      if (state?.phase._tag !== "Reveal") return
      assert.strictEqual(state.phase.reason, "deadline")
      // 10 of 45 seconds: 500 + round(500 * 35/45)
      assert.strictEqual(state.players.find((player) => player.name === "ada")?.score, 889)
      assert.strictEqual(state.players.find((player) => player.name === "lin")?.score, 0)
    }))

  it.effect("a rejection fails with the tagged error and stores nothing", () =>
    Effect.gen(function*() {
      const lobby = yield* makeMemoryLobby
      const error = yield* lobby.run({ _tag: "StartGame", actor: host }).pipe(Effect.flip)
      assert.strictEqual(error._tag, "LobbyNotFound")
      assert.isUndefined(yield* lobby.state)
    }))

  it.effect("an idle lobby deletes itself after 2 hours", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(T0)
      const lobby = yield* makeMemoryLobby
      yield* lobby.run({ _tag: "CreateLobby", code: CODE, hostToken: HOST_TOKEN })
      yield* TestClock.adjust("119 minutes")
      assert.isDefined(yield* lobby.state)
      yield* TestClock.adjust("1 minute")
      assert.isUndefined(yield* lobby.state)
      assert.strictEqual(yield* lobby.alarmAt, null)
    }))
})
