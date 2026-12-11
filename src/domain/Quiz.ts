import { Schema } from "effect"
import raw from "../../content/quiz-content.json" with { type: "json" }
import { QuizContent } from "./Content.ts"

/**
 * The quiz content, decoded when the module loads. A content file that does
 * not match the Schema stops the app, the Worker and the build at startup.
 */
export const quiz: QuizContent = Schema.decodeUnknownSync(QuizContent)(raw)
