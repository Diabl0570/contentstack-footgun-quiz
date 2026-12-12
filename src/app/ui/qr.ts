/**
 * Minimal ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M,
 * Versions 1–10, up to 213 UTF-8 bytes). Zero runtime dependencies.
 */

interface VersionSpec {
  readonly version: number
  readonly totalCodewords: number
  readonly ecPerBlock: number
  readonly blocks: ReadonlyArray<readonly [count: number, dataCodewords: number]>
  readonly alignment: ReadonlyArray<number>
  readonly versionBits?: number
}

const VERSIONS: ReadonlyArray<VersionSpec> = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, blocks: [[1, 16]], alignment: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, blocks: [[1, 28]], alignment: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, blocks: [[1, 44]], alignment: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, blocks: [[2, 32]], alignment: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, blocks: [[2, 43]], alignment: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, blocks: [[4, 27]], alignment: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, blocks: [[4, 31]], alignment: [6, 22, 38], versionBits: 0x07c94 },
  {
    version: 8,
    totalCodewords: 242,
    ecPerBlock: 22,
    blocks: [[2, 38], [2, 39]],
    alignment: [6, 24, 42],
    versionBits: 0x085bc
  },
  {
    version: 9,
    totalCodewords: 292,
    ecPerBlock: 22,
    blocks: [[3, 36], [2, 37]],
    alignment: [6, 26, 46],
    versionBits: 0x09a99
  },
  {
    version: 10,
    totalCodewords: 346,
    ecPerBlock: 26,
    blocks: [[4, 43], [1, 44]],
    alignment: [6, 28, 50],
    versionBits: 0x0a4d3
  }
]

const gfMul = (a: number, b: number): number => {
  let result = 0
  let x = a
  let y = b
  while (y > 0) {
    if ((y & 1) !== 0) result ^= x
    const carry = x & 0x80
    x = (x << 1) & 0xff
    if (carry !== 0) x ^= 0x1d
    y >>>= 1
  }
  return result
}

const rsGenerator = (degree: number): Uint8Array => {
  let poly = new Uint8Array([1])
  let root = 1
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    for (let j = 0; j < poly.length; j++) {
      next[j] = next[j]! ^ poly[j]!
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, root)
    }
    poly = next
    root = gfMul(root, 2)
  }
  return poly
}

const rsRemainder = (data: Uint8Array, ecCount: number): Uint8Array => {
  const gen = rsGenerator(ecCount)
  const rem = new Uint8Array(ecCount)
  for (const byte of data) {
    const factor = byte ^ rem[0]!
    rem.copyWithin(0, 1)
    rem[ecCount - 1] = 0
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i++) {
        rem[i] = rem[i]! ^ gfMul(gen[i + 1]!, factor)
      }
    }
  }
  return rem
}

const formatBitsForMask = (mask: number): number => {
  // EC Level M = 0b00
  const data = mask & 0b111
  let rem = data << 10
  for (let i = 14; i >= 10; i--) {
    if (((rem >>> i) & 1) !== 0) rem ^= 0x537 << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

const maskBit = (mask: number, row: number, col: number): boolean => {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0
    case 1:
      return row % 2 === 0
    case 2:
      return col % 3 === 0
    case 3:
      return (row + col) % 3 === 0
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0
  }
}

const encodeCodewords = (bytes: Uint8Array, spec: VersionSpec): Uint8Array => {
  const dataCapacity = spec.blocks.reduce((sum, [count, size]) => sum + count * size, 0)
  const bits: Array<number> = []
  const pushBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }

  // Byte mode indicator (0100) + character count
  pushBits(0b0100, 4)
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8)
  for (const byte of bytes) pushBits(byte, 8)

  const totalDataBits = dataCapacity * 8
  pushBits(0, Math.min(4, totalDataBits - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)

  const dataBytes = new Uint8Array(dataCapacity)
  let out = 0
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b]!
    dataBytes[out++] = byte
  }
  const pad = [0xec, 0x11] as const
  for (let p = 0; out < dataCapacity; p++) dataBytes[out++] = pad[p % 2]!

  // Split into RS blocks and interleave
  const dataBlocks: Array<Uint8Array> = []
  const ecBlocks: Array<Uint8Array> = []
  let offset = 0
  for (const [count, size] of spec.blocks) {
    for (let i = 0; i < count; i++) {
      const slice = dataBytes.subarray(offset, offset + size)
      offset += size
      dataBlocks.push(slice)
      ecBlocks.push(rsRemainder(slice, spec.ecPerBlock))
    }
  }

  const maxDataLen = Math.max(...dataBlocks.map((block) => block.length))
  const interleaved = new Uint8Array(spec.totalCodewords)
  let idx = 0
  for (let col = 0; col < maxDataLen; col++) {
    for (const block of dataBlocks) {
      if (col < block.length) interleaved[idx++] = block[col]!
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const ec of ecBlocks) interleaved[idx++] = ec[col]!
  }
  return interleaved
}

