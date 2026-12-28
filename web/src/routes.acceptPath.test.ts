// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"
import { createMemoryHistory, createRouter } from "@tanstack/react-router"

import { router as appRouter } from "@/router"
import { routeTree } from "@/routeTree.gen"
import { acceptLinkUrl } from "@/util/acceptLink"
import type { RouterContext } from "@/types/router"

// The accept route's last segment contains spaces, so it has to survive
// decoding on match, encoding on navigation, and the login round-trip.
const BASE = "/acme/cs101/assignments/hw1"
const ENCODED = `${BASE}/Morosanu%20Project%20ICS`
const ROUTE_ID =
  "/_authed/$org/$classroom/assignments/$assignment/Morosanu Project ICS/"

async function open(
  path: string,
  status: "authenticated" | "unauthenticated" = "authenticated",
) {
  const router = createRouter({
    routeTree,
    stringifySearch: appRouter.options.stringifySearch,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { auth: { user: null, status } } as RouterContext,
  })
  await router.load()
  return router
}

const matchedId = (router: Awaited<ReturnType<typeof open>>) =>
  router.state.matches.at(-1)?.routeId

describe("accept route path", () => {
  it.each([ENCODED, `${BASE}/Morosanu Project ICS`])(
    "matches %s",
    async (path) => {
      expect(matchedId(await open(path))).toBe(ROUTE_ID)
    },
  )

  it("matches the shared accept link", async () => {
    const url = new URL(acceptLinkUrl("acme", "cs101", "hw1", "ab12cd34"))
    const router = await open(url.pathname + url.search)
    expect(matchedId(router)).toBe(ROUTE_ID)
    expect(router.state.location.search).toEqual({ k: "ab12cd34" })
  })

  it("encodes the spaces when navigating", async () => {
    const router = await open("/")
    const { href } = router.buildLocation({
      to: "/$org/$classroom/assignments/$assignment/Morosanu Project ICS",
      params: { org: "acme", classroom: "cs101", assignment: "hw1" },
    })
    expect(href).toBe(ENCODED)
  })

  it("redirects the old /accept path and keeps the key", async () => {
    const router = await open(`${BASE}/accept?k=ab12cd34`)
    expect(matchedId(router)).toBe(ROUTE_ID)
    expect(router.state.location.href).toBe(`${ENCODED}?k=ab12cd34`)
  })

  it("returns to the accept page after login", async () => {
    const atLogin = await open(ENCODED, "unauthenticated")
    expect(atLogin.state.location.href).toBe(
      `/login?redirect=${encodeURIComponent(`${BASE}/Morosanu Project ICS`)}`,
    )

    const back = await open(atLogin.state.location.href)
    expect(matchedId(back)).toBe(ROUTE_ID)
    expect(back.state.location.href).toBe(ENCODED)

    // The sign-in round-trip pushes the stored path instead.
    const { redirect } = atLogin.state.location.search as { redirect: string }
    const signedIn = await open("/")
    signedIn.history.push(redirect)
    await signedIn.load()
    expect(matchedId(signedIn)).toBe(ROUTE_ID)
  })
})
