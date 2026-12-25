import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { ModelServerCheck } from "../src/model-server-check"

describe("model server check", () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const pathname = new URL(request.url).pathname
      if (pathname === "/v1/models") return Response.json({ data: [{ id: "m" }] })
      if (pathname === "/empty/models") return Response.json({ data: [] })
      if (pathname === "/page/models") return new Response("<html></html>", { headers: { "content-type": "text/html" } })
      return new Response("no", { status: 404 })
    },
  })
  const base = `http://127.0.0.1:${server.port}`
  afterAll(() => server.stop(true))

  test("describes what each address answered", async () => {
    expect(await ModelServerCheck.probe(`${base}/v1`)).toEqual({ status: "is running with 1 model", ok: true })
    expect(await ModelServerCheck.probe(`${base}/v1/`)).toMatchObject({ ok: true })
    expect(await ModelServerCheck.probe(`${base}/empty`)).toEqual({ status: "is running but has no model loaded", ok: false })
    expect((await ModelServerCheck.probe(`${base}/page`)).status).toContain("not with a model list")
    expect((await ModelServerCheck.probe(`${base}/missing`)).status).toContain("HTTP 404")
  })

  test("says when nothing listens at the address", async () => {
    const closed = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") })
    const port = closed.port
    await closed.stop(true)
    const result = await ModelServerCheck.probe(`http://127.0.0.1:${port}/v1`)
    expect(result.ok).toBe(false)
    expect(result.status).toContain("refused the connection")
  })

  test("reads provider addresses from the user's config files", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "hayboat-check-"))
    try {
      await writeFile(
        path.join(directory, "opencode.jsonc"),
        `{ // comment\n "providers": { "llamacpp": { "settings": { "baseURL": "${base}/v1" } }, "bare": {} } }`,
      )
      expect(ModelServerCheck.configured(directory)).toEqual([
        { address: `${base}/v1`, from: `providers.llamacpp in ${path.join(directory, "opencode.jsonc")}` },
      ])
      expect(ModelServerCheck.configured(path.join(directory, "missing"))).toEqual([])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("explains what to do next", () => {
    expect(ModelServerCheck.explain([], "/c/opencode.jsonc")[0]).toBe("No model server is set in /c/opencode.jsonc.")
    const down = ModelServerCheck.explain([{ address: "http://h/v1", from: "providers.x in f", status: "refused the connection", ok: false }], "f")
    expect(down[0]).toBe("http://h/v1 refused the connection  [providers.x in f]")
    expect(down.at(-1)).toContain("hayboat models add")
    const up = ModelServerCheck.explain([{ address: "http://h/v1", from: "providers.x in f", status: "is running with 1 model", ok: true }], "f")
    expect(up.at(-1)).toContain("every 30 seconds")
  })
})
