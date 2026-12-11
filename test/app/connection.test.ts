import { assert, describe, it } from "@effect/vitest"
import { backoffMs } from "../../src/app/services/LobbyConnection.ts"

describe("lobby connection", () => {
  it("backs off exponentially from 0.5 s and caps at 8 s", () => {
    assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 20].map(backoffMs), [500, 1000, 2000, 4000, 8000, 8000, 8000])
  })
})
