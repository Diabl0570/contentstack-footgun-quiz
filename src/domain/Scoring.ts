export const BASE_POINTS = 500
export const MAX_SPEED_BONUS = 500

export interface PointsBreakdown {
  readonly basePoints: number
  readonly speedBonus: number
  readonly points: number
}

/**
 * A right answer gets 500 points plus up to 500 for speed, linear over the
 * time limit: 1000 at once, 500 at the deadline. A wrong or missing answer
 * gets 0.
 */
export const pointsBreakdown = (input: {
  readonly correct: boolean
  readonly elapsedMs: number
  readonly limitMs: number
}): PointsBreakdown => {
  if (!input.correct) return { basePoints: 0, speedBonus: 0, points: 0 }
  const elapsed = Math.min(Math.max(input.elapsedMs, 0), input.limitMs)
  const left = input.limitMs <= 0 ? 0 : 1 - elapsed / input.limitMs
  const speedBonus = Math.round(MAX_SPEED_BONUS * left)
  return { basePoints: BASE_POINTS, speedBonus, points: BASE_POINTS + speedBonus }
}

export const pointsFor = (input: {
  readonly correct: boolean
  readonly elapsedMs: number
  readonly limitMs: number
}): number => pointsBreakdown(input).points

export interface Standing {
  readonly id: string
  readonly name: string
  readonly score: number
  /** The sum of answer times. A missing answer counts as the full time limit. */
  readonly answerTimeMs: number
}

/**
 * Sorts players by score, then by the earlier total answer time, then by name.
 * The order is total, so every player gets a distinct place.
 */
export const compareStandings = (a: Standing, b: Standing): number =>
  b.score - a.score ||
  a.answerTimeMs - b.answerTimeMs ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export const rankStandings = <A extends Standing>(
  players: ReadonlyArray<A>
): ReadonlyArray<A & { readonly place: number }> =>
  [...players].sort(compareStandings).map((player, index) => ({ ...player, place: index + 1 }))
