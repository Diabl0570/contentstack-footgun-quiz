# Contentstack Footgun Quiz

Eleven questions about the Contentstack behaviour that surprises engineers and editors. The quiz covers locale fallback, publishing references and scheduling publications through Releases. Each answer explains what happened and points to the documentation or the observations from our test stack.

Play it alone, or host a live game: the questions go on a big screen, and players answer on their phones against the clock.

![A solo question after a right answer, with the explanation and the Proof block](docs/screenshots/solo-answered.png)

## Share a quiz

Use `/solo?quiz=documented` for By the docs, `/solo?quiz=field-notes` for Field notes, `/solo?quiz=both` for the Full quiz or `/content-team` for Content team. Question and results links keep the selection. Answers and scores stay in each browser. The host can share the Solo link below the settings or invite players with the lobby code.

## Content team edition

Open `/content-team` on the quiz site or choose **Content team** when hosting a live game. It covers publishing a referenced banner, updating a nested offer and which banner appears on the Belgian webshop after a Release publishes to `nl`. Solo answers carry over between selections.

## The two categories

- **By the docs** includes seven questions backed by Contentstack documentation.
- **Field notes** includes four questions about behaviour we saw on our test stack that the docs omit or describe differently.

Each answer identifies its source as *Contentstack docs*, *Docs + our test stack* or *Our test stack*.

## Three modes

**Solo** (`/solo`, deep links like `/solo/5`; the old `#q5` links work too)

- Progress survives reloads and closed tabs (`localStorage`). When the browser blocks storage, the quiz keeps your answers in memory and tells you that a reload starts over.
- A numbered navigator, grouped by topic, opens any question directly. Previous, Next and Skip move through the chosen category.
- Keys: A–D or 1–4 answer, ← → move. In the answer list, the arrow keys browse without answering; Space or Enter answers.
- After an answer: the verdict (with its `publish_details.status` joke), the explanation, a note, and the Proof block with every source and its quote.
- Results: score, rank by percentage on the rank ladder, every question with a link back, the unanswered ones, "Copy my score", and "Start over" behind a confirmation.

**Host** (`/host/:code`): create a lobby, show the 5-character join code, pick the category and 45, 60 or 90 seconds per question, and start. The host screen shows the question, a countdown and how many players answered. A question reveals itself at the deadline, when every connected player answered, or when the host reveals it early. The reveal shows the spread of answers, the explanation and the proof. At the end: a podium and the full scoreboard.

**Play** (`/play/:code`): join with a name (1–24 characters, unique in the lobby), answer each question once, and see after the reveal whether you were right, your points and your place. A reload reconnects you.

Scoring: a right answer gets 500 points plus up to 500 for speed, linear over the time limit. A wrong or missing answer gets 0. Ties break by the earlier total answer time, then by name.

