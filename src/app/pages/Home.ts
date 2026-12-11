import { Effect, Layer, Schema } from "effect"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { LOBBY_CODE_ALPHABET, LOBBY_CODE_LENGTH, normalizeLobbyCode } from "../../domain/Lobby.ts"
import { quiz } from "../../domain/Quiz.ts"
import { LobbyStatus } from "../../protocol/Api.ts"
import { AppNavigation, AppRoute } from "../routes.ts"
import { LobbyApi } from "../services/LobbyApi.ts"
import { hostTokenKey, QuizStorage } from "../services/QuizStorage.ts"

export const HomeMessage = UiSchema.TaggedEnum({
  ClickedHost: {},
  CreatedLobby: { code: Schema.String },
  FailedCreateLobby: { reason: Schema.String },
  UpdatedCode: { code: Schema.String },
  SubmittedJoin: {},
  CheckedLobby: { status: LobbyStatus },
  FailedCheckLobby: { reason: Schema.String }
})
export type HomeMessage = typeof HomeMessage.Type

/** Creates a lobby and keeps its host token in this browser. */
export class CreateLobby extends Command.Service<CreateLobby>()("footgun-quiz/home/CreateLobby", {
  success: HomeMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* LobbyApi
    const storage = yield* QuizStorage
    return () =>
      api.create.pipe(
        Effect.tap(({ code, hostToken }) => storage.set(hostTokenKey(code), hostToken)),
        Effect.match({
          onSuccess: ({ code }) => HomeMessage.CreatedLobby({ code }),
          onFailure: (error) => HomeMessage.FailedCreateLobby({ reason: error.message })
        })
      )
  }))
}

export class CheckLobby extends Command.Service<CheckLobby>()("footgun-quiz/home/CheckLobby", {
  args: { code: Schema.String },
  success: HomeMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* LobbyApi
    return ({ code }) =>
      api.status(code).pipe(
        Effect.match({
          onSuccess: (status) => HomeMessage.CheckedLobby({ status }),
          onFailure: (error) => HomeMessage.FailedCheckLobby({ reason: error.message })
        })
      )
  }))
}

const codePattern = new RegExp(`^[${LOBBY_CODE_ALPHABET}]{${LOBBY_CODE_LENGTH}}$`)

export const HomeNoDeps = Html.component({
  name: "Home",
  model: Schema.Struct({
    code: Schema.String,
    joinError: Schema.NullOr(Schema.String),
    hostError: Schema.NullOr(Schema.String)
  }),
  message: HomeMessage
}).make({
  init: () => ({ code: "", joinError: null, hostError: null }),
  update: {
    ClickedHost: ($) => $.evolve({ hostError: null }).run(CreateLobby.make()),
    CreatedLobby: ($, { code }) => $.run(AppNavigation.Host.push({ params: { code } }).pipe(Command.asNoop)),
    FailedCreateLobby: ($, { reason }) => $.evolve({ hostError: reason }),
    UpdatedCode: ($, { code }) => $.evolve({ code: normalizeLobbyCode(code), joinError: null }),
    SubmittedJoin: ($) => {
      const code = normalizeLobbyCode($.model.code)
      if (!codePattern.test(code)) {
        return $.evolve({ joinError: `A join code has ${LOBBY_CODE_LENGTH} letters and digits, like K7QXM.` })
      }
      return $.evolve({ joinError: null }).run(CheckLobby.make({ code }))
    },
    CheckedLobby: ($, { status }) =>
      !status.exists
        ? $.evolve({ joinError: "No lobby has this code. Check it with your host." })
        : status.phase === "finished"
        ? $.evolve({ joinError: "This game is over." })
        : $.run(AppNavigation.Play.push({ params: { code: status.code } }).pipe(Command.asNoop)),
    FailedCheckLobby: ($, { reason }) => $.evolve({ joinError: reason })
  },
  head: () => [Head.title("Home")],
  view: (h, model) =>
    h.div.class("home").children(
      h.header.class("intro").children(
        h.p.class("eyebrow").children("A trivia quiz with proof"),
        h.h1.children("Contentstack ", h.span.class("mark").children("Footgun"), " Quiz"),
        h.p.class("lede").children(
          `${quiz.questions.length} questions about the Contentstack behaviour that surprises engineers and editors. `,
          "The jokes are in the wrong answers. The facts are real: every answer links to its proof."
        ),
        h.p.class("facts").children(
          quiz.categories.map((category) =>
            h.span.key(category.id).children(
              `${category.title}: ${quiz.questions.filter((q) => q.category === category.id).length} questions`
            )
          )
        )
      ),
      h.div.class("modes").children(
        h.section.class("card", "mode").attr("aria-labelledby", "mode-solo").children(
          h.h2.attr("id", "mode-solo").children("Play solo"),
          h.p.children("Take the quiz at your own pace. Jump to any question, and pick up where you left off."),
          h.a.attr("href", AppRoute.Solo.href()).class("btn").children("Start the quiz")
        ),
        h.section.class("card", "mode").attr("aria-labelledby", "mode-host").children(
          h.h2.attr("id", "mode-host").children("Host a live game"),
          h.p.children("Put the questions on a big screen. Players answer on their phones, against the clock."),
          h.button
            .attr("type", "button")
            .class("btn")
            .attr("aria-disabled", h.isRunning(CreateLobby) ? "true" : undefined)
            .on("click", HomeMessage.ClickedHost())
            .children(h.isRunning(CreateLobby) ? "Creating a lobby…" : "Create a lobby"),
          model.hostError === null ? null : h.p.class("error").attr("role", "alert").children(model.hostError)
        ),
        h.section.class("card", "mode").attr("aria-labelledby", "mode-join").children(
          h.h2.attr("id", "mode-join").children("Join with code"),
          h.form.class("join-form").on("submit", HomeMessage.SubmittedJoin()).children(
            h.label.attr("for", "join-code").children("Join code"),
            h.div.class("join-row").children(
              h.input
                .attr("id", "join-code")
                .class("code-input")
                .attr("autocomplete", "off")
                .attr("autocapitalize", "characters")
                .attr("spellcheck", "false")
                .attr("maxlength", String(LOBBY_CODE_LENGTH))
                .attr("aria-invalid", model.joinError === null ? undefined : "true")
                .attr("aria-describedby", "join-error")
                .value(model.code)
                .on("input", ({ value }) => HomeMessage.UpdatedCode({ code: value })),
              h.button.attr("type", "submit").class("btn").children("Join")
            ),
            h.p.attr("id", "join-error").class("error").attr("role", "alert").children(model.joinError ?? "")
          )
        )
      )
    )
})

export const Home = HomeNoDeps.pipe(Component.provide(Layer.mergeAll(CreateLobby.layer, CheckLobby.layer)))
