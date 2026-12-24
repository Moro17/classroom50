// Stateless GitHub proxy for a self-hosted Classroom 50 web app.
//
// It does two things only:
//   POST /web/token                            OAuth code -> access token
//   GET  /repos/{owner}/{repo}/zipball[/{ref}] repository zip download
//
// Nothing is stored, cached or logged. Paths match PROXY_ROUTES and archivePath
// in web/src/github-core/workerProxy.ts. The device-code routes are left out on
// purpose, so the app's "Use a device code instead" option gets a 404.
//
// Bindings: ALLOWED_ORIGINS (comma-separated exact origins), GITHUB_CLIENT_ID,
// and the secret GITHUB_CLIENT_SECRET.

const TOKEN_URL = "https://github.com/login/oauth/access_token"
const API = "https://api.github.com"
const CODELOAD = "https://codeload.github.com"
const USER_AGENT = "classroom50-self-hosted-proxy"
const MAX_BODY_BYTES = 8192

const RELAYED_HEADERS = [
  "content-type",
  "content-disposition",
  "content-length",
  "retry-after",
  "x-github-request-id",
  "x-oauth-scopes",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-ratelimit-resource",
  "x-ratelimit-used",
]

function allowedOrigins(env) {
  return (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean)
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Expose-Headers": RELAYED_HEADERS.join(", "),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    Vary: "Origin",
  }
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store",
      Vary: "Origin",
      ...headers,
      "Content-Type": "application/json",
    },
  })
}

async function exchangeCode(request, env, origin, cors) {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return json(
      500,
      {
        error: "proxy_not_configured",
        error_description: "The proxy is missing its GitHub OAuth settings.",
      },
      cors,
    )
  }

  const invalid = (description) =>
    json(
      400,
      { error: "invalid_request", error_description: description },
      cors,
    )

  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) return invalid("Request body too large.")

  let input
  try {
    input = JSON.parse(text)
  } catch {
    return invalid("Expected a JSON body.")
  }

  const { client_id, code, redirect_uri, code_verifier } = input ?? {}
  if (client_id !== env.GITHUB_CLIENT_ID) return invalid("Unknown client_id.")
  if (typeof code !== "string" || !code) return invalid("Missing code.")
  if (typeof code_verifier !== "string" || !code_verifier) {
    return invalid("Missing code_verifier.")
  }
  if (redirect_uri !== `${origin}/login`) return invalid("Bad redirect_uri.")

  const upstream = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify({
      client_id,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri,
      code_verifier,
    }),
  })

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      ...cors,
      "Content-Type":
        upstream.headers.get("content-type") ?? "application/json",
    },
  })
}

function relay(upstream, cors) {
  const headers = new Headers(cors)
  for (const name of RELAYED_HEADERS) {
    // The runtime decodes compressed bodies, which makes the length wrong.
    if (name === "content-length" && upstream.headers.has("content-encoding")) {
      continue
    }
    const value = upstream.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, headers })
}

async function downloadArchive(request, path, cors) {
  const authorization = request.headers.get("Authorization")
  if (!authorization?.startsWith("Bearer ")) {
    return json(401, { message: "Missing bearer token." }, cors)
  }

  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: authorization,
    "User-Agent": USER_AGENT,
    "X-GitHub-Api-Version": "2022-11-28",
  }

  // A renamed repository redirects once inside api.github.com before the
  // archive redirect, so allow two API requests.
  let url = new URL(API + path)
  for (let hop = 0; hop < 2; hop++) {
    const res = await fetch(url, { redirect: "manual", headers })
    const location = res.headers.get("location")
    if (res.status < 300 || res.status >= 400 || !location) {
      return relay(res, cors)
    }
    url = new URL(location, url)
    if (url.origin !== API) break
  }

  // codeload links carry their own short-lived token, so the user's token is
  // never forwarded there.
  if (url.origin !== CODELOAD) {
    return json(502, { message: "Unexpected archive redirect." }, cors)
  }
  return relay(
    await fetch(url, {
      redirect: "error",
      headers: { "User-Agent": USER_AGENT },
    }),
    cors,
  )
}

// Exactly /repos/{owner}/{repo}/zipball[/{ref}]. URL parsing has already
// resolved any "..", so a match can only reach the archive endpoint.
const ARCHIVE_PATH = /^\/repos\/[^/]+\/[^/]+\/zipball(\/.+)?$/

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin")
    if (!origin || !allowedOrigins(env).includes(origin)) {
      return json(403, { error: "origin_not_allowed" })
    }

    const cors = corsHeaders(origin)
    const { pathname } = new URL(request.url)
    const method =
      pathname === "/web/token"
        ? "POST"
        : ARCHIVE_PATH.test(pathname)
          ? "GET"
          : null

    if (!method) return json(404, { error: "not_found" }, cors)

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": method,
          "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
          "Access-Control-Max-Age": "86400",
        },
      })
    }

    if (request.method !== method) {
      return json(
        405,
        { error: "method_not_allowed" },
        { ...cors, Allow: method },
      )
    }

    try {
      return method === "POST"
        ? await exchangeCode(request, env, origin, cors)
        : await downloadArchive(request, pathname, cors)
    } catch {
      return json(
        502,
        { error: "upstream_error", message: "GitHub could not be reached." },
        cors,
      )
    }
  },
}
