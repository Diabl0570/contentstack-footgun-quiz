import { assert, describe, it } from "@effect/vitest"
import { encodeQr, qrSvgPath } from "../../src/app/ui/qr.ts"

describe("QR code encoder", () => {
  it("encodes a join URL with valid finder patterns, dark module, and SVG path", () => {
    const url = "https://quiz.example.com/play/K7QXM"
    const matrix = encodeQr(url)
    // 35 bytes -> Version 3 (29x29) at EC Level M
    assert.strictEqual(matrix.size, 29)
    assert.strictEqual(matrix.modules.length, 29 * 29)
    const at = (r: number, c: number) => matrix.modules[r * matrix.size + c]

    // Top-left, top-right, bottom-left 7x7 finder pattern centers are dark surrounded by light ring
    for (const [r, c] of [[3, 3], [3, matrix.size - 4], [matrix.size - 4, 3]] as const) {
      assert.strictEqual(at(r, c), 1)
      assert.strictEqual(at(r - 2, c), 0)
      assert.strictEqual(at(r - 3, c), 1)
    }

    // Dark module at (4*version + 9, 8)
    const version = (matrix.size - 17) / 4
    assert.strictEqual(at(4 * version + 9, 8), 1)

    const svg = qrSvgPath(matrix, 4)
    assert.strictEqual(svg.viewBox, "0 0 37 37")
    assert.isAbove(svg.path.length, 100)
  })

  it("scales version cleanly for longer URLs", () => {
    const longUrl = "https://contentstack-footgun-quiz.workers.dev/play/K7QXM?utm_source=projector-screen"
    const matrix = encodeQr(longUrl)
    assert.isAtLeast(matrix.size, 37)
  })
})
