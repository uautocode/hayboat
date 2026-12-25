// hayboat: edits to the user's config made by `models add|remove`, `network allow|remove` and the interface.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { parse } from "jsonc-parser"
import { UserConfig } from "../src/user-config"

let directory = ""
beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), "hayboat-user-config-"))
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))
const config = () => parse(readFileSync(UserConfig.file(directory), "utf8"))

describe.skipIf(process.platform === "win32")("who may open the config", () => {
  const save = (mode: number, apiKey?: string) => {
    const file = path.join(directory, "opencode.jsonc")
    writeFileSync(file, JSON.stringify({ providers: { vllm: { settings: { baseURL: "http://a/v1", apiKey } } } }))
    chmodSync(file, mode)
  }

  test("a file others can write to is named, with the command that corrects it", () => {
    for (const mode of [0o620, 0o602, 0o666]) {
      save(mode)
      expect(UserConfig.exposed(directory)).toEqual([expect.stringMatching(/change .*opencode\.jsonc.*chmod 600/)])
    }
  })

  test("a file others can read is named only when it holds a key", () => {
    save(0o644, "secret-key")
    const warnings = UserConfig.exposed(directory)
    expect(warnings).toEqual([expect.stringMatching(/read .*opencode\.jsonc.*chmod 600/)])
    expect(warnings.join()).not.toContain("secret-key")
    save(0o644)
    expect(UserConfig.exposed(directory)).toEqual([])
    save(0o644, "{env:VLLM_KEY}")
    expect(UserConfig.exposed(directory)).toEqual([])
  })

  test("a private file, a file an edit wrote, and no file give no warning", () => {
    expect(UserConfig.exposed(directory)).toEqual([])
    save(0o600, "secret-key")
    expect(UserConfig.exposed(directory)).toEqual([])
    save(0o666, "secret-key")
    UserConfig.allow(directory, ["git.corp.local"])
    expect(UserConfig.exposed(directory)).toEqual([])
  })
})

describe("model servers in the config", () => {
  test("the first server of a kind takes the kind's own name, the next ones a numbered name", () => {
    expect(UserConfig.addServer(directory, { kind: "llamacpp", baseURL: "http://a:8080/v1" }).id).toBe("llamacpp")
    expect(UserConfig.addServer(directory, { kind: "llamacpp", baseURL: "http://b:8080/v1" }).id).toBe("llamacpp-2")
    expect(UserConfig.addServer(directory, { kind: "openai", baseURL: "http://c/v1", apiKey: "k" }).id).toBe("openai-server")
    expect(config().providers).toEqual({
      llamacpp: { settings: { baseURL: "http://a:8080/v1" } },
      "llamacpp-2": { server: "llamacpp", settings: { baseURL: "http://b:8080/v1" } },
      "openai-server": { settings: { baseURL: "http://c/v1", apiKey: "k" } },
    })
    expect(UserConfig.servers(directory).map((item) => [item.id, item.kind, item.hasKey])).toEqual([
      ["llamacpp", "llamacpp", false],
      ["llamacpp-2", "llamacpp", false],
      ["openai-server", "openai", true],
    ])
    // The file can hold a key.
    expect(statSync(UserConfig.file(directory)).mode & 0o077).toBe(0)
  })

  test("adding the same server again changes nothing, and a name the user gives is kept", () => {
    UserConfig.addServer(directory, { kind: "ollama", baseURL: "http://a:11434/v1" })
    const again = UserConfig.addServer(directory, { kind: "ollama", baseURL: "http://a:11434/v1/" })
    expect(again).toMatchObject({ id: "ollama", replaced: undefined })
    const named = UserConfig.addServer(directory, { kind: "ollama", baseURL: "http://b:11434/v1", id: "big-box" })
    expect(named.id).toBe("big-box")
    const moved = UserConfig.addServer(directory, { kind: "ollama", baseURL: "http://c:11434/v1", id: "big-box" })
    expect(moved.replaced).toBe("http://b:11434/v1")
    expect(Object.keys(config().providers)).toEqual(["ollama", "big-box"])
  })

  test("a name that belongs to another kind, or is not a name, is refused", () => {
    expect(() => UserConfig.addServer(directory, { kind: "vllm", baseURL: "http://a/v1", id: "ollama" })).toThrow(/Ollama/)
    expect(() => UserConfig.addServer(directory, { kind: "vllm", baseURL: "http://a/v1", id: "a b" })).toThrow(/cannot be a server name/)
    expect(UserConfig.servers(directory)).toEqual([])
  })

  test("comments and other settings survive an edit, and a removed server is gone", () => {
    const file = path.join(directory, "opencode.jsonc")
    writeFileSync(
      file,
      `{
  // my model server
  "providers": {
    "llamacpp": { "settings": { "baseURL": "http://old:1/v1", "timeout": 5 } }
  },
  "network": { "allow": ["git.corp.local"] }
}
`,
    )
    UserConfig.addServer(directory, { kind: "llamacpp", baseURL: "http://new:2/v1", id: "llamacpp" })
    UserConfig.addServer(directory, { kind: "vllm", baseURL: "http://v:8000/v1" })
    const text = readFileSync(file, "utf8")
    expect(text).toContain("// my model server")
    expect(config().providers.llamacpp.settings).toEqual({ baseURL: "http://new:2/v1", timeout: 5 })
    expect(UserConfig.removeServer(directory, "llamacpp")).toEqual([file])
    expect(UserConfig.removeServer(directory, "llamacpp")).toEqual([])
    expect(Object.keys(config().providers)).toEqual(["vllm"])
    expect(config().network.allow).toEqual(["git.corp.local"])
  })

  test("a file that is not JSON is left alone", () => {
    const file = path.join(directory, "opencode.jsonc")
    writeFileSync(file, "{ broken")
    expect(() => UserConfig.addServer(directory, { kind: "vllm", baseURL: "http://v/v1" })).toThrow(/not valid JSON/)
    expect(() => UserConfig.allow(directory, ["a.local"])).toThrow(/not valid JSON/)
    expect(readFileSync(file, "utf8")).toBe("{ broken")
  })
})

