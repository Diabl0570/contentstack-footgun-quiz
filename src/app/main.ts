import "@ui-sdk/web/button"
import "@ui-sdk/web/collapsible"
import "@ui-sdk/web/field"
import "@ui-sdk/web/input"
import "@ui-sdk/web/toggle"
import "@ui-sdk/web/alert-dialog"
import "@ui-sdk/web/listbox"
import "@ui-sdk/web/segmented-control"
import "./styles.css"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Socket } from "effect/socket"
import { Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"
import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"

// The old single-file quiz linked questions as `#q5`. Such a link opens
// question 5 of the solo quiz.
const legacy = /^#q(\d+)$/.exec(location.hash)
if (legacy !== null && (location.pathname === "/" || location.pathname === "/solo")) {
  history.replaceState(history.state, "", AppRoute.SoloQuestion.href({ params: { number: Number(legacy[1]) } }))
}

const Main = Layer.suspend(() =>
  BrowserHost.mount(App, Router.props(AppRoute), document.getElementById("app")!)
).pipe(
  Layer.provide([
    BrowserRouter.layer({ routes: AppRoute }),
    FetchHttpClient.layer,
    Socket.layerWebSocketConstructorGlobal
  ])
)

Layer.launch(Main).pipe(Effect.runFork)
