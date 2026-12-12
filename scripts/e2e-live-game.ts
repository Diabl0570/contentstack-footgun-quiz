// A scripted live game against a running stack (`pnpm dev`):
//
//   node scripts/e2e-live-game.ts http://localhost:1338
//
// It creates a lobby over HTTP, connects a host and two players over
// WebSockets, and plays two questions: question 1 with one right and one
// wrong answer, question 2 revealed by its deadline. It checks the scores,
// a reconnect, and that no player frame carried the right answer before the
// reveal. It exits 1 on the first failed check.
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Socket } from "effect/socket"
import { questionsFor } from "../src/domain/Content.ts"
import type { HostView, PlayerView } from "../src/domain/LobbyView.ts"
import { quiz } from "../src/domain/Quiz.ts"
import { lobbySocketPath, QuizApi } from "../src/protocol/Api.ts"
import { type LobbySocket, openLobbySocket } from "../src/protocol/LobbySocket.ts"
import type { ServerMessage } from "../src/protocol/Protocol.ts"

const baseUrl = process.argv[2] ?? "http://localhost:1338"
const SECONDS = 20

class CheckFailed extends Error {}
const check = (condition: unknown, message: string): void => {
  if (!condition) throw new CheckFailed(message)
  console.log(`  ok  ${message}`)
}

/** Takes messages until one matches, failing after `timeout`. */
const waitFor = <A>(
  socket: LobbySocket,
  label: string,
  pick: (message: ServerMessage) => A | undefined,
  timeout: `${number} seconds` = "10 seconds"
) =>
  Effect.gen(function*() {
    while (true) {
      const message = yield* socket.next
      const picked = pick(message)
      if (picked !== undefined) return picked
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () => Effect.die(new CheckFailed(`timed out waiting for ${label}`))
    })
  )

const hostSnapshot = (predicate: (view: HostView) => boolean) => (message: ServerMessage) =>
  message._tag === "Snapshot" && message.view._tag === "Host" && predicate(message.view.view)
    ? message.view.view
    : undefined

const playerSnapshot = (predicate: (view: PlayerView) => boolean) => (message: ServerMessage) =>
  message._tag === "Snapshot" && message.view._tag === "Player" && predicate(message.view.view)
    ? message.view.view
    : undefined

/** The paths of every key named `answer` or `revealed` in a JSON value. */
const secretPaths = (value: unknown, path = "$"): Array<string> => {
  if (Array.isArray(value)) return value.flatMap((item, i) => secretPaths(item, `${path}[${i}]`))
  if (value === null || typeof value !== "object") return []
  return Object.entries(value).flatMap(([key, inner]) => [
    ...(key === "answer" || key === "revealed" ? [`${path}.${key}`] : []),
    ...secretPaths(inner, `${path}.${key}`)
  ])
}

/**
 * Every player frame of an open question may only name the player's own
 * choice, at `$.view.view.me.answer`, never a right answer or a reveal.
 */
const checkNoLeak = (name: string, frames: ReadonlyArray<string>) => {
  let questionFrames = 0
  for (const frame of frames) {
    const message = JSON.parse(frame)
    if (message._tag !== "Snapshot" || message.view?.view?.phase?._tag !== "Question") continue
    questionFrames++
    const leaks = secretPaths(message).filter((path) => path !== "$.view.view.me.answer")
    if (leaks.length > 0) throw new CheckFailed(`${name} saw ${leaks.join(", ")} before the reveal`)
  }
  check(questionFrames > 0, `${name}: ${questionFrames} open-question frames carry no right answer`)
}

