// Run in the browser console on the home page served by pnpm dev with
// await import("/scripts/check-ui.ts").then(module => module.checkHome())
import { createAgent } from "@ui-sdk/web/agent"

export const checkHome = async () => {
  const agent = createAgent()
  const labels = agent.snapshot().map((entry) => entry.label)
  for (const label of ["Join code", "Join", "Create a lobby →"]) {
    if (!labels.includes(label)) throw new Error(`Missing ${label} in ${JSON.stringify(labels)}`)
  }
  const input = document.querySelector<HTMLInputElement>(".code-input")!
  const original = input.value
  const setCode = async (value: string) => {
    const result = await agent.act({ steps: [{ ref: "Join code", action: "setValue", args: [value] }] })
    if (!result.ok) throw new Error(result.error?.message)
  }
  try {
    await setCode("K7QXM")
    if (input.value !== "K7QXM") throw new Error("Join code did not update")
  } finally {
    await setCode(original)
  }
}

export const checkLocaleSetup = async () => {
  const agent = createAgent()
  const setup = agent.snapshot().find((entry) => entry.label === "Locale setup")
  if (!setup) throw new Error("Missing locale setup")
  const trigger = document.querySelector(".locale-setup button")!
  const open = trigger.getAttribute("aria-expanded") === "true"
  for (const value of [!open, open]) {
    const result = await agent.act({ steps: [{ ref: setup.ref, action: "setOpen", args: [value] }] })
    if (!result.ok) throw new Error(result.error?.message)
    if (trigger.getAttribute("aria-expanded") !== String(value)) throw new Error("Locale setup did not toggle")
  }
}
