import { Schema } from "effect"

export const CategoryId = Schema.Literals(["documented", "field-notes"])
export type CategoryId = typeof CategoryId.Type

/** A source category, the full quiz or a curated selection. */
export const CategoryChoice = Schema.Literals(["documented", "field-notes", "both", "content-team"])
export type CategoryChoice = typeof CategoryChoice.Type

export const ProofKind = Schema.Literals(["docs", "docs-and-observed", "observed", "our-code"])
export type ProofKind = typeof ProofKind.Type

const NonEmptyText = Schema.String.check(Schema.isMinLength(1))

export const Source = Schema.Struct({
  label: NonEmptyText,
  url: Schema.String.check(Schema.isPattern(/^https:\/\//)),
  quote: NonEmptyText
})
export type Source = typeof Source.Type

export const AnswerIndex = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
export type AnswerIndex = typeof AnswerIndex.Type

export const Question = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/)),
  category: CategoryId,
  topic: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  kind: ProofKind,
  title: NonEmptyText,
  prompt: NonEmptyText,
  options: Schema.Tuple([NonEmptyText, NonEmptyText, NonEmptyText, NonEmptyText]),
  answer: AnswerIndex,
  explain: NonEmptyText,
  /** May be empty: the UI then shows no note. */
  note: Schema.String,
  sources: Schema.Array(Source)
})
export type Question = typeof Question.Type

export const Category = Schema.Struct({
  id: CategoryId,
  title: NonEmptyText,
  description: NonEmptyText
})
export type Category = typeof Category.Type

const QuizContentFields = Schema.Struct({
  localeSetup: NonEmptyText,
  contentTeam: Schema.Tuple([NonEmptyText, NonEmptyText, NonEmptyText]),
  categories: Schema.Array(Category),
  topics: Schema.Array(NonEmptyText),
  questions: Schema.Array(Question).check(Schema.isMinLength(1))
})

export const QuizContent = QuizContentFields.check(
  Schema.makeFilter((content) => {
    const ids = new Set<string>()
    for (const question of content.questions) {
      if (ids.has(question.id)) return `duplicate question id "${question.id}"`
      ids.add(question.id)
      if (question.topic >= content.topics.length) return `question "${question.id}" names a missing topic`
      if (!content.categories.some((category) => category.id === question.category)) {
        return `question "${question.id}" names a missing category`
      }
    }
    if (new Set(content.contentTeam).size !== content.contentTeam.length) return "duplicate content team question"
    for (const id of content.contentTeam) {
      if (!ids.has(id)) return `missing content team question "${id}"`
    }
    return true
  })
)
export type QuizContent = typeof QuizContent.Type

/** The labels that the Proof block shows for each kind of proof. */
export const proofKindLabel: Record<ProofKind, string> = {
  docs: "Contentstack docs",
  "docs-and-observed": "Docs + our test stack",
  observed: "Our test stack",
  "our-code": "Our own preview code"
}

export const categoryChoiceLabel: Record<CategoryChoice, string> = {
  documented: "By the docs",
  "field-notes": "Field notes",
  both: "Full quiz",
  "content-team": "Content team"
}

export const questionsFor = (
  content: QuizContent,
  choice: CategoryChoice
): ReadonlyArray<Question> => {
  if (choice === "both") return content.questions
  if (choice === "content-team") return content.contentTeam.map((id) => content.questions.find((q) => q.id === id)!)
  return content.questions.filter((question) => question.category === choice)
}
