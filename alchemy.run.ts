import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"
import Api from "./src/server/Api.ts"

/**
 * The Effect UI app. Its own Worker (`src/server/edge.ts`) runs first for
 * `/api/*` and forwards those requests, WebSocket upgrades included, to the
 * `Api` Worker, which hosts the `Lobby` Durable Object. Every other path is a
 * static asset, with the app shell for deep links.
 */
export const Website = Cloudflare.Website.EffectUI(
  "Website",
  Effect.gen(function*() {
    const api = yield* Api
    return {
      main: "src/server/edge.ts",
      env: { API: api },
      assets: { runWorkerFirst: ["/api/*"] }
    }
  })
)

export type WebsiteEnv = Cloudflare.InferEnv<typeof Website>

export default Alchemy.Stack(
  "ContentstackFootgunQuiz",
  {
    providers: Cloudflare.providers(),
    state: Alchemy.localState()
  },
  Effect.gen(function*() {
    const api = yield* Api
    const website = yield* Website
    return {
      url: website.url.as<string>(),
      apiUrl: api.url.as<string>()
    }
  })
)
