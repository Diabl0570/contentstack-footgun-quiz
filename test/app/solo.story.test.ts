import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Component } from "effect/ui"
import { Story } from "effect/ui/testing"
import { LoadProgress, SaveProgress, SoloMessage, SoloNoDeps } from "../../src/app/pages/Solo.ts"
import { AppRoute } from "../../src/app/routes.ts"
import { Celebrate } from "../../src/app/services/Confetti.ts"
import { quiz } from "../../src/domain/Quiz.ts"
import { answer, decodeProgress, emptyProgress, encodeProgress } from "../../src/solo/SoloProgress.ts"

const [first, second] = [quiz.questions[0]!, quiz.questions[1]!]
const atQuestion = (number: number) => AppRoute.SoloQuestion({ params: { number } })

describe("Solo page (Story)", () => {
  it.effect("restores progress, saves an answer with time, celebrates a right answer, and keeps the first answer", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(SoloNoDeps, { route: atQuestion(2) })
      assert.isFalse(s.model.loaded)
      s.expectExact(LoadProgress)

      const stored = encodeProgress(answer(emptyProgress(), first.id, first.answer))
      s.resolve(LoadProgress, SoloMessage.LoadedProgress({ stored, durable: true }))
      assert.isTrue(s.model.loaded)
      assert.strictEqual(s.model.progress.answers[first.id], first.answer)
      // While loaded on a question: the visit, the answer keys, the timer and the arrow keys.
      assert.strictEqual(s.subscriptions.length, 4)

      s.send(SoloMessage.TickedTimer({ deltaMs: 2500 })).expectNone()
      assert.strictEqual(s.model.questionElapsedMs, 2500)

      s.send(SoloMessage.PickedAnswer({ choice: second.answer })).expectExact(SaveProgress, Celebrate)
      assert.strictEqual(s.model.progress.answers[second.id], second.answer)
      assert.strictEqual(s.model.progress.timesMs?.[second.id], 2500)
      assert.match(s.model.announcement, /^Correct/)
      const saved = decodeProgress(quiz, (s.pending[0]!.command.args as { text: string }).text)
      assert.strictEqual(saved.answers[second.id], second.answer)
      assert.strictEqual(saved.timesMs?.[second.id], 2500)
      s.resolve(SaveProgress, Component.noop)
      s.resolve(Celebrate, Component.noop)

      s.send(SoloMessage.PickedAnswer({ choice: (second.answer + 1) % 4 })).expectNone()
      assert.strictEqual(s.model.progress.answers[second.id], second.answer)
    }))

  it.effect("a blocked storage is reported, so the page can say so", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(SoloNoDeps, { route: AppRoute.Solo() })
      s.resolve(LoadProgress, SoloMessage.LoadedProgress({ stored: null, durable: false }))
      assert.isFalse(s.model.durable)
      assert.deepStrictEqual(s.model.progress, emptyProgress())
    }))
})
