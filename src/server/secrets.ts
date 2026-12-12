import { Effect } from "effect"
import { LOBBY_CODE_ALPHABET, LOBBY_CODE_LENGTH, LobbyCode } from "../domain/Lobby.ts"

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")

/** A random, URL-safe secret of `bytes` random bytes, from the platform's crypto. */
export const randomToken = (bytes: number): Effect.Effect<string> =>
  Effect.sync(() => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes))))

/** A random join code. Rejection sampling keeps every letter equally likely. */
export const randomLobbyCode: Effect.Effect<LobbyCode> = Effect.sync(() => {
  const limit = 256 - (256 % LOBBY_CODE_ALPHABET.length)
  let code = ""
  while (code.length < LOBBY_CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(LOBBY_CODE_LENGTH * 2))) {
      if (byte < limit && code.length < LOBBY_CODE_LENGTH) code += LOBBY_CODE_ALPHABET[byte % LOBBY_CODE_ALPHABET.length]
    }
  }
  return LobbyCode.make(code)
})

/** Compares two secrets in time that does not depend on where they differ. */
export const sameSecret = (given: string, expected: string): boolean => {
  const a = new TextEncoder().encode(given)
  const b = new TextEncoder().encode(expected)
  let difference = a.length ^ b.length
  for (let i = 0; i < b.length; i++) difference |= (a[i] ?? 0) ^ b[i]!
  return difference === 0
}

/** Opaque per-lobby hash of a client's public IP, so raw IPs are never stored or broadcast. */
export const hashNetwork = (salt: string, ip: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const data = new TextEncoder().encode(`${salt}:${ip}`)
    const digest = await crypto.subtle.digest("SHA-256", data)
    return toBase64Url(new Uint8Array(digest).subarray(0, 12))
  })
