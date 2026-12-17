# Contentstack Footgun Quiz

A trivia quiz about Contentstack behaviour that surprises engineers and editors. Every answer shows its proof. There are three modes in one Effect UI app: Solo (self-paced), Host (a live game on a big screen) and Play (players join on their phones). Live games run in a Cloudflare Durable Object per lobby, deployed with Alchemy.

## Layout

| Path | What it holds |
| --- | --- |
| `content/quiz-content.json` | The questions, categories, topics and sources. Text between backticks renders as inline code. The quotes are verbatim: do not edit them. |
| `src/domain/` | Pure, framework-free model. `Content.ts` (Schemas), `Quiz.ts` (decodes the content at startup), `Lobby.ts` (`decide`, `evolve`, rejections), `LobbyView.ts` (per-viewer projections), `Scoring.ts`, `Rank.ts`. |
| `src/lobby/LobbyEngine.ts` | Runs one command: reads the time from `Clock`, persists the state, moves the alarm. Storage and alarm are services. |
| `src/protocol/` | The WebSocket protocol (`ClientMessage`, `ServerMessage`), the `QuizApi` HttpApi definition, and a small socket client. |
| `src/server/` | `Api.ts` (the Effect Worker: HttpApi + WebSocket route), `LobbyObject.ts` (the Durable Object), `edge.ts` (the website's Worker that forwards `/api/*`). |
| `src/solo/SoloProgress.ts` | Pure solo state: persistence, jump, skip, categories, results. |
| `src/app/` | The Effect UI app: `App.ts`, `routes.ts`, `pages/`, `services/` (storage, API client, lobby connection), `live/`, `ui/` (UI SDK bindings and view functions), `styles.css`. |
| `alchemy.run.ts` | The stack: the `Api` Worker with the `Lobby` Durable Object, and `Cloudflare.Website.EffectUI`. |
| `test/` | `@effect/vitest` tests. `test/stack/` boots the whole stack in workerd. |
| `scripts/` | `check-forbidden.ts` and `e2e-live-game.ts`. |
| `repos/` | Vendored upstream sources (git subtrees) for reading only. Not built, tested, linted or formatted. |

## Commands

- `pnpm install`
- `pnpm check`: typecheck with the Effect language service (`effect-tsgo`), unit tests, and the forbidden-word check. Run it before every commit.
- `pnpm dev`: `alchemy dev`. The website is on the URL it prints (port 1338 when 1337 is taken by the Api Worker). No Cloudflare account is needed.
- `pnpm test:stack`: boots the stack in workerd with Alchemy's test harness and plays one question.
- `pnpm test:e2e <website url>`: a scripted live game against a running `pnpm dev`. It waits for one 45 s deadline.
- `pnpm run deploy`: `alchemy deploy`, with your own Cloudflare login. Never run it from an agent session. A bare `pnpm deploy` is pnpm's built-in workspace command, not this script.

## Content rules (public repository)

- Never name the author's employer, in code, docs, commits, test data or screenshots. `scripts/check-forbidden.ts` holds the list (base64) and fails `pnpm check` when a file outside `repos/` contains one of the words.
- No internal repository paths, branch names, stack API keys, entry UIDs or tokens. "Our test stack" and "our preview" are fine.
- Keep the quiz text exactly as written. The source quotes are verbatim from the Contentstack docs.

## Conventions

- Effect 4 everywhere. Domain logic is pure and takes the time as a parameter; the engine reads it from `Clock`. Use `Schema` for every boundary (content, storage, WebSocket frames, HTTP).
- `decide(state, command, now)` returns a `Result` of events or a `Schema.TaggedError` rejection. `evolve` applies events. Views never carry the right answer before the reveal (`test/domain/lobby.test.ts` checks it).
- Effect UI components: messages are past-tense facts, I/O goes in `Command.Service`s that each page provides with `Component.provide`. Stateful services (`QuizStorage`, `LobbyApi`, `LobbyConnection`) are provided once by `App`. The entry (`src/app/main.ts`) provides only platform Layers.
- UI SDK components are rendered as web components inside Effect UI views, through the typed bindings in `src/app/ui/sdk.ts`. Do not hand-roll a `role="listbox"`, `"radiogroup"` or `"dialog"`: use the UI SDK component.

## Where to read the docs

- Effect: `repos/effect/LLMS.md`, then `repos/effect/ai-docs/src` (Effect UI: `ai-docs/src/90_ui/*/LLMS.md`). Follow the `effect-development` skill in `.agents/skills/` (also in `.claude/skills/`).
- Alchemy: `repos/alchemy/AGENTS.md`, `repos/alchemy/examples/`, and the docs under `repos/alchemy/website/src/content/docs/` (Cloudflare: `cloudflare/compute/durable-objects.mdx`, `cloudflare/compute/hibernatable-websockets.mdx`, `cloudflare/frontend/effect-ui.mdx`, `cloudflare/local-development.mdx`; testing: `testing/`). The online index is https://alchemy.run/llms.txt.
- UI SDK: before using ui-sdk, follow the ui-sdk skill (`.agents/skills/ui-sdk/`), and read `node_modules/@ui-sdk/web/docs/llms.txt`. To build a new component, also search `node_modules/@ui-sdk/web/docs/core.md` by heading, and read `rendering.md` next to it.

## Decisions

- **Two Workers.** `Cloudflare.Website.EffectUI` with a custom `main` takes a plain fetch module, and a Durable Object declared with Alchemy's Effect API lives in an Effect Worker. So the website's `edge.ts` forwards `/api/*` (WebSocket upgrades included) over a service binding to the `Api` Worker, which hosts the `Lobby` Durable Object.
- **No Alchemy Domain.** Its WebSocket reads (`watch` over `protocolWebSocket`) push one shared view per key over Domain's own protocol. A lobby needs a different snapshot per socket (the host, and each player without the right answer) and its own message union, so the lobby keeps its own `decide`/`evolve` model with given/when/then story tests.
- **UI SDK as web components.** UI SDK has no Effect UI adapter, and the only framework-neutral renderer (`@ui-sdk/core/renderer`) is marked as not public API. Effect UI renders custom elements natively (`Html.customElement`), so the app uses `@ui-sdk/web`: a listbox with manual activation for answers (arrows browse, Space/Enter/press answers), segmented controls for the category and the time, and an alert dialog for "Start over".
- **Question navigator as links.** Questions are pages with their own URL, so the navigator is a list of links grouped by topic, not a composite widget.
