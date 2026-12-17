import { assert, describe, it } from "@effect/vitest"
import { questionsFor } from "../../src/domain/Content.ts"
import { quiz } from "../../src/domain/Quiz.ts"
import {
  answer,
  chooseCategory,
  decodeProgress,
  emptyProgress,
  encodeProgress,
  jumpTo,
  neighbour,
  nextUnanswered,
  numberOf,
  questionAt,
  resumeAt,
  summarize
} from "../../src/solo/SoloProgress.ts"

const all = quiz.questions
const fieldNotes = questionsFor(quiz, "field-notes")
const documented = questionsFor(quiz, "documented")

describe("content team edition", () => {
  it("uses only the three publishing questions and keeps full quiz answers", () => {
    const original = answer(emptyProgress(), all[0]!.id, all[0]!.answer)
    let progress = chooseCategory(quiz, original, "content-team")
    const selected = questionsFor(quiz, progress.category)
    assert.deepStrictEqual(selected.map((q) => q.id), [
      "references-do-not-publish", "reference-chain-stops", "release-item-one-locale"
    ])
    assert.strictEqual(resumeAt(quiz, progress), selected[0])
    for (const q of selected) progress = answer(progress, q.id, q.answer, 1000)
    const result = summarize(quiz, progress)
    assert.strictEqual(result.right, 3)
    assert.strictEqual(result.total, 3)
    assert.isTrue(result.done)
    assert.strictEqual(result.fastestRight?.number, 1)
    assert.strictEqual(summarize(quiz, chooseCategory(quiz, progress, "both")).right, 4)
  })
})

describe("solo progress: persistence", () => {
  it("restores what it saved", () => {
    let progress = answer(emptyProgress(), all[0]!.id, 1)
    progress = answer(progress, all[4]!.id, 2)
    const restored = decodeProgress(quiz, encodeProgress(progress))
    assert.deepStrictEqual(restored, progress)
  })

  it("starts over when the stored value is missing or broken", () => {
    assert.deepStrictEqual(decodeProgress(quiz, null), emptyProgress())
    assert.deepStrictEqual(decodeProgress(quiz, "{not json"), emptyProgress())
    assert.deepStrictEqual(decodeProgress(quiz, JSON.stringify({ version: 2 })), emptyProgress())
    assert.deepStrictEqual(
      decodeProgress(quiz, JSON.stringify({ version: 1, category: "both", answers: { x: 9 }, currentId: null })),
      emptyProgress()
    )
  })

  it("drops answers to questions the content no longer has", () => {
    const stored = JSON.stringify({ version: 1, category: "both", answers: { gone: 1, [all[0]!.id]: 3 }, currentId: "gone" })
    const restored = decodeProgress(quiz, stored)
    assert.deepStrictEqual(restored.answers, { [all[0]!.id]: 3 })
    assert.isNull(restored.currentId)
  })
})

