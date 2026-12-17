import { Result, Schema } from "effect"
import { AnswerIndex, CategoryChoice, type CategoryId, type Question, type QuizContent, questionsFor } from "../domain/Content.ts"
import { percentage, type Rank, rankFor } from "../domain/Rank.ts"

/**
 * What the solo quiz remembers between visits. Answers are keyed by question
 * id, so they stay with their question when the category changes.
 */
export const Progress = Schema.Struct({
  version: Schema.Literal(1),
  category: CategoryChoice,
  answers: Schema.Record(Schema.String, AnswerIndex),
  /** Active time spent on each answered question, in milliseconds. */
  timesMs: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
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
  const filteredTimes = progress.timesMs === undefined
    ? undefined
    : Object.fromEntries(
      Object.entries(progress.timesMs).filter(([id, ms]) => known.has(id) && ms >= 0)
    )
  return {
    version: 1,
    category: progress.category,
    answers: Object.fromEntries(Object.entries(progress.answers).filter(([id]) => known.has(id))),
    ...(filteredTimes !== undefined && Object.keys(filteredTimes).length > 0 ? { timesMs: filteredTimes } : {}),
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

export const displayNumber = (content: QuizContent, progress: Progress, id: string): number =>
  progress.category === "content-team" ? content.contentTeam.indexOf(id) + 1 : numberOf(content, id)

const isVisible = (content: QuizContent, progress: Progress, id: string): boolean =>
  visibleQuestions(content, progress).some((question) => question.id === id)

/** Answers a question. A question keeps its first answer. */
export const answer = (progress: Progress, id: string, choice: AnswerIndex, elapsedMs?: number): Progress => {
  if (progress.answers[id] !== undefined) return progress
  const nextTimes = elapsedMs === undefined
    ? progress.timesMs
    : { ...progress.timesMs, [id]: Math.max(0, Math.round(elapsedMs)) }
  return {
    ...progress,
    answers: { ...progress.answers, [id]: choice },
    ...(nextTimes !== undefined ? { timesMs: nextTimes } : {}),
    currentId: id
  }
}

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

export interface TimedQuestionStat {
  readonly number: number
  readonly title: string
  readonly elapsedMs: number
}

export interface TopicStat {
  readonly topic: string
  readonly right: number
  readonly answered: number
  readonly total: number
}

export interface CategoryStat {
  readonly id: CategoryId
  readonly title: string
  readonly right: number
  readonly answered: number
  readonly total: number
}

export interface Summary {
  readonly total: number
  readonly answered: number
  readonly right: number
  readonly percent: number
  readonly rank: Rank
  readonly unanswered: ReadonlyArray<Question>
  readonly done: boolean
  readonly currentStreak: number
  readonly bestStreak: number
  readonly totalTimeMs: number
  readonly avgTimeMs: number | null
  readonly fastestRight: TimedQuestionStat | null
  readonly slowest: TimedQuestionStat | null
  readonly byTopic: ReadonlyArray<TopicStat>
  readonly byCategory: ReadonlyArray<CategoryStat>
  readonly strip: string
}

export const summarize = (content: QuizContent, progress: Progress): Summary => {
  const questions = visibleQuestions(content, progress)
  const times = progress.timesMs ?? {}
  let answeredCount = 0
  let right = 0
  let currentStreak = 0
  let bestStreak = 0
  let totalTimeMs = 0
  let timedCount = 0
  let fastestRight: TimedQuestionStat | null = null
  let slowest: TimedQuestionStat | null = null
  const unanswered: Array<Question> = []
  const topicMap = new Map<string, { right: number; answered: number; total: number }>()
  const stripParts: Array<string> = []

  for (const question of questions) {
    const topicName = content.topics[question.topic] ?? String(question.topic)
    const topicEntry = topicMap.get(topicName) ?? { right: 0, answered: 0, total: 0 }
    topicEntry.total += 1

    const picked = progress.answers[question.id]
    if (picked === undefined) {
      unanswered.push(question)
      stripParts.push("⬜")
      topicMap.set(topicName, topicEntry)
      continue
    }

    answeredCount += 1
    topicEntry.answered += 1
    const isRight = picked === question.answer
    if (isRight) {
      right += 1
      topicEntry.right += 1
      currentStreak += 1
      bestStreak = Math.max(bestStreak, currentStreak)
      stripParts.push("🟩")
    } else {
      currentStreak = 0
      stripParts.push("🟥")
    }
    topicMap.set(topicName, topicEntry)

    const elapsed = times[question.id]
    if (elapsed !== undefined) {
      totalTimeMs += elapsed
      timedCount += 1
      const stat: TimedQuestionStat = { number: displayNumber(content, progress, question.id), title: question.title, elapsedMs: elapsed }
      if (isRight && (fastestRight === null || elapsed < fastestRight.elapsedMs)) fastestRight = stat
      if (slowest === null || elapsed > slowest.elapsedMs) slowest = stat
    }
  }

  const byTopic: Array<TopicStat> = [...topicMap.entries()].map(([topic, data]) => ({
    topic,
    right: data.right,
    answered: data.answered,
    total: data.total
  }))

  const byCategory: Array<CategoryStat> = content.categories.map((category) => {
    const inCategory = questions.filter((q) => q.category === category.id)
    const catAnswered = inCategory.filter((q) => progress.answers[q.id] !== undefined)
    const catRight = catAnswered.filter((q) => progress.answers[q.id] === q.answer).length
    return {
      id: category.id,
      title: category.title,
      right: catRight,
      answered: catAnswered.length,
      total: inCategory.length
    }
  }).filter((entry) => entry.total > 0)

  const percent = percentage(right, questions.length)
  return {
    total: questions.length,
    answered: answeredCount,
    right,
    percent,
    rank: rankFor(percent),
    unanswered,
    done: answeredCount === questions.length,
    currentStreak,
    bestStreak,
    totalTimeMs,
    avgTimeMs: timedCount === 0 ? null : Math.round(totalTimeMs / timedCount),
    fastestRight,
    slowest,
    byTopic,
    byCategory,
    strip: stripParts.join("")
  }
}

/** The text "copy my score" puts on the clipboard. */
export const scoreText = (summary: Summary, categoryLabel: string, url: string): string => {
  const speed = summary.avgTimeMs === null ? "" : ` · avg ${(summary.avgTimeMs / 1000).toFixed(1)}s`
  return [
    `Contentstack Footgun Quiz (${categoryLabel}): ${summary.right}/${summary.total} (${summary.percent}%)${speed} — ${summary.rank.title}`,
    summary.strip,
    url
  ].join("\n")
}