const program = Effect.gen(function*() {
  console.log(`Live game against ${baseUrl}`)
  const client = yield* HttpApiClient.make(QuizApi, { baseUrl })

  const { code, hostToken } = yield* client.lobbies.createLobby()
  check(/^[A-Z2-9]{5}$/.test(code), `POST /api/lobbies created lobby ${code}`)
  const status = yield* client.lobbies.getLobby({ params: { code } })
  check(status.exists && status.joinable && status.phase === "lobby", "GET /api/lobbies/:code says it is joinable")
  const missing = yield* client.lobbies.getLobby({ params: { code: "ZZZZ2" } })
  check(!missing.exists, "GET /api/lobbies/:code says an unknown code does not exist")

  const url = baseUrl.replace(/^http/, "ws") + lobbySocketPath(code)
  const host = yield* openLobbySocket(url)
  yield* host.send({ _tag: "HostHello", hostToken })
  yield* waitFor(host, "host welcome", (m) => (m._tag === "Welcome" && m.role === "host" ? m : undefined))

  const ada = yield* openLobbySocket(url)
  yield* ada.send({ _tag: "Join", name: "Ada" })
  const adaWelcome = yield* waitFor(ada, "Ada's welcome", (m) => (m._tag === "Welcome" ? m : undefined))
  const lin = yield* openLobbySocket(url)
  yield* lin.send({ _tag: "Join", name: "Lin" })
  const linWelcome = yield* waitFor(lin, "Lin's welcome", (m) => (m._tag === "Welcome" ? m : undefined))
  check(adaWelcome.playerToken !== null && linWelcome.playerToken !== null, "both players got a player token")

  const copycat = yield* openLobbySocket(url)
  yield* copycat.send({ _tag: "Join", name: " ada " })
  const taken = yield* waitFor(copycat, "name taken", (m) => (m._tag === "Rejected" ? m : undefined))
  check(taken.code === "NameTaken", "a second “ada” is rejected with NameTaken")

  yield* host.send({ _tag: "Configure", category: "both", seconds: SECONDS })
  yield* waitFor(host, "settings", hostSnapshot((view) => view.settings.seconds === SECONDS))
  yield* ada.send({ _tag: "Start" })
  const notHost = yield* waitFor(ada, "NotHost", (m) => (m._tag === "Rejected" ? m : undefined))
  check(notHost.code === "NotHost", "a player cannot start the game")
  yield* host.send({ _tag: "Start" })

  const questions = questionsFor(quiz, "both")
  const [q1, q2] = [questions[0]!, questions[1]!]

  // Question 1: Ada picks wrong, switches to right, Lin is wrong, and the reveal follows the last answer.
  yield* waitFor(ada, "question 1", playerSnapshot((view) => view.phase._tag === "Question"))
  yield* waitFor(lin, "question 1", playerSnapshot((view) => view.phase._tag === "Question"))
  yield* ada.send({ _tag: "Answer", questionIndex: 0, choice: (q1.answer + 1) % 4 })
  yield* ada.send({ _tag: "Answer", questionIndex: 0, choice: q1.answer })
  const switchedView = yield* waitFor(
    host,
    "Ada switched",
    hostSnapshot((view) => view.phase._tag === "Question" && view.phase.switches === 1)
  )
  check(switchedView.phase._tag === "Question" && switchedView.phase.activity.length === 1, "host sees live click and switch stats without the choice")
  yield* lin.send({ _tag: "Answer", questionIndex: 0, choice: (q1.answer + 1) % 4 })
  const reveal1 = yield* waitFor(host, "reveal 1", hostSnapshot((view) => view.phase._tag === "Reveal"))
  check(reveal1.phase._tag === "Reveal" && reveal1.phase.revealed.reason === "all-answered", "question 1 reveals when both answered")
  check(reveal1.phase._tag === "Reveal" && reveal1.phase.revealed.answer === q1.answer, "the reveal names the right answer")
  const adaAfter1 = yield* waitFor(ada, "Ada's result 1", playerSnapshot((view) => view.me.result !== null))
  const linAfter1 = yield* waitFor(lin, "Lin's result 1", playerSnapshot((view) => view.me.result !== null))
  check(adaAfter1.me.result?.correct === true && adaAfter1.me.result.points > 500, `Ada is right: ${adaAfter1.me.result?.points} points`)
  check(adaAfter1.me.result?.switchedOutcome === "saved", "Ada's switch from wrong to right is recorded as saved")
  check(linAfter1.me.result?.correct === false && linAfter1.me.result.points === 0, "Lin is wrong: 0 points")

  // Question 2: only Ada answers, so the deadline alarm reveals it.
  yield* host.send({ _tag: "Next" })
  const open2 = yield* waitFor(host, "question 2", hostSnapshot((view) => view.phase._tag === "Question"))
  yield* ada.send({ _tag: "Answer", questionIndex: 1, choice: q2.answer })
  console.log(`  ..  waiting ${SECONDS} s for the deadline alarm`)
  const reveal2 = yield* waitFor(
    host,
    "reveal 2",
    hostSnapshot((view) => view.phase._tag === "Reveal" && view.phase.question.number === 2),
    `${SECONDS + 15} seconds`
  )
  check(reveal2.phase._tag === "Reveal" && reveal2.phase.revealed.reason === "deadline", "question 2 reveals at its deadline")
  const openedAt = open2.phase._tag === "Question" ? open2.phase.startedAt : 0
  check(reveal2.serverNow - openedAt >= SECONDS * 1000, `the reveal came ${reveal2.serverNow - openedAt} ms after the start`)

  // Reconnect: a new socket with Lin's token is Lin again.
  const linAgain = yield* openLobbySocket(url)
  yield* linAgain.send({ _tag: "Rejoin", playerToken: linWelcome.playerToken! })
  const rejoined = yield* waitFor(linAgain, "Lin's rejoin", (m) => (m._tag === "Welcome" ? m : undefined))
  check(rejoined.playerId === linWelcome.playerId, "a reload reconnects Lin with her player token")

  const adaAfter2 = yield* waitFor(ada, "Ada's result 2", playerSnapshot((view) => view.phase._tag === "Reveal" && view.phase.question.number === 2))
  const final = yield* waitFor(linAgain, "Lin's standings", playerSnapshot((view) => view.phase._tag === "Reveal"))
  const [first, second] = final.standings
  check(first?.name === "Ada" && second?.name === "Lin", "Ada is first and Lin second")
  check(first?.score === adaAfter1.me.score + (adaAfter2.me.result?.points ?? 0), `Ada's total is ${first?.score}`)
  check(second?.score === 0, "Lin's total is 0")
  check(adaAfter2.me.result?.points !== undefined && adaAfter2.me.result.points >= 500, "Ada scored on question 2 too")

  checkNoLeak("Ada", yield* ada.frames)
  checkNoLeak("Lin", yield* lin.frames)

  console.log(`Passed. Lobby ${code}: Ada ${first?.score}, Lin ${second?.score}.`)
}).pipe(
  Effect.scoped,
  Effect.provide(Layer.mergeAll(FetchHttpClient.layer, Socket.layerWebSocketConstructorGlobal))
)

Effect.runPromise(program).then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
)