describe("finding out what a server is", () => {
  const serve = (routes: Record<string, unknown>) =>
    Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const body = routes[new URL(request.url).pathname]
        return body === undefined ? new Response("no", { status: 404 }) : Response.json(body)
      },
    })
  const servers = {
    llamacpp: serve({ "/v1/models": { data: [{ id: "qwen", owned_by: "llamacpp" }] }, "/props": {} }),
    // A llama.cpp router with nothing loaded: no owner to go by, but it has /props and Ollama's paths.
    router: serve({ "/v1/models": { data: [] }, "/props": { default_generation_settings: {} }, "/api/tags": { models: [] } }),
    vllm: serve({ "/v1/models": { data: [{ id: "Qwen/Qwen3", owned_by: "vllm" }] } }),
    ollama: serve({
      "/v1/models": { data: [{ id: "llama3:8b", owned_by: "library" }] },
      "/api/tags": { models: [{ name: "llama3:8b", model: "llama3:8b" }] },
    }),
    lmstudio: serve({
      "/v1/models": { data: [{ id: "gemma", owned_by: "organization_owner" }] },
      "/api/v1/models": { models: [{ type: "llm", key: "gemma" }] },
    }),
    other: serve({ "/v1/models": { data: [{ id: "served-a" }, { id: "served-b" }] } }),
    page: serve({}),
  }
  afterAll(() => Object.values(servers).forEach((server) => server.stop(true)))
  const at = (name: keyof typeof servers) => `http://127.0.0.1:${servers[name].port}`

  test("each kind is told from what it answers", async () => {
    expect(await UserConfig.detect(at("llamacpp"))).toEqual({ kind: "llamacpp", baseURL: `${at("llamacpp")}/v1`, models: ["qwen"], status: "" })
    expect(await UserConfig.detect(at("router"))).toMatchObject({ kind: "llamacpp", models: [] })
    expect(await UserConfig.detect(at("vllm"))).toMatchObject({ kind: "vllm", models: ["Qwen/Qwen3"] })
    expect(await UserConfig.detect(at("ollama"))).toMatchObject({ kind: "ollama", models: ["llama3:8b"] })
    expect(await UserConfig.detect(at("lmstudio"))).toMatchObject({ kind: "lmstudio", models: ["gemma"] })
    expect(await UserConfig.detect(at("other"))).toMatchObject({ kind: "openai", models: ["served-a", "served-b"] })
  })

  test("the address may come without http://, or with the API path on it", async () => {
    const want = { kind: "ollama", baseURL: `${at("ollama")}/v1` }
    expect(await UserConfig.detect(`127.0.0.1:${servers.ollama.port}`)).toMatchObject(want)
    expect(await UserConfig.detect(`${at("ollama")}/v1/`)).toMatchObject(want)
    expect(await UserConfig.detect(`${at("ollama")}/api`)).toMatchObject(want)
  })

  test("something that is not a model server is said to be none", async () => {
    const page = await UserConfig.detect(at("page"))
    expect(page.kind).toBeUndefined()
    expect(page.status).toContain("HTTP 404")
    const closed = await UserConfig.detect("http://127.0.0.1:1")
    expect(closed.kind).toBeUndefined()
    expect(closed.status).toMatch(/refused the connection|could not be reached/)
    expect((await UserConfig.detect("not an address")).status).toContain("is not an address")
    expect((await UserConfig.detect("ftp://host")).status).toContain("is not an address")
  })
})

