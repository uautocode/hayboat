import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { Netguard } from "../src/netguard"

const policy = (...entries: string[]): Netguard.Policy => ({
  rules: entries.map((entry) => Netguard.parseRule(entry)!),
  sources: entries.map((entry) => ({ entry, from: "test" })),
})

describe("network policy rules", () => {
  test("loopback is always allowed", () => {
    const none = policy()
    for (const host of ["localhost", "LOCALHOST", "api.localhost", "127.0.0.1", "127.8.9.1", "::1", "[::1]", "::ffff:127.0.0.1"])
      expect(Netguard.allows(none, host)).toBe(true)
    for (const host of ["example.com", "10.0.0.1", "128.0.0.1", "localhost.evil.com", "::2"])
      expect(Netguard.allows(none, host)).toBe(false)
  })

  test("host names match exactly, without case or a trailing dot", () => {
    const one = policy("Git.Corp.Local")
    expect(Netguard.allows(one, "git.corp.local")).toBe(true)
    expect(Netguard.allows(one, "git.corp.local.")).toBe(true)
    expect(Netguard.allows(one, "x.git.corp.local")).toBe(false)
    expect(Netguard.allows(one, "corp.local")).toBe(false)
  })

  test("a wildcard matches subdomains only", () => {
    const wild = policy("*.corp.local")
    expect(Netguard.allows(wild, "git.corp.local")).toBe(true)
    expect(Netguard.allows(wild, "a.b.corp.local")).toBe(true)
    expect(Netguard.allows(wild, "corp.local")).toBe(false)
    expect(Netguard.allows(wild, "evilcorp.local")).toBe(false)
  })

  test("an IPv4 range matches addresses, not names", () => {
    const range = policy("10.50.0.0/16")
    expect(Netguard.allows(range, "10.50.0.5")).toBe(true)
    expect(Netguard.allows(range, "10.21.0.1")).toBe(false)
    expect(Netguard.allows(range, "10.50.example.com")).toBe(false)
  })

  test("a port limits the entry to that port", () => {
    const ported = policy("10.50.0.5:9030", "https://git.corp.local:8443/group/repo")
    expect(Netguard.allows(ported, "10.50.0.5", 9030)).toBe(true)
    expect(Netguard.allows(ported, "10.50.0.5", 22)).toBe(false)
    expect(Netguard.allows(ported, "git.corp.local", 8443)).toBe(true)
    expect(Netguard.allows(ported, "git.corp.local", 443)).toBe(false)
  })

  test("a star allows everything", () => {
    expect(Netguard.allows(policy("*"), "anything.example")).toBe(true)
  })

  test("text that names nothing is not a rule", () => {
    for (const entry of ["", "   ", "*.", "bad host", "10.0.0.0/40", "999.1.1.1/8"]) expect(Netguard.parseRule(entry)).toBeUndefined()
  })

  test("only network URLs have a target", () => {
    expect(Netguard.target("https://Example.com/x")).toEqual({ host: "example.com", port: 443 })
    expect(Netguard.target("ws://h:81/")).toEqual({ host: "h", port: 81 })
    expect(Netguard.target("file:///etc/hosts")).toBeUndefined()
    expect(Netguard.target("data:text/plain,hi")).toBeUndefined()
    expect(Netguard.target("not a url")).toBeUndefined()
  })
})

describe("network policy sources", () => {
  test("a config names hosts through network.allow, provider addresses and remote MCP servers", () => {
    const entries = Netguard.entriesOf(
      {
        network: { allow: ["*.corp.local", 7] },
        providers: { llamacpp: { settings: { baseURL: "http://10.50.0.5:9030/v1" } }, other: {} },
        mcp: { servers: { docs: { url: "https://mcp.corp.local/sse" }, local: { command: ["x"] } } },
      },
      "cfg",
    )
    expect(entries.map((entry) => entry.entry)).toEqual([
      "*.corp.local",
      "http://10.50.0.5:9030/v1",
      "https://mcp.corp.local/sse",
    ])
  })

  test("a config that is not an object names nothing", () => {
    expect(Netguard.entriesOf(undefined, "cfg")).toEqual([])
    expect(Netguard.entriesOf([1], "cfg")).toEqual([])
  })
})

