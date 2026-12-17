import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"
import { AppRoute, questionLink, quizHref } from "../../src/app/routes.ts"
import { CategoryChoice } from "../../src/domain/Content.ts"

describe("quiz links", () => {
  it("gives every selection a distinct entry link", () => {
    const links = CategoryChoice.literals.map(quizHref)
    assert.strictEqual(new Set(links).size, CategoryChoice.literals.length)
    for (const category of CategoryChoice.literals) {
      const route = Option.getOrThrow(AppRoute.parse(quizHref(category)))
      if (route._tag === "SoloContentTeam") assert.strictEqual(category, "content-team")
      else if (route._tag === "Solo") assert.strictEqual(route.search.quiz, category)
      else assert.fail("Expected a solo link")
    }
  })

  it("preserves the selection in question and results URLs", () => {
    for (const quiz of CategoryChoice.literals) {
      const question = AppRoute.SoloQuestion.href(questionLink(4, quiz))
      const results = AppRoute.SoloResults.href({ search: { quiz } })
      for (const href of [question, results]) {
        const route = Option.getOrThrow(AppRoute.parse(href))
        assert.deepStrictEqual(route.search, { quiz })
      }
    }
  })
})
