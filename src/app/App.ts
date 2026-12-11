import { Layer, Schema } from "effect"
import { Component, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { normalizeLobbyCode } from "../domain/Lobby.ts"
import { Home } from "./pages/Home.ts"
import { Host } from "./pages/Host.ts"
import { Play } from "./pages/Play.ts"
import { Solo } from "./pages/Solo.ts"
import { AppRoute } from "./routes.ts"
import { LobbyApi } from "./services/LobbyApi.ts"
import { LobbyConnection } from "./services/LobbyConnection.ts"
import { QuizStorage } from "./services/QuizStorage.ts"
import { Tape } from "./ui/views.ts"

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute }
})

export const AppNoDeps = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage
}).make({
  init: ($) => ({ route: $.props.route }),
  update: {
    ChangedRoute: (_, { route }) => ({ route })
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))
  ],
  head: () => [
    Head.titleTemplate((title) => `${title} · Contentstack Footgun Quiz`),
    HtmlHead.lang("en")
  ],
  view: (h, { route }) =>
    h.div.class("shell").children(
      h.a.attr("href", "#content").class("skip-link").children("Skip to the content"),
      Tape(h),
      h.div.class("page").children(
        h.nav.class("topbar").attr("aria-label", "Main").children(
          h.a.attr("href", AppRoute.Home.href()).class("brand").children("Footgun Quiz"),
          h.ul.children(
            h.li(
              h.a
                .attr("href", AppRoute.Solo.href())
                .attr("aria-current", route._tag.startsWith("Solo") ? "page" : undefined)
                .children("Solo")
            ),
            h.li(
              h.a
                .attr("href", AppRoute.Home.href())
                .attr("aria-current", route._tag === "Home" ? "page" : undefined)
                .children("Live game")
            )
          )
        ),
        h.div.attr("id", "content").attr("tabindex", "-1").class("content").children(
          AppRoute.match(route, {
            Home: () => Home(h, { key: "home" }),
            Solo: (route) => Solo(h, { key: "solo", props: { route } }),
            SoloResults: (route) => Solo(h, { key: "solo", props: { route } }),
            SoloQuestion: (route) => Solo(h, { key: "solo", props: { route } }),
            Host: (route) => {
              const code = normalizeLobbyCode(route.params.code)
              return Host(h, { key: `host:${code}`, props: { code } })
            },
            Play: (route) => {
              const code = normalizeLobbyCode(route.params.code)
              return Play(h, { key: `play:${code}`, props: { code } })
            },
            NotFound: () =>
              h.section.class("card").children(
                h.h1.class("page-title").children("This page does not exist."),
                h.p.children(h.a.attr("href", AppRoute.Home.href()).children("Go to the start"))
              )
          })
        ),
        h.footer.children(
          h.p.children(
            "The facts come from the Contentstack documentation and from checks on our own test stack. ",
            "Every answer shows which. The wrong answers are jokes: please do not cite them in a pull request."
          ),
          h.p.children(
            "An open-source project built with Effect, Effect UI, Alchemy, Cloudflare Durable Objects and UI SDK. ",
            "It is not made or endorsed by Contentstack."
          )
        )
      )
    )
})

/**
 * The app with its stateful services: one storage, one API client and one
 * lobby connection for the whole tree. The entry provides the platform.
 */
export const App = AppNoDeps.pipe(
  Component.provide(Layer.mergeAll(QuizStorage.layer, LobbyApi.layer, LobbyConnection.layer))
)
