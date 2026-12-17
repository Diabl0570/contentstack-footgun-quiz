import { assert, describe, it } from "@effect/vitest"
import { Result, Schema } from "effect"
import raw from "../../content/quiz-content.json" with { type: "json" }
import { QuizContent, questionsFor } from "../../src/domain/Content.ts"
import { quiz } from "../../src/domain/Quiz.ts"
import { percentage, rankFor, RANKS, rankRange } from "../../src/domain/Rank.ts"
import { pointsFor } from "../../src/domain/Scoring.ts"

const decode = Schema.decodeUnknownResult(QuizContent)

describe("quiz content", () => {
  it("decodes with the Schema and keeps the text exactly as written", () => {
    assert.isTrue(Result.isSuccess(decode(raw)))
    assert.strictEqual(quiz.questions.length, 11)
    assert.deepStrictEqual(quiz.questions.map((question) => question.prompt), raw.questions.map((q) => q.prompt))
    assert.deepStrictEqual(quiz.questions.flatMap((q) => q.sources.map((s) => s.quote)), raw.questions.flatMap((q) => q.sources.map((s) => s.quote)))
  })

  it("splits into the two categories", () => {
    assert.strictEqual(questionsFor(quiz, "documented").length, 7)
    assert.strictEqual(questionsFor(quiz, "field-notes").length, 4)
    assert.strictEqual(questionsFor(quiz, "both").length, 11)
    assert.deepStrictEqual(quiz.categories.map((category) => category.title), ["By the docs", "Field notes"])
  })

  it("rejects missing and repeated questions in the content team selection", () => {
    const [first, second] = raw.contentTeam
    assert.isTrue(Result.isFailure(decode({ ...raw, contentTeam: [first, second, "missing"] })))
    assert.isTrue(Result.isFailure(decode({ ...raw, contentTeam: [first, second, first] })))
  })

  it("every question by the docs links to at least one source", () => {
    for (const question of questionsFor(quiz, "documented")) {
      assert.isAbove(question.sources.length, 0, question.id)
    }
  })

  it("gives every source of a question a distinct page and quote", () => {
    for (const question of quiz.questions) {
      const keys = question.sources.map((source) => `${source.url} ${source.quote}`)
      assert.strictEqual(new Set(keys).size, keys.length, question.id)
    }
  })

  it("rejects content with a duplicate id, a missing topic or a bad answer", () => {
    const first = raw.questions[0]!
    assert.isTrue(Result.isFailure(decode({ ...raw, questions: [first, first] })))
    assert.isTrue(Result.isFailure(decode({ ...raw, questions: [{ ...first, topic: 99 }] })))
    assert.isTrue(Result.isFailure(decode({ ...raw, questions: [{ ...first, answer: 4 }] })))
    assert.isTrue(Result.isFailure(decode({ ...raw, questions: [{ ...first, options: first.options.slice(0, 3) }] })))
    assert.isTrue(Result.isFailure(decode({ ...raw, questions: [{ ...first, sources: [{ label: "x", url: "http://insecure.example", quote: "q" }] }] })))
  })
})

describe("ranks and points", () => {
  it("ranks by percentage, with the full ladder covered", () => {
    assert.strictEqual(rankFor(0).title, "Fallback Fledgling")
    assert.strictEqual(rankFor(percentage(7, 15)).title, "Release Wrangler")
    assert.strictEqual(rankFor(percentage(15, 15)).title, "Snapshot Whisperer")
    assert.strictEqual(rankFor(99).title, "Locale Cartographer")
    assert.deepStrictEqual(RANKS.map(rankRange), ["0–24%", "25–44%", "45–64%", "65–84%", "85–99%", "100%"])
  })

  it("gives 1000 points at once, 500 at the deadline and 0 when wrong", () => {
    assert.strictEqual(pointsFor({ correct: true, elapsedMs: 0, limitMs: 20_000 }), 1000)
    assert.strictEqual(pointsFor({ correct: true, elapsedMs: 10_000, limitMs: 20_000 }), 750)
    assert.strictEqual(pointsFor({ correct: true, elapsedMs: 20_000, limitMs: 20_000 }), 500)
    assert.strictEqual(pointsFor({ correct: true, elapsedMs: 99_000, limitMs: 20_000 }), 500)
    assert.strictEqual(pointsFor({ correct: false, elapsedMs: 0, limitMs: 20_000 }), 0)
  })
})
