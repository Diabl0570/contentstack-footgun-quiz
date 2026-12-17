import { Schema } from "effect"
import { Route, Router } from "effect/ui"
import { CategoryChoice } from "../domain/Content.ts"

const search = { quiz: Schema.optionalKey(CategoryChoice) }

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Solo: Route.make("/solo", { search }),
  SoloContentTeam: Route.make("/content-team"),
  SoloResults: Route.make("/solo/results", { search }),
  SoloQuestion: Route.make("/solo/:number", { params: { number: Schema.Int }, search }),
  Host: Route.make("/host/:code", { params: { code: Schema.String }, search }),
  Play: Route.make("/play/:code", { params: { code: Schema.String } }),
  NotFound: Route.make("/*")
})
export type AppRoute = typeof AppRoute.Type

export const AppNavigation = Router.navigable(AppRoute)

export const SoloRoute = Schema.Union([AppRoute.cases.Solo, AppRoute.cases.SoloContentTeam, AppRoute.cases.SoloResults, AppRoute.cases.SoloQuestion])
export type SoloRoute = typeof SoloRoute.Type

export const quizHref = (category: CategoryChoice) =>
  category === "content-team" ? AppRoute.SoloContentTeam.href() : AppRoute.Solo.href({ search: { quiz: category } })

export const questionLink = (number: number, category: CategoryChoice) => ({
  params: { number },
  search: { quiz: category }
})