describe("allowed hosts in the config", () => {
  test("hosts are added once, in the form they are matched in", () => {
    const first = UserConfig.allow(directory, ["Git.Corp.Local", "https://wiki.corp.local:8443/page", "10.50.0.0/16", "*.corp.local"])
    expect(first.added).toEqual(["git.corp.local", "wiki.corp.local:8443", "10.50.0.0/16", "*.corp.local"])
    const second = UserConfig.allow(directory, ["git.corp.local", "new.local", "not a host", ""])
    expect(second).toMatchObject({ added: ["new.local"], present: ["git.corp.local"], invalid: ["not a host", ""] })
    expect(config().network.allow).toEqual(["git.corp.local", "wiki.corp.local:8443", "10.50.0.0/16", "*.corp.local", "new.local"])
    expect(UserConfig.allowed(directory)).toHaveLength(5)
  })

  test("removing takes a host off the list and says which were not on it", () => {
    UserConfig.allow(directory, ["a.local", "b.local"])
    expect(UserConfig.disallow(directory, ["A.local", "c.local"])).toMatchObject({ removed: ["a.local"], missing: ["c.local"] })
    expect(config().network.allow).toEqual(["b.local"])
  })

  test("nothing is written when nothing changes", () => {
    expect(UserConfig.allow(directory, ["bad host"]).added).toEqual([])
    expect(UserConfig.disallow(directory, ["a.local"]).removed).toEqual([])
    expect(() => readFileSync(UserConfig.file(directory))).toThrow()
  })
})

test("trust adds and removes a project, keeps the file's comments, and says what an untrusted project sets", async () => {
  const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync } = await import("node:fs")
  const nodePath = await import("node:path")
  const root = realpathSync(mkdtempSync(nodePath.join((await import("node:os")).tmpdir(), "trust-cli-")))
  try {
    const config = nodePath.join(root, "config")
    const project = nodePath.join(root, "project")
    const inside = nodePath.join(project, "src")
    mkdirSync(config)
    mkdirSync(inside, { recursive: true })
    mkdirSync(nodePath.join(project, ".opencode/plugins/x"), { recursive: true })
    writeFileSync(nodePath.join(config, "opencode.jsonc"), "{\n  // mine\n}\n")
    writeFileSync(nodePath.join(project, "opencode.json"), JSON.stringify({ mcp: {}, trusted_projects: ["*"], shell: "sh" }))
    const notice = UserConfig.untrustedNotice(config, inside)
    expect(notice).toContain("plugins")
    expect(notice).toContain("MCP servers")
    expect(notice).toContain("a shell")
    expect(UserConfig.untrustedNotice(config, config)).toBeUndefined()
    expect(UserConfig.trust(config, project).added).toBe(true)
    expect(UserConfig.trust(config, inside).added).toBe(false)
    expect(readFileSync(nodePath.join(config, "opencode.jsonc"), "utf8")).toContain("// mine")
    expect(UserConfig.untrustedNotice(config, inside)).toBeUndefined()
    expect(UserConfig.distrust(config, inside)).toMatchObject({ removed: false, by: [project] })
    expect(UserConfig.distrust(config, project)).toMatchObject({ removed: true, by: [] })
    expect(UserConfig.trusted(config)).toEqual([])
    expect(() => UserConfig.trust(config, nodePath.join(root, "missing"))).toThrow("is not a folder")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
