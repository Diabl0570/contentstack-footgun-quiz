export interface Rank {
  /** The lowest percentage of right answers that earns this rank. */
  readonly min: number
  readonly title: string
  /** Text between backticks renders as inline code. */
  readonly line: string
}

export const RANKS: ReadonlyArray<Rank> = [
  {
    min: 0,
    title: "Fallback Fledgling",
    line: "You still expect a publish to `nl` to reach every Dutch page. Read the proof links and try again."
  },
  {
    min: 25,
    title: "Accidental Publisher",
    line: "Your publishes go live. Which version goes live is a surprise for everyone."
  },
  {
    min: 45,
    title: "Release Wrangler",
    line: "You keep Releases in line. A schedule that runs after yours can still undo your work."
  },
  {
    min: 65,
    title: "Queue Archaeologist",
    line: "You dig through publish-queue rows for fun, and you filter on the right field."
  },
  {
    min: 85,
    title: "Locale Cartographer",
    line: "You know where almost every published copy lives. One or two still hide from you."
  },
  {
    min: 100,
    title: "Snapshot Whisperer",
    line: "You hear what `publish_details.locale` is thinking. Please teach the rest of the team."
  }
]

export const percentage = (right: number, total: number): number =>
  total <= 0 ? 0 : Math.round((right / total) * 100)

export const rankFor = (percent: number): Rank => {
  let found = RANKS[0]!
  for (const rank of RANKS) if (percent >= rank.min) found = rank
  return found
}

/** The range label of a rank on the ladder, like "25–44%". */
export const rankRange = (rank: Rank): string => {
  const next = RANKS[RANKS.indexOf(rank) + 1]
  return next === undefined ? `${rank.min}%` : `${rank.min}–${next.min - 1}%`
}
