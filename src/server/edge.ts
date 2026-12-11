import type { WebsiteEnv } from "../../alchemy.run.ts"

/**
 * The Website's Worker. Assets run first except for `/api/*`, so this only
 * sees API calls and hands them to the `Api` Worker over its service binding.
 */
export default {
  fetch(request: Request, env: WebsiteEnv): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith("/api/")) return env.API.fetch(request)
    return env.ASSETS.fetch(request)
  }
}
