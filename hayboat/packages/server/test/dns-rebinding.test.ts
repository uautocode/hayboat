// hayboat: DNS rebinding. A web page can point its own host name at 127.0.0.1 and call the local server. The
// browser then sees one origin throughout, so neither CORS nor Sec-Fetch-Site gives the page away: the password is
// what stops it.
import { request } from "node:http"
import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

const paths = ["/api/info", "/api/path", "/api/fs/read/etc/hosts", "/openapi.json", "/", "/api/unknown"]

it.live("a page that rebinds its host name to this machine gets nothing without the password", () =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    const server = yield* startServer(tmp.path)
    const base = new URL(server.base)
    const send = (method: string, path: string, headers: Record<string, string>) =>
      Effect.promise(
        () =>
          new Promise<{ status?: number; body: string; allowed?: string }>((resolve, reject) => {
            const call = request({ host: base.hostname, port: base.port, method, path, headers }, (response) => {
              let body = ""
              response.on("data", (chunk) => (body += chunk))
              response.on("end", () =>
                resolve({
                  status: response.statusCode,
                  body,
                  allowed: response.headers["access-control-allow-origin"] as string | undefined,
                }),
              )
            })
            call.on("error", reject)
            call.end()
          }),
      )
    const host = `rebound.example:${base.port}`
    const page = {
      host,
      origin: `http://${host}`,
      "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "cors",
      "sec-fetch-dest": "empty",
    }

    for (const path of paths)
      for (const method of ["GET", "POST"]) {
        const none = yield* send(method, path, page)
        expect({ method, path, status: none.status }).toEqual({ method, path, status: 401 })
        expect(none.body).not.toContain("test-version")
        const wrong = yield* send(method, path, { ...page, authorization: `Basic ${btoa("opencode:wrong")}` })
        expect(wrong.status).toBe(401)
      }

    // Opened as a page, and with no Origin at all.
    expect((yield* send("GET", "/api/info", { host, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" })).status).toBe(401)
    expect((yield* send("GET", "/api/info", { host })).status).toBe(401)

    // Another site is not told it may read the answer, even with the password.
    const cross = yield* send("GET", "/api/info", { ...server.headers, origin: "http://rebound.example" })
    expect(cross.allowed).toBeUndefined()

    // The same request with the password passes, so the refusals above come from the missing password.
    expect((yield* send("GET", "/api/info", { ...page, ...server.headers })).status).toBe(200)
  }),
)