describe("network policy in force", () => {
  // One local server stands for an allowed host; it redirects /out to a host the policy refuses.
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/out") return Response.redirect("http://blocked.invalid/secret", 302)
      if (url.pathname === "/hop") return Response.redirect("/ok", 307)
      return new Response(`ok ${request.method}`)
    },
  })
  const base = `http://127.0.0.1:${server.port}`
  Netguard.install({ app: "hayboat-test", policy: policy("allowed.invalid") })
  afterAll(() => {
    server.stop(true)
    // Tests share one process: leave the policy open for the files that run after this one.
    Netguard.install({ app: "hayboat-test", policy: policy("*") })
  })

  test("fetch reaches an allowed host and follows its redirects", async () => {
    expect(await (await fetch(`${base}/ok`)).text()).toBe("ok GET")
    expect(await (await fetch(`${base}/hop`, { method: "POST", body: "x" })).text()).toBe("ok POST")
  })

  test("fetch refuses a host that is not allowed, before connecting", async () => {
    const error = await fetch("https://blocked.invalid/x").catch((cause) => cause)
    expect(error).toBeInstanceOf(Netguard.NetworkPolicyError)
    expect(error.message).toContain("blocked.invalid")
    expect(error.message).toContain("network")
  })

  test("fetch refuses a redirect to a host that is not allowed", async () => {
    expect(await fetch(`${base}/out`).catch((cause) => cause)).toBeInstanceOf(Netguard.NetworkPolicyError)
  })

  test("a caller that handles redirects itself still gets the redirect", async () => {
    expect((await fetch(`${base}/out`, { redirect: "manual" })).status).toBe(302)
  })

  test("fetch leaves non-network URLs alone", async () => {
    expect(await (await fetch("data:text/plain,hi")).text()).toBe("hi")
  })

  test("WebSocket refuses a host that is not allowed", () => {
    expect(() => new WebSocket("wss://blocked.invalid/socket")).toThrow(Netguard.NetworkPolicyError)
  })

  test("node sockets and http requests refuse a host that is not allowed", async () => {
    const socket = net.connect({ host: "blocked.invalid", port: 443 })
    const error = await new Promise((resolve) => socket.once("error", resolve))
    expect(error).toBeInstanceOf(Netguard.NetworkPolicyError)
    expect(() => http.get("http://blocked.invalid/")).toThrow(Netguard.NetworkPolicyError)
    expect(() => http.request({ host: "blocked.invalid", path: "/" })).toThrow(Netguard.NetworkPolicyError)
  })

  test("Bun sockets refuse a host that is not allowed", async () => {
    const error = await Bun.connect({ hostname: "blocked.invalid", port: 80, socket: { data() {} } }).catch((cause) => cause)
    expect(error).toBeInstanceOf(Netguard.NetworkPolicyError)
  })

  test("check and checkHost report the config file to change", () => {
    expect(() => Netguard.check("https://blocked.invalid/")).toThrow(/opencode\.jsonc/)
    expect(() => Netguard.checkHost("github.com")).toThrow(Netguard.NetworkPolicyError)
    expect(() => Netguard.checkHost("allowed.invalid")).not.toThrow()
  })

  test("the refusal names the command that allows the host", () => {
    expect(() => Netguard.check("https://blocked.invalid/")).toThrow(/hayboat network allow blocked\.invalid/)
  })

  test("permit allows one more host until it is released", () => {
    expect(() => Netguard.checkHost("typed.invalid", 8080)).toThrow(Netguard.NetworkPolicyError)
    const release = Netguard.permit("typed.invalid:8080")
    expect(() => Netguard.checkHost("typed.invalid", 8080)).not.toThrow()
    expect(() => Netguard.checkHost("typed.invalid", 9090)).toThrow(Netguard.NetworkPolicyError)
    release()
    expect(() => Netguard.checkHost("typed.invalid", 8080)).toThrow(Netguard.NetworkPolicyError)
    release()
  })

  test("a policy read from the config follows the file as it changes", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "hayboat-netguard-"))
    const before = process.env.OPENCODE_CONFIG_DIR
    process.env.OPENCODE_CONFIG_DIR = directory
    try {
      Netguard.install({ app: "hayboat-test" })
      expect(() => Netguard.checkHost("later.invalid")).toThrow(Netguard.NetworkPolicyError)
      writeFileSync(path.join(directory, "opencode.jsonc"), JSON.stringify({ network: { allow: ["later.invalid"] } }))
      // Within a second of the last look the file is not read again.
      expect(() => Netguard.checkHost("later.invalid")).toThrow(Netguard.NetworkPolicyError)
      Netguard.reload()
      expect(() => Netguard.checkHost("later.invalid")).not.toThrow()
      writeFileSync(
        path.join(directory, "opencode.jsonc"),
        JSON.stringify({ providers: { llamacpp: { settings: { baseURL: "http://model.invalid:9030/v1" } } } }),
      )
      Netguard.reload()
      expect(() => Netguard.checkHost("later.invalid")).toThrow(Netguard.NetworkPolicyError)
      expect(() => Netguard.checkHost("model.invalid", 9030)).not.toThrow()
    } finally {
      if (before === undefined) delete process.env.OPENCODE_CONFIG_DIR
      else process.env.OPENCODE_CONFIG_DIR = before
      Netguard.install({ app: "hayboat-test", policy: policy("allowed.invalid") })
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test("a policy handed in is not replaced by the files", () => {
    Netguard.reload()
    expect(() => Netguard.checkHost("allowed.invalid")).not.toThrow()
    expect(() => Netguard.checkHost("later.invalid")).toThrow(Netguard.NetworkPolicyError)
  })
})
