/**
 * hayboat network policy.
 *
 * hayboat is built for networks where most outside hosts cannot be reached. This module makes the program
 * itself refuse every outbound connection to a host the user has not named, so a blocked host fails at once with
 * a clear message instead of hanging on a firewall, and nothing leaves the machine by accident.
 *
 * Allowed without any setting:
 *   - loopback (localhost, 127.0.0.0/8, ::1)
 *   - the hosts of `providers.*.settings.baseURL` and of remote `mcp.servers.*.url` in the user's own config
 *
 * Allowed by setting:
 *   - `network.allow` in the user's config: host names, `*.suffix`, IPv4 ranges such as `10.50.0.0/16`, each with
 *     an optional `:port`; `"*"` turns the policy off
 *   - `HAYBOAT_ALLOW_HOSTS`, a comma-separated list in the same form
 *
 * Only the user's config (`~/.config/hayboat/opencode.jsonc` or `OPENCODE_CONFIG_DIR`) is read. A project's
 * config cannot widen the policy: it arrives with the code being worked on and is not the user's decision.
 * The config is read again when it changes on disk (looked at once a second at most), so `hayboat network allow`
 * and a model server added with `hayboat models add` take effect in programs that are already running.
 *
 * What it covers: `fetch` (each redirect is checked), `WebSocket`, `Bun.connect`, and `node:net`/`node:tls`/
 * `node:http(s)` connections made inside this process. What it cannot cover: programs hayboat starts, such as shell commands,
 * git and local MCP servers. Those are the firewall's job.
 */
import { appendFileSync, mkdirSync, readFileSync, statSync } from "node:fs"
import http from "node:http"
import https from "node:https"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { parse } from "jsonc-parser"

type Rule =
  | { readonly kind: "any" }
  | { readonly kind: "host"; readonly host: string; readonly port?: number }
  | { readonly kind: "suffix"; readonly suffix: string; readonly port?: number }
  | { readonly kind: "cidr"; readonly base: number; readonly mask: number; readonly port?: number }

export type Policy = {
  readonly rules: readonly Rule[]
  /** Where each entry came from, for `describe`. */
  readonly sources: readonly { readonly entry: string; readonly from: string }[]
}

export class NetworkPolicyError extends Error {
  override readonly name = "NetworkPolicyError"
  constructor(
    readonly host: string,
    readonly configFile: string,
  ) {
    super(
      `Connection to ${host} was refused by hayboat's network policy. ` +
        `To allow it, run: hayboat network allow ${host}  (this adds it to "network": { "allow": [...] } in ${configFile}).`,
    )
  }
}

function ipv4(host: string) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!match) return undefined
  const parts = match.slice(1).map(Number)
  if (parts.some((part) => part > 255)) return undefined
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
}

function normalizeHost(host: string) {
  const lower = host.trim().toLowerCase()
  const unbracketed = lower.startsWith("[") && lower.endsWith("]") ? lower.slice(1, -1) : lower
  return unbracketed.endsWith(".") ? unbracketed.slice(0, -1) : unbracketed
}

/** One `network.allow` entry. Returns undefined for text that names nothing. */
export function parseRule(text: string): Rule | undefined {
  const entry = text.trim().toLowerCase()
  if (!entry) return undefined
  if (entry === "*") return { kind: "any" }
  // A pasted address such as https://git.corp.local:8443/group is taken for its host and port.
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(entry)) {
    try {
      const url = new URL(entry)
      return { kind: "host", host: normalizeHost(url.hostname), ...(url.port ? { port: Number(url.port) } : {}) }
    } catch {
      return undefined
    }
  }
  const cidr = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})(?::(\d{1,5}))?$/.exec(entry)
  if (cidr) {
    const base = ipv4(cidr[1])
    const bits = Number(cidr[2])
    if (base === undefined || bits > 32) return undefined
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
    return { kind: "cidr", base: (base & mask) >>> 0, mask, ...(cidr[3] ? { port: Number(cidr[3]) } : {}) }
  }
  // [v6]:port, v6, host:port, host
  const bracketed = /^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/.exec(entry)
  if (bracketed) return { kind: "host", host: bracketed[1], ...(bracketed[2] ? { port: Number(bracketed[2]) } : {}) }
  if ((entry.match(/:/g) ?? []).length > 1) return { kind: "host", host: entry }
  const withPort = /^(.+):(\d{1,5})$/.exec(entry)
  const host = normalizeHost(withPort ? withPort[1] : entry)
  const port = withPort ? { port: Number(withPort[2]) } : {}
  if (host.startsWith("*.")) return host.length > 2 ? { kind: "suffix", suffix: host.slice(1), ...port } : undefined
  if (!/^[a-z0-9._-]+$/.test(host)) return undefined
  return { kind: "host", host, ...port }
}