describe("solo progress: moving around", () => {
  it("keeps the first answer to a question", () => {
    const once = answer(emptyProgress(), all[0]!.id, 1)
    assert.strictEqual(answer(once, all[0]!.id, 3).answers[all[0]!.id], 1)
  })

  it("jumps to any question without answering the earlier ones", () => {
    const progress = jumpTo(quiz, emptyProgress(), all[4]!.id)
    assert.strictEqual(progress.currentId, all[4]!.id)
    assert.deepStrictEqual(progress.answers, {})
    assert.strictEqual(numberOf(quiz, all[4]!.id), 5)
    assert.strictEqual(questionAt(quiz, 5)?.id, all[4]!.id)
    assert.isUndefined(questionAt(quiz, 16))
  })

  it("a jump outside the chosen category shows both categories", () => {
    const progress = jumpTo(quiz, emptyProgress("field-notes"), documented[0]!.id)
    assert.strictEqual(progress.category, "both")
  })

  it("moves to the previous and next question of the category", () => {
    const progress = emptyProgress("field-notes")
    assert.strictEqual(neighbour(quiz, progress, fieldNotes[1]!.id, 1)?.id, fieldNotes[2]!.id)
    assert.strictEqual(neighbour(quiz, progress, fieldNotes[1]!.id, -1)?.id, fieldNotes[0]!.id)
    assert.isUndefined(neighbour(quiz, progress, fieldNotes[0]!.id, -1))
  })

  it("skip goes to the next unanswered question and wraps around", () => {
    let progress = emptyProgress("documented")
    progress = answer(progress, documented[1]!.id, 0)
    assert.strictEqual(nextUnanswered(quiz, progress, documented[0]!.id)?.id, documented[2]!.id)
    const last = documented[documented.length - 1]!
    assert.strictEqual(nextUnanswered(quiz, progress, last.id)?.id, documented[0]!.id)
    for (const question of documented) progress = answer(progress, question.id, 0)
    assert.isUndefined(nextUnanswered(quiz, progress, documented[0]!.id))
  })

  it("resumes at the last question seen, else the first unanswered", () => {
    assert.strictEqual(resumeAt(quiz, emptyProgress()).id, all[0]!.id)
    const answered = answer(emptyProgress(), all[0]!.id, 0)
    assert.strictEqual(resumeAt(quiz, { ...answered, currentId: null }).id, all[1]!.id)
    assert.strictEqual(resumeAt(quiz, jumpTo(quiz, answered, all[9]!.id)).id, all[9]!.id)
  })
})

describe("solo progress: categories and results", () => {
  it("filters the questions by category and keeps answers across a switch", () => {
    let progress = answer(emptyProgress(), fieldNotes[0]!.id, 1)
    progress = chooseCategory(quiz, progress, "documented")
    assert.strictEqual(summarize(quiz, progress).total, documented.length)
    assert.isTrue(documented.some((question) => question.id === progress.currentId))
    progress = chooseCategory(quiz, progress, "field-notes")
    assert.strictEqual(progress.answers[fieldNotes[0]!.id], 1)
    assert.strictEqual(summarize(quiz, progress).answered, 1)
  })

  it("scores the chosen category and lists what is unanswered", () => {
    let progress = emptyProgress("field-notes")
    progress = answer(progress, fieldNotes[0]!.id, fieldNotes[0]!.answer)
    progress = answer(progress, fieldNotes[1]!.id, (fieldNotes[1]!.answer + 1) % 4)
    const summary = summarize(quiz, progress)
    assert.strictEqual(summary.right, 1)
    assert.strictEqual(summary.answered, 2)
    assert.strictEqual(summary.unanswered.length, fieldNotes.length - 2)
    assert.isFalse(summary.done)
    assert.strictEqual(summary.percent, Math.round(100 / fieldNotes.length))
  })

  it("tracks answer times, streaks, and topic breakdowns", () => {
    let progress = emptyProgress("field-notes")
    progress = answer(progress, fieldNotes[0]!.id, fieldNotes[0]!.answer, 4200)
    progress = answer(progress, fieldNotes[1]!.id, fieldNotes[1]!.answer, 1800)
    progress = answer(progress, fieldNotes[2]!.id, (fieldNotes[2]!.answer + 1) % 4, 9000)
    const restored = decodeProgress(quiz, encodeProgress(progress))
    assert.deepStrictEqual(restored, progress)

    const summary = summarize(quiz, restored)
    assert.strictEqual(summary.bestStreak, 2)
    assert.strictEqual(summary.currentStreak, 0)
    assert.strictEqual(summary.totalTimeMs, 15_000)
    assert.strictEqual(summary.avgTimeMs, 5000)
    assert.strictEqual(summary.fastestRight?.elapsedMs, 1800)
    assert.strictEqual(summary.slowest?.elapsedMs, 9000)
    assert.isAbove(summary.byTopic.length, 0)
    assert.isTrue(summary.strip.startsWith("🟩🟩🟥"))
  })
})
