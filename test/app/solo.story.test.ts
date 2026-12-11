import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Component } from "effect/ui"
import { Story } from "effect/ui/testing"
import { LoadProgress, SaveProgress, SoloMessage, SoloNoDeps } from "../../src/app/pages/Solo.ts"
import { AppRoute } from "../../src/app/routes.ts"
import { quiz } from "../../src/domain/Quiz.ts"
import { answer, decodeProgress, emptyProgress, encodeProgress } from "../../src/solo/SoloProgress.ts"

const [first, second] = [quiz.questions[0]!, quiz.questions[1]!]
const atQuestion = (number: number) => AppRoute.SoloQuestion({ params: { number } })

describe("Solo page (Story)", () => {
  it.effect("restores progress, saves an answer, and keeps the first answer", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(SoloNoDeps, { route: atQuestion(2) })
      assert.isFalse(s.model.loaded)
      s.expectExact(LoadProgress)

      const stored = encodeProgress(answer(emptyProgress(), first.id, first.answer))
      s.resolve(LoadProgress, SoloMessage.LoadedProgress({ stored, durable: true }))
      assert.isTrue(s.model.loaded)
      assert.strictEqual(s.model.progress.answers[first.id], first.answer)
      // While loaded on a question: the visit, the answer keys and the arrow keys.
      assert.strictEqual(s.subscriptions.length, 3)

      s.send(SoloMessage.PickedAnswer({ choice: 0 })).expectExact(SaveProgress)
      assert.strictEqual(s.model.progress.answers[second.id], 0)
      assert.match(s.model.announcement, /^(Correct|Not quite)/)
      const saved = decodeProgress(quiz, (s.pending[0]!.command.args as { text: string }).text)
      assert.strictEqual(saved.answers[second.id], 0)
      s.resolve(SaveProgress, Component.noop)

      s.send(SoloMessage.PickedAnswer({ choice: 3 })).expectNone()
      assert.strictEqual(s.model.progress.answers[second.id], 0)
    }))

  it.effect("a blocked storage is reported, so the page can say so", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(SoloNoDeps, { route: AppRoute.Solo() })
      s.resolve(LoadProgress, SoloMessage.LoadedProgress({ stored: null, durable: false }))
      assert.isFalse(s.model.durable)
      assert.deepStrictEqual(s.model.progress, emptyProgress())
    }))
})