function isLoopback(host: string) {
  if (host === "localhost" || host.endsWith(".localhost")) return true
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host)
  const address = ipv4(mapped ? mapped[1] : host)
  return address !== undefined && address >>> 24 === 127
}

/** Whether `policy` lets this process connect to `host` (and `port`, when the caller knows it). */
export function allows(policy: Policy, rawHost: string, port?: number) {
  const host = normalizeHost(rawHost)
  if (isLoopback(host)) return true
  const address = ipv4(host)
  return policy.rules.some((rule) => {
    if (rule.kind === "any") return true
    if (rule.port !== undefined && port !== undefined && rule.port !== port) return false
    if (rule.kind === "host") return rule.host === host
    if (rule.kind === "suffix") return host.endsWith(rule.suffix)
    return address !== undefined && ((address & rule.mask) >>> 0) === rule.base
  })
}

function defaultPort(protocol: string) {
  if (protocol === "https:" || protocol === "wss:") return 443
  if (protocol === "http:" || protocol === "ws:") return 80
  return undefined
}

/** The host and port a URL connects to, or undefined when it opens no network connection (file:, data:, blob:). */
export function target(input: string | URL) {
  const url = (() => {
    try {
      return input instanceof URL ? input : new URL(input)
    } catch {
      return undefined
    }
  })()
  if (!url || !["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return undefined
  return { host: normalizeHost(url.hostname), port: url.port ? Number(url.port) : defaultPort(url.protocol) }
}

export function configDirectory(app: string) {
  if (process.env.OPENCODE_CONFIG_DIR) return process.env.OPENCODE_CONFIG_DIR
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), app)
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** The policy entries one config document contributes. */
export function entriesOf(document: unknown, from: string) {
  const config = record(document)
  const found: { entry: string; from: string }[] = []
  const allow = record(config.network).allow
  if (Array.isArray(allow))
    for (const entry of allow) if (typeof entry === "string") found.push({ entry, from: `${from} network.allow` })
  for (const [id, provider] of Object.entries(record(config.providers))) {
    const baseURL = record(record(provider).settings).baseURL
    if (typeof baseURL === "string" && /^https?:\/\//i.test(baseURL))
      found.push({ entry: baseURL, from: `${from} providers.${id}` })
  }
  for (const [id, server] of Object.entries(record(record(config.mcp).servers))) {
    const url = record(server).url
    if (typeof url === "string" && /^https?:\/\//i.test(url)) found.push({ entry: url, from: `${from} mcp.servers.${id}` })
  }
  return found
}

/** Reads the policy from the environment and the user's config files. A file that cannot be read adds nothing. */
export function load(app: string, env: Record<string, string | undefined> = process.env): Policy {
  const sources: { entry: string; from: string }[] = []
  for (const entry of (env.HAYBOAT_ALLOW_HOSTS ?? "").split(","))
    if (entry.trim()) sources.push({ entry: entry.trim(), from: "HAYBOAT_ALLOW_HOSTS" })
  const directory = configDirectory(app)
  for (const name of ["opencode.json", "opencode.jsonc"]) {
    const file = path.join(directory, name)
    try {
      sources.push(...entriesOf(parse(readFileSync(file, "utf8")), file))
    } catch {}
  }
  const kept = sources.filter((source) => parseRule(source.entry))
  return { rules: kept.map((source) => parseRule(source.entry)!), sources: kept }
}

export function describe(policy: Policy) {
  if (policy.rules.some((rule) => rule.kind === "any")) return ["* (network policy is off)"]
  return ["loopback (always)", ...policy.sources.map((source) => `${source.entry}  (${source.from})`)]
}

type State = {
  policy: Policy
  configFile: string
  log?: string
  /** Set when the policy comes from the config files, which are then read again when they change. */
  app?: string
  stamp: string
  looked: number
  /** Hosts allowed for the length of one call, see `permit`. */
  extra: Rule[]
}
const key = Symbol.for("hayboat.netguard")
const store = globalThis as { [key]?: State }

function stampOf(app: string) {
  const directory = configDirectory(app)
  return ["opencode.json", "opencode.jsonc"]
    .map((name) => {
      try {
        const info = statSync(path.join(directory, name))
        return `${info.mtimeMs}:${info.size}`
      } catch {
        return "-"
      }
    })
    .join("|")
}

/** The policy to judge by now: read again when a config file changed, plus what `permit` holds open. */
function policyOf(state: State): Policy {
  if (state.app !== undefined && Date.now() - state.looked >= 1_000) {
    state.looked = Date.now()
    const stamp = stampOf(state.app)
    if (stamp !== state.stamp) {
      state.stamp = stamp
      state.policy = load(state.app)
    }
  }
  if (state.extra.length === 0) return state.policy
  return { rules: [...state.policy.rules, ...state.extra], sources: state.policy.sources }
}

/** The policy in force in this process, or undefined when `install` has not run. */
export function current() {
  const state = store[key]
  return state && policyOf(state)
}

/** Looks at the config files now instead of waiting out the second between looks. */
export function reload() {
  const state = store[key]
  if (state) state.looked = 0
  return current()
}

/**
 * Allows one more host until the returned function is called. For a request the user asked for by typing its
 * address, such as asking a model server what it is before it is written to the config.
 */
export function permit(entry: string) {
  const state = store[key]
  const rule = parseRule(entry)
  if (!state || !rule) return () => {}
  state.extra.push(rule)
  return () => {
    const index = state.extra.indexOf(rule)
    if (index !== -1) state.extra.splice(index, 1)
  }
}

/** Throws when the installed policy refuses `url`. Does nothing before `install`, and for non-network URLs. */
export function check(url: string | URL) {
  const state = store[key]
  const to = state && target(url)
  if (!state || !to) return
  if (!allows(policyOf(state), to.host, to.port)) throw refuse(state, to.host, to.port)
}

/** As `check`, for a bare host such as the one in a git remote. */
export function checkHost(host: string, port?: number) {
  const state = store[key]
  if (state && !allows(policyOf(state), host, port)) throw refuse(state, normalizeHost(host), port)
}

function refuse(state: State, host: string, port?: number) {
  if (state.log) {
    try {
      appendFileSync(state.log, `${new Date().toISOString()} pid=${process.pid} refused ${host}${port ? `:${port}` : ""}\n`)
    } catch {}
  }
  return new NetworkPolicyError(host, state.configFile)
}

const redirects = new Set([301, 302, 303, 307, 308])

function guardFetch(original: typeof fetch): typeof fetch {
  const guarded = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const request = typeof Request !== "undefined" && input instanceof Request ? input : undefined
    const first = request ? request.url : String(input)
    check(first)
    const state = store[key]
    const mode = init?.redirect ?? request?.redirect ?? "follow"
    // Only http(s) redirects can lead to another host, and only when fetch follows them itself.
    if (!state || mode !== "follow" || !target(first) || policyOf(state).rules.some((rule) => rule.kind === "any"))
      return original(input, init)

    let url = first
    let next: RequestInit | undefined = init
    let source: Parameters<typeof fetch>[0] = input
    for (let hop = 0; hop <= 20; hop++) {
      const response = await original(source, { ...next, redirect: "manual" })
      const location = redirects.has(response.status) ? response.headers.get("location") : null
      if (!location) return response
      const to = new URL(location, url)
      check(to)
      const method = (next?.method ?? request?.method ?? "GET").toUpperCase()
      const toGet = response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")
      const body = next?.body ?? (hop === 0 ? request?.body : undefined)
      if (!toGet && body != null && (request !== undefined || typeof (body as { getReader?: unknown }).getReader === "function"))
        throw new TypeError(`Cannot follow the redirect from ${url} to ${to.href}: the request body was a stream`)
      const headers = new Headers(next?.headers ?? request?.headers)
      if (to.origin !== new URL(url).origin) for (const name of ["authorization", "cookie", "proxy-authorization"]) headers.delete(name)
      if (toGet) for (const name of ["content-type", "content-length", "content-encoding"]) headers.delete(name)
      await response.body?.cancel().catch(() => {})
      next = {
        ...next,
        ...(request && hop === 0 ? { signal: next?.signal ?? request.signal } : {}),
        method: toGet && method !== "HEAD" ? "GET" : method,
        headers,
        body: toGet ? undefined : (next?.body ?? undefined),
      }
      source = to.href
      url = to.href
    }
    throw new TypeError(`Too many redirects starting at ${first}`)
  }
  return Object.assign(guarded, original) as typeof fetch
}

function guardWebSocket(Original: typeof WebSocket): typeof WebSocket {
  return new Proxy(Original, {
    construct(constructor, args, newTarget) {
      check(String(args[0]))
      return Reflect.construct(constructor, args, newTarget)
    },
  })
}

function hostOf(args: readonly unknown[]): { host: string; port?: number } | undefined {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (typeof first === "string" || first instanceof URL) return target(first)
  if (typeof first === "number")
    return { host: typeof args[1] === "string" ? args[1] : "localhost", port: first }
  const options = record(first)
  if (typeof options.path === "string" && options.host === undefined && options.hostname === undefined && options.port === undefined)
    return undefined
  if (typeof options.socketPath === "string") return undefined
  const host = options.hostname ?? options.host
  const port = Number(options.port)
  return {
    host: typeof host === "string" && host ? host : "localhost",
    ...(Number.isFinite(port) && port > 0 ? { port } : {}),
  }
}

function guardNode() {
  const connect = net.Socket.prototype.connect
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const state = store[key]
    const to = hostOf(args)
    if (state && to && !allows(policyOf(state), to.host, to.port)) {
      const error = refuse(state, normalizeHost(to.host), to.port)
      queueMicrotask(() => this.destroy(error))
      return this
    }
    return (connect as (...input: unknown[]) => net.Socket).apply(this, args)
  } as typeof connect

  for (const module of [http, https] as const) {
    for (const name of ["request", "get"] as const) {
      const original = module[name] as (...input: unknown[]) => http.ClientRequest
      const wrapped = (...args: unknown[]) => {
        const state = store[key]
        // (url, options?, cb?) or (options, cb?). Options given after a URL may override its host.
        const options = [args[1], args[0]].map(record).find((value) => value.host !== undefined || value.hostname !== undefined)
        const to = options ? hostOf([options]) : hostOf(args)
        if (state && to && !allows(policyOf(state), to.host, to.port)) throw refuse(state, normalizeHost(to.host), to.port)
        return original.apply(module, args)
      }
      ;(module as unknown as Record<string, unknown>)[name] = wrapped
    }
  }
}

// Bun's own socket API, which node:net does not pass through.
function guardBun() {
  const bun = (globalThis as { Bun?: { connect?: (...input: unknown[]) => unknown } }).Bun
  const connect = bun?.connect
  if (!bun || typeof connect !== "function") return
  try {
    bun.connect = (...args: unknown[]) => {
      const state = store[key]
      const options = record(args[0])
      const host = options.hostname ?? options.host
      if (state && typeof host === "string" && typeof options.unix !== "string") {
        const port = Number(options.port)
        if (!allows(policyOf(state), host, Number.isFinite(port) ? port : undefined))
          return Promise.reject(refuse(state, normalizeHost(host), Number.isFinite(port) ? port : undefined))
      }
      return connect.apply(bun, args)
    }
  } catch {}
}

/**
 * Puts the policy in force for this process. Call it first thing in every entry point that can open a connection.
 * A second call replaces the policy and installs nothing twice.
 */
export function install(input: { readonly app: string; readonly logDirectory?: string; readonly policy?: Policy }) {
  const directory = configDirectory(input.app)
  const log = (() => {
    if (!input.logDirectory) return undefined
    try {
      mkdirSync(input.logDirectory, { recursive: true })
      return path.join(input.logDirectory, "network-refused.log")
    } catch {
      return undefined
    }
  })()
  const state: State = {
    policy: input.policy ?? load(input.app),
    configFile: path.join(directory, "opencode.jsonc"),
    log,
    // A policy handed in is not the files' and is left as given.
    app: input.policy ? undefined : input.app,
    stamp: input.policy ? "" : stampOf(input.app),
    looked: Date.now(),
    extra: [],
  }
  const installed = store[key] !== undefined
  store[key] = state
  // The core library asks through this symbol before it starts a program that connects somewhere, such as git.
  ;(globalThis as Record<symbol, unknown>)[Symbol.for("hayboat.netguard.checkHost")] = checkHost
  if (installed) return state.policy
  globalThis.fetch = guardFetch(globalThis.fetch)
  if (typeof globalThis.WebSocket === "function") globalThis.WebSocket = guardWebSocket(globalThis.WebSocket)
  guardNode()
  guardBun()
  return state.policy
}

export * as Netguard from "./netguard"