const penaltyScore = (grid: Uint8Array, size: number): number => {
  let score = 0
  const at = (r: number, c: number) => grid[r * size + c]!

  // Rule 1: 5+ same-color modules in a row or column
  for (let r = 0; r < size; r++) {
    let runColor = at(r, 0)
    let runLen = 1
    for (let c = 1; c < size; c++) {
      const v = at(r, c)
      if (v === runColor) {
        runLen++
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5)
        runColor = v
        runLen = 1
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5)
  }
  for (let c = 0; c < size; c++) {
    let runColor = at(0, c)
    let runLen = 1
    for (let r = 1; r < size; r++) {
      const v = at(r, c)
      if (v === runColor) {
        runLen++
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5)
        runColor = v
        runLen = 1
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5)
  }

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = at(r, c)
      if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) score += 3
    }
  }

  // Rule 4: dark module balance
  let dark = 0
  for (let i = 0; i < grid.length; i++) if (grid[i] === 1) dark++
  const diff = Math.abs(dark * 20 - grid.length * 10)
  score += Math.floor(diff / grid.length) * 10
  return score
}

export interface QrMatrix {
  readonly size: number
  readonly modules: Uint8Array
}

/** Encodes a UTF-8 string into a QR Code module matrix (Error Correction Level M). */
export const encodeQr = (text: string): QrMatrix => {
  const bytes = new TextEncoder().encode(text)
  const spec = VERSIONS.find((candidate) => {
    const cap = candidate.blocks.reduce((sum, [count, size]) => sum + count * size, 0)
    const headerBits = 4 + (candidate.version >= 10 ? 16 : 8)
    return headerBits + bytes.length * 8 <= cap * 8
  }) ?? VERSIONS[VERSIONS.length - 1]!

  const size = 17 + spec.version * 4
  const modules = new Uint8Array(size * size)
  const reserved = new Uint8Array(size * size)

  const setFunction = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return
    const idx = r * size + c
    modules[idx] = dark ? 1 : 0
    reserved[idx] = 1
  }

  // Finder patterns + 1-module white separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const dark = inside &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4))
        setFunction(top + dr, left + dc, dark)
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunction(6, i, i % 2 === 0)
    setFunction(i, 6, i % 2 === 0)
  }

  // Alignment patterns
  for (const r of spec.alignment) {
    for (const c of spec.alignment) {
      if (reserved[r * size + c] === 1) continue
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1
          setFunction(r + dr, c + dc, dark)
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunction(8, i, false)
      setFunction(i, 8, false)
    }
  }
  for (let i = 0; i < 8; i++) setFunction(8, size - 1 - i, false)
  for (let i = 0; i < 7; i++) setFunction(size - 1 - i, 8, false)
  setFunction(4 * spec.version + 9, 8, true)

  // Version info (v7+)
  if (spec.versionBits !== undefined) {
    for (let i = 0; i < 18; i++) {
      const dark = ((spec.versionBits >>> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = size - 11 + (i % 3)
      setFunction(a, b, dark)
      setFunction(b, a, dark)
    }
  }

  // Place data codewords in 2-column upward/downward zigzag
  const codewords = encodeCodewords(bytes, spec)
  let bitIndex = 0
  const totalBits = codewords.length * 8
  let upward: boolean = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step++) {
      const row: number = upward ? size - 1 - step : step
      for (let dx = 0; dx < 2; dx++) {
        const col = right - dx
        const idx = row * size + col
        if (reserved[idx] === 1) continue
        const bit = bitIndex < totalBits
          ? (codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1
          : 0
        bitIndex++
        modules[idx] = bit
      }
    }
    upward = !upward
  }

  const writeFormat = (grid: Uint8Array, mask: number) => {
    const bits = formatBitsForMask(mask)
    const set = (r: number, c: number, bitPos: number) => {
      grid[r * size + c] = (bits >>> bitPos) & 1
    }
    for (let i = 0; i <= 5; i++) set(8, i, 14 - i)
    set(8, 7, 8)
    set(8, 8, 7)
    set(7, 8, 6)
    for (let i = 0; i <= 5; i++) set(5 - i, 8, 5 - i)
    for (let i = 0; i < 7; i++) set(size - 1 - i, 8, 14 - i)
    for (let i = 0; i < 8; i++) set(8, size - 8 + i, 7 - i)
  }

  // Evaluate all 8 masks and pick the lowest penalty
  let bestMask = 0
  let bestScore = Infinity
  let bestGrid = modules
  for (let mask = 0; mask < 8; mask++) {
    const candidate = modules.slice()
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const idx = r * size + c
        if (reserved[idx] === 0 && maskBit(mask, r, c)) candidate[idx] = candidate[idx]! ^ 1
      }
    }
    writeFormat(candidate, mask)
    const score = penaltyScore(candidate, size)
    if (score < bestScore) {
      bestScore = score
      bestMask = mask
      bestGrid = candidate
    }
  }
  void bestMask
  return { size, modules: bestGrid }
}

/** Builds a compact SVG path for all dark modules, with a 4-module quiet zone. */
export const qrSvgPath = (matrix: QrMatrix, margin = 4): { readonly viewBox: string; readonly path: string } => {
  const { size, modules } = matrix
  const total = size + margin * 2
  const parts: Array<string> = []
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r * size + c] === 1) {
        parts.push(`M${c + margin},${r + margin}h1v1h-1z`)
      }
    }
  }
  return { viewBox: `0 0 ${total} ${total}`, path: parts.join("") }
}
