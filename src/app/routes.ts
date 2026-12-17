import { Schema } from "effect"
import { Route, Router } from "effect/ui"

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Solo: Route.make("/solo"),
  SoloContentTeam: Route.make("/content-team"),
  SoloResults: Route.make("/solo/results"),
  SoloQuestion: Route.make("/solo/:number", { params: { number: Schema.Int } }),
  Host: Route.make("/host/:code", { params: { code: Schema.String } }),
  Play: Route.make("/play/:code", { params: { code: Schema.String } }),
  NotFound: Route.make("/*")
})
export type AppRoute = typeof AppRoute.Type

export const AppNavigation = Router.navigable(AppRoute)

export const SoloRoute = Schema.Union([AppRoute.cases.Solo, AppRoute.cases.SoloContentTeam, AppRoute.cases.SoloResults, AppRoute.cases.SoloQuestion])
export type SoloRoute = typeof SoloRoute.Type