| Phone width | Dark mode | Live: player |
| --- | --- | --- |
| ![Solo at 390 px](docs/screenshots/solo-390.png) | ![Results in dark mode](docs/screenshots/results-dark.png) | ![A player's reveal at 390 px](docs/screenshots/play-reveal-390.png) |

| Host lobby | Host question | Podium |
| --- | --- | --- |
| ![Host lobby with the join code](docs/screenshots/host-lobby.png) | ![Host question with the countdown](docs/screenshots/host-question.png) | ![Final scores](docs/screenshots/host-podium.png) |

## Quick start

Requirements: Node 26 and pnpm 10.

```sh
pnpm install
pnpm check   # typecheck with the Effect language service, tests, forbidden-word check
pnpm dev     # alchemy dev: both Workers and the Durable Object run locally in workerd
```

`alchemy dev` prints two URLs. Open the website's URL (the second one, usually `http://localhost:1338`). Local development needs no Cloudflare account.

More checks:

```sh
pnpm test:stack                          # boots the stack in workerd and plays one question
pnpm test:e2e http://localhost:1338      # a scripted live game against a running `pnpm dev`
```

## Deploy to your own Cloudflare account

1. Connect Cloudflare once: `pnpm exec alchemy profile edit --add Cloudflare`. You sign in with OAuth in the browser, or paste an API token. The credentials go to your `default` profile in `~/.alchemy/profiles.json`, not into this repository.
2. Deploy: `pnpm run deploy`. Alchemy shows the plan, asks for confirmation, and prints the website URL. Type `run`: a bare `pnpm deploy` is pnpm's own workspace command, not this script.
3. Remove it again with `pnpm run destroy`.

The stack keeps its state in `.alchemy/` on your machine (`Alchemy.localState()`), which is ignored by git. There are no secrets in the repository: host and player tokens are made at runtime.

## Architecture

```
browser ──► Website Worker (Cloudflare.Website.EffectUI)
              │  static assets: the Effect UI app (Vite build)
              │  src/server/edge.ts runs first for /api/*
              ▼  service binding
            Api Worker (src/server/Api.ts, Effect)
              │  POST /api/lobbies, GET /api/lobbies/:code   ← Effect HttpApi (QuizApi)
              │  GET  /api/lobbies/:code/ws                  ← WebSocket upgrade
              ▼  getByName(code)
            Lobby Durable Object (src/server/LobbyObject.ts)
                 state in Durable Object storage · deadline and 2-hour idle cleanup on the alarm
                 hibernatable WebSockets, each tagged with its host or player identity
```

- **Domain** (`src/domain/`): pure and framework-free. Schemas for the content, the lobby state, commands and events, and `Schema.TaggedError` rejections (`NotHost`, `GameAlreadyStarted`, `NameTaken`, `LobbyFull`, `AlreadyAnswered`, `QuestionClosed`, …). `decide(state, command, now)` returns a `Result` of events or a rejection, and `evolve(state, event)` applies an event. The engine reads `now` from Effect's `Clock`, so tests drive deadlines with `TestClock`.
- **Views**: after every change, each socket gets its own snapshot. A player's view has no `answer` field until the reveal; the tests and the end-to-end script check the raw frames for it.
- **Protocol** (`src/protocol/`): `ClientMessage` and `ServerMessage` are Schema unions, sent as JSON text frames. The lobby decodes every frame and closes a socket that sends something else.
- **App** (`src/app/`): Effect UI with its router, Commands, Subscriptions and Layers. Services: `QuizStorage` (localStorage with an in-memory fallback), `LobbyApi` (the typed `HttpApiClient` of `QuizApi`) and `LobbyConnection` (a WebSocket that reconnects with exponential backoff). The answer list, the category and time pickers and the confirm dialog are [UI SDK](https://ui-sdk.dev) web components.
- **Infrastructure** (`alchemy.run.ts`): one Alchemy stack with the `Api` Worker, the `Lobby` Durable Object and `Cloudflare.Website.EffectUI`.

Decisions and their reasons are in [AGENTS.md](AGENTS.md#decisions).

## Why `repos/` exists

`repos/effect` and `repos/alchemy` are the upstream sources, added as squashed git subtrees at the versions this project uses (`effect@4.2.0` and `v2.0.0-beta.88`). The Effect team [recommends this](https://effect.website/blog/the-one-weird-git-trick-that-makes-coding-agents-more-effect-ive/): coding agents read the real source and its AI docs instead of guessing APIs. Nothing in `repos/` is built, tested or linted. To update one: `git subtree pull --prefix=repos/effect https://github.com/Effect-TS/effect.git <tag> --squash`.

## Credits and licences

This project is MIT licensed (see [LICENSE](LICENSE)). It is not made or endorsed by Contentstack. The quoted passages belong to their sources, which every answer links.

- [Effect](https://github.com/Effect-TS/effect), including Effect UI: MIT. Vendored in `repos/effect`.
- [Alchemy](https://github.com/alchemy-run/alchemy): Apache-2.0. Vendored in `repos/alchemy`, with its `LICENSE` and `NOTICE`.
- [UI SDK](https://github.com/vercel-labs/ui) (`@ui-sdk/core`, `@ui-sdk/web`, and the `ui-sdk` agent skill in `.agents/skills/ui-sdk`): Apache-2.0.
- Fonts: Bricolage Grotesque, Instrument Sans and JetBrains Mono, from Google Fonts (SIL Open Font License).
