import { Result, Schema } from "effect"
import { AnswerIndex, CategoryChoice, type Question, type QuizContent, questionsFor } from "../domain/Content.ts"
import { percentage, type Rank, rankFor } from "../domain/Rank.ts"

/**
 * What the solo quiz remembers between visits. Answers are keyed by question
 * id, so they stay with their question when the category changes.
 */
export const Progress = Schema.Struct({
  version: Schema.Literal(1),
  category: CategoryChoice,
  answers: Schema.Record(Schema.String, AnswerIndex),
  /** The question the player looked at last, to resume `/solo`. */
  currentId: Schema.NullOr(Schema.String)
})
export type Progress = typeof Progress.Type

export const STORAGE_KEY = "footgun-quiz:solo:v1"

const ProgressJson = Schema.fromJsonString(Progress)
const decodeJson = Schema.decodeUnknownResult(ProgressJson)
export const encodeProgress = Schema.encodeSync(ProgressJson)

export const emptyProgress = (category: CategoryChoice = "both"): Progress => ({
  version: 1,
  category,
  answers: {},
  currentId: null
})

/**
 * Reads stored progress. Anything that does not decode starts over, and
 * answers or a current question that the content no longer has are dropped.
 */
export const decodeProgress = (content: QuizContent, stored: string | null): Progress => {
  if (stored === null) return emptyProgress()
  const decoded = decodeJson(stored)
  if (Result.isFailure(decoded)) return emptyProgress()
  const known = new Set(content.questions.map((question) => question.id))
  const progress = decoded.success
  return {
    ...progress,
    answers: Object.fromEntries(Object.entries(progress.answers).filter(([id]) => known.has(id))),
    currentId: progress.currentId !== null && known.has(progress.currentId) ? progress.currentId : null
  }
}

/** The 1-based number of a question in the full quiz, used in links: `/solo/5`. */
export const numberOf = (content: QuizContent, id: string): number =>
  content.questions.findIndex((question) => question.id === id) + 1

export const questionAt = (content: QuizContent, number: number): Question | undefined =>
  Number.isInteger(number) ? content.questions[number - 1] : undefined

export const visibleQuestions = (content: QuizContent, progress: Progress): ReadonlyArray<Question> =>
  questionsFor(content, progress.category)

const isVisible = (content: QuizContent, progress: Progress, id: string): boolean =>
  visibleQuestions(content, progress).some((question) => question.id === id)

/** Answers a question. A question keeps its first answer. */
export const answer = (progress: Progress, id: string, choice: AnswerIndex): Progress =>
  progress.answers[id] !== undefined
    ? progress
    : { ...progress, answers: { ...progress.answers, [id]: choice }, currentId: id }

/**
 * Opens any question, answered or not. A question outside the chosen
 * category switches the category to both, so a shared link always works.
 */
export const jumpTo = (content: QuizContent, progress: Progress, id: string): Progress => ({
  ...progress,
  category: isVisible(content, progress, id) ? progress.category : "both",
  currentId: id
})

/** The question before or after `id` in the chosen category, if any. */
export const neighbour = (
  content: QuizContent,
  progress: Progress,
  id: string,
  direction: -1 | 1
): Question | undefined => {
  const questions = visibleQuestions(content, progress)
  const index = questions.findIndex((question) => question.id === id)
  return index === -1 ? questions[0] : questions[index + direction]
}

/**
 * Skips to the next unanswered question after `id`, wrapping around. It is
 * undefined when every other question has an answer.
 */
export const nextUnanswered = (content: QuizContent, progress: Progress, id: string | null): Question | undefined => {
  const questions = visibleQuestions(content, progress)
  const start = id === null ? -1 : questions.findIndex((question) => question.id === id)
  for (let step = 1; step <= questions.length; step++) {
    const candidate = questions[(start + step + questions.length) % questions.length]!
    if (candidate.id !== id && progress.answers[candidate.id] === undefined) return candidate
  }
  return undefined
}

/** The question `/solo` opens: the last one seen, else the first unanswered, else the first. */
export const resumeAt = (content: QuizContent, progress: Progress): Question => {
  const questions = visibleQuestions(content, progress)
  if (progress.currentId !== null && isVisible(content, progress, progress.currentId)) {
    return content.questions.find((question) => question.id === progress.currentId)!
  }
  return nextUnanswered(content, progress, null) ?? questions[0] ?? content.questions[0]!
}

/** Changes the category. Answers stay; the current question moves into the new set. */
export const chooseCategory = (content: QuizContent, progress: Progress, category: CategoryChoice): Progress => {
  const next = { ...progress, category }
  if (progress.currentId !== null && isVisible(content, next, progress.currentId)) return next
  return { ...next, currentId: (nextUnanswered(content, next, null) ?? visibleQuestions(content, next)[0])?.id ?? null }
}

export interface Summary {
  readonly total: number
  readonly answered: number
  readonly right: number
  readonly percent: number
  readonly rank: Rank
  readonly unanswered: ReadonlyArray<Question>
  readonly done: boolean
}

export const summarize = (content: QuizContent, progress: Progress): Summary => {
  const questions = visibleQuestions(content, progress)
  const answered = questions.filter((question) => progress.answers[question.id] !== undefined)
  const right = answered.filter((question) => progress.answers[question.id] === question.answer).length
  const percent = percentage(right, questions.length)
  return {
    total: questions.length,
    answered: answered.length,
    right,
    percent,
    rank: rankFor(percent),
    unanswered: questions.filter((question) => progress.answers[question.id] === undefined),
    done: answered.length === questions.length
  }
}

/** The text "copy my score" puts on the clipboard. */
export const scoreText = (summary: Summary, categoryLabel: string, url: string): string =>
  `I scored ${summary.right}/${summary.total} (${summary.percent}%) on the Contentstack Footgun Quiz ` +
  `(${categoryLabel}): ${summary.rank.title}. ${url}`
