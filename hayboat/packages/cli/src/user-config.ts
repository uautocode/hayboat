/**
 * hayboat: the two things a user changes most in their own config, as functions the commands and the
 * interactive interface share: which model servers there are, and which hosts the network policy allows.
 *
 * Edits keep the file's comments and layout. Both the background service and the network policy read the file
 * again when it changes, so nothing here needs a restart.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"
import { ProjectTrust } from "@opencode/util/project-trust"
import { Netguard } from "./netguard"

/** The kinds of model server, with the provider each has to itself. A kind's models are read in its own way. */
export const kinds = {
  llamacpp: { name: "llama.cpp", own: "llamacpp" },
  ollama: { name: "Ollama", own: "ollama" },
  lmstudio: { name: "LM Studio", own: "lmstudio" },
  vllm: { name: "vLLM", own: "vllm" },
  openai: { name: "OpenAI-compatible server", own: "openai-server" },
} as const
export type Kind = keyof typeof kinds
export const kindNames = Object.keys(kinds) as Kind[]

export function isKind(value: unknown): value is Kind {
  return typeof value === "string" && Object.hasOwn(kinds, value)
}

function kindOfOwn(id: string) {
  return kindNames.find((kind) => kinds[kind].own === id)
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

const names = ["opencode.jsonc", "opencode.json"]

/** The file edits go to: the one that exists, `opencode.jsonc` first, and that name for a new one. */
export function file(directory: string) {
  return names.map((name) => path.join(directory, name)).find((item) => existsSync(item)) ?? path.join(directory, names[0])
}

function read(target: string) {
  const text = existsSync(target) ? readFileSync(target, "utf8") : "{}"
  const errors: ParseError[] = []
  const document: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length || typeof document !== "object" || document === null || Array.isArray(document))
    throw new Error(`${target} is not valid JSON. Correct it by hand first; nothing was changed.`)
  return { text: text.trim() ? text : "{}", document: record(document) }
}

function documents(directory: string) {
  return names
    .map((name) => path.join(directory, name))
    .filter((item) => existsSync(item))
    .map((item) => ({ file: item, ...read(item) }))
}

function write(target: string, text: string, edits: { path: (string | number)[]; value: unknown }[]) {
  const next = edits.reduce(
    (current, edit) =>
      applyEdits(current, modify(current, edit.path, edit.value, { formattingOptions: { tabSize: 2, insertSpaces: true } })),
    text,
  )
  mkdirSync(path.dirname(target), { recursive: true })
  const temporary = `${target}.tmp`
  // The file can hold a server's key.
  writeFileSync(temporary, next.endsWith("\n") ? next : next + "\n", { mode: 0o600 })
  renameSync(temporary, target)
}

/**
 * What is wrong with who may open the user's config files, one line per file. Someone who can write to the file can
 * widen the network policy; someone who can read it gets any server key in it. Windows has no such mode bits.
 */
export function exposed(directory: string) {
  if (process.platform === "win32") return []
  return names
    .map((name) => path.join(directory, name))
    .filter((item) => existsSync(item))
    .flatMap((item) => {
      const mode = statSync(item).mode
      const fix = `Correct it with: chmod 600 ${item}`
      if (mode & 0o022)
        return [`Warning: other accounts may be able to change ${item}, and so which hosts are allowed. ${fix}`]
      if (mode & 0o044 && holdsKey(item))
        return [`Warning: other accounts may be able to read ${item}, which holds a server's key. ${fix}`]
      return []
    })
}

function holdsKey(target: string) {
  const document: unknown = parse(readFileSync(target, "utf8"), [], { allowTrailingComma: true })
  return Object.values(record(record(document).providers)).some((provider) => {
    const key = record(record(provider).settings).apiKey
    // "{env:NAME}" and "{file:path}" name a place, and hold no key themselves.
    return typeof key === "string" && key !== "" && !/^\{(env|file):/.test(key)
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Model servers

export type Server = {
  readonly id: string
  /** Undefined for a provider with an address and no kind: nothing reads its model list. */
  readonly kind?: Kind
  readonly baseURL: string
  readonly hasKey: boolean
  readonly file: string
}

export function servers(directory: string): Server[] {
  const found = new Map<string, Server>()
  for (const item of documents(directory).toReversed()) {
    for (const [id, value] of Object.entries(record(item.document.providers))) {
      const provider = record(value)
      const settings = record(provider.settings)
      if (typeof settings.baseURL !== "string" || !settings.baseURL) continue
      found.set(id, {
        id,
        kind: kindOfOwn(id) ?? (isKind(provider.server) ? provider.server : undefined),
        baseURL: settings.baseURL,
        hasKey: typeof settings.apiKey === "string" && settings.apiKey !== "",
        file: item.file,
      })
    }
  }
  return [...found.values()].toSorted((a, b) => a.id.localeCompare(b.id))
}

const same = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase()

export function addServer(directory: string, input: { kind: Kind; baseURL: string; id?: string; apiKey?: string }) {
  const existing = servers(directory)
  const own = kinds[input.kind].own
  const id = (() => {
    if (input.id !== undefined) {
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(input.id))
        throw new Error(`"${input.id}" cannot be a server name. Use letters, digits, "-", "_" and ".".`)
      const reserved = kindOfOwn(input.id)
      if (reserved && reserved !== input.kind)
        throw new Error(`"${input.id}" is the name of the ${kinds[reserved].name} server. Choose another name.`)
      return input.id
    }
    const already = existing.find((item) => item.kind === input.kind && same(item.baseURL, input.baseURL))
    if (already) return already.id
    if (!existing.some((item) => item.id === own)) return own
    for (let number = 2; ; number++) if (!existing.some((item) => item.id === `${own}-${number}`)) return `${own}-${number}`
  })()
  const before = existing.find((item) => item.id === id)
  const target = before?.file ?? file(directory)
  write(target, read(target).text, [
    ...(id === own ? [] : [{ path: ["providers", id, "server"], value: input.kind }]),
    { path: ["providers", id, "settings", "baseURL"], value: input.baseURL },
    ...(input.apiKey ? [{ path: ["providers", id, "settings", "apiKey"], value: input.apiKey }] : []),
  ])
  return { id, file: target, replaced: before && !same(before.baseURL, input.baseURL) ? before.baseURL : undefined }
}

/** Takes the provider out of the config. Returns the files it was in. */
export function removeServer(directory: string, id: string) {
  const changed: string[] = []
  for (const item of documents(directory)) {
    if (!Object.hasOwn(record(item.document.providers), id)) continue
    write(item.file, item.text, [{ path: ["providers", id], value: undefined }])
    changed.push(item.file)
  }
  return changed
}

export type Detected = {
  /** Undefined when nothing at the address answered like a model server. */
  readonly kind?: Kind
  /** The address to save: the server's root with `/v1`. */
  readonly baseURL: string
  readonly models: readonly string[]
  /** What happened, in words, when `kind` is undefined. */
  readonly status: string
}

/** `host:port`, `http://host:port` or a full base URL, as a URL. Undefined for text that is none of these. */
export function parseAddress(address: string) {
  const text = address.trim()
  if (!text) return undefined
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`)
    return url.protocol === "http:" || url.protocol === "https:" ? url : undefined
  } catch {
    return undefined
  }
}

async function ask(url: string, apiKey: string | undefined, timeout: number) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeout),
      headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    })
    if (!response.ok) return { status: response.status }
    return { status: response.status, body: record(await response.json().catch(() => undefined)) }
  } catch (error) {
    return { error }
  }
}

function failure(url: string, result: Awaited<ReturnType<typeof ask>>, timeout: number) {
  if ("status" in result) {
    if (result.status === 401 || result.status === 403) return `${url} answered HTTP ${result.status}: the server wants a key (--key)`
    return `${url} answered HTTP ${result.status}`
  }
  const error = result.error
  if (error instanceof Netguard.NetworkPolicyError) return error.message
  const name = error instanceof Error ? error.name : ""
  const code = error instanceof Error ? String((error as { code?: unknown }).code ?? "") : ""
  if (name === "TimeoutError" || name === "AbortError")
    return `${url} did not answer within ${Math.round(timeout / 1000)} seconds (wrong address, or a firewall)`
  if (code === "ConnectionRefused" || code === "ECONNREFUSED")
    return `${url} refused the connection (the server is not running, or the port is wrong)`
  if (code === "ENOTFOUND" || /resolve|getaddrinfo|dns/i.test(String(error))) return `the host name in ${url} could not be resolved`
  return `${url} could not be reached (${error instanceof Error ? error.message : String(error)})`
}

/**
 * Asks the server at `address` what it is. The user typed the address, so its host is allowed for these
 * requests even before it is in the config.
 */
export async function detect(address: string, options: { apiKey?: string; timeout?: number } = {}): Promise<Detected> {
  const url = parseAddress(address)
  if (!url) return { baseURL: address, models: [], status: `"${address}" is not an address. Give one such as http://10.0.0.5:8080` }
  const timeout = options.timeout ?? 4_000
  const root = `${url.origin}${url.pathname.replace(/\/+$/, "").replace(/\/(?:api\/v1|v1|api)$/, "")}`
  const baseURL = `${root}/v1`
  const release = Netguard.permit(url.host)
  try {
    const [openai, lmstudio, ollama, props] = await Promise.all(
      ["/v1/models", "/api/v1/models", "/api/tags", "/props"].map((item) => ask(root + item, options.apiKey, timeout)),
    )
    const list = (value: unknown) => (Array.isArray(value) ? value.map(record) : undefined)
    const ids = (items: Record<string, unknown>[], field: string) =>
      items.flatMap((item) => (typeof item[field] === "string" && item[field] ? [item[field] as string] : []))
    const served = "body" in openai ? list(openai.body?.data) : undefined
    const owners = new Set(served?.map((item) => item.owned_by))
    if (served && owners.has("llamacpp")) return { kind: "llamacpp", baseURL, models: ids(served, "id"), status: "" }
    if (served && owners.has("vllm")) return { kind: "vllm", baseURL, models: ids(served, "id"), status: "" }
    const studio = "body" in lmstudio ? list(lmstudio.body?.models) : undefined
    if (studio && studio.every((item) => typeof item.key === "string"))
      return { kind: "lmstudio", baseURL, models: ids(studio, "key"), status: "" }
    // llama.cpp answers some of Ollama's paths too, so it is ruled out first.
    if (served && "body" in props && props.body?.default_generation_settings !== undefined)
      return { kind: "llamacpp", baseURL, models: ids(served, "id"), status: "" }
    const tags = "body" in ollama ? list(ollama.body?.models) : undefined
    if (tags) return { kind: "ollama", baseURL, models: ids(tags, "model"), status: "" }
    if (served) return { kind: "openai", baseURL, models: ids(served, "id"), status: "" }
    return { baseURL, models: [], status: failure(`${root}/v1/models`, openai, timeout) }
  } finally {
    release()
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Hosts the network policy allows

/** An entry as it is stored: lower case, and a pasted URL cut down to its host and port. */
export function normalizeEntry(text: string) {
  const entry = text.trim().toLowerCase()
  if (!Netguard.parseRule(entry)) return undefined
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(entry)) return entry
  const url = new URL(entry)
  return url.port ? `${url.hostname}:${url.port}` : url.hostname
}

function listOf(document: Record<string, unknown>) {
  const allow = record(document.network).allow
  return Array.isArray(allow) ? allow.filter((item): item is string => typeof item === "string") : []
}

/** The entries of `network.allow` in the user's config. */
export function allowed(directory: string) {
  return documents(directory).flatMap((item) => listOf(item.document))
}

export function allow(directory: string, entries: readonly string[]) {
  const invalid = entries.filter((entry) => !normalizeEntry(entry))
  const wanted = [...new Set(entries.flatMap((entry) => normalizeEntry(entry) ?? []))]
  const present = new Set(allowed(directory).map((entry) => entry.trim().toLowerCase()))
  const added = wanted.filter((entry) => !present.has(entry))
  const target = file(directory)
  if (added.length) {
    const current = read(target)
    write(target, current.text, [{ path: ["network", "allow"], value: [...listOf(current.document), ...added] }])
  }
  return { added, present: wanted.filter((entry) => present.has(entry)), invalid, file: target }
}

export function disallow(directory: string, entries: readonly string[]) {
  const wanted = new Set(entries.map((entry) => normalizeEntry(entry) ?? entry.trim().toLowerCase()))
  const removed = new Set<string>()
  for (const item of documents(directory)) {
    const list = listOf(item.document)
    const kept = list.filter((entry) => !wanted.has(entry.trim().toLowerCase()))
    if (kept.length === list.length) continue
    for (const entry of list) if (wanted.has(entry.trim().toLowerCase())) removed.add(entry.trim().toLowerCase())
    write(item.file, item.text, [{ path: ["network", "allow"], value: kept }])
  }
  return { removed: [...removed], missing: [...wanted].filter((entry) => !removed.has(entry)), file: file(directory) }
}

// ---------------------------------------------------------------------------------------------------------------
// Projects whose own plugins and programs may run

function trustedOf(document: Record<string, unknown>) {
  const list = document.trusted_projects
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []
}

/** The entries of `trusted_projects` in the user's config. A file that cannot be read trusts nothing. */
export function trusted(directory: string) {
  return names.flatMap((name) => {
    const target = path.join(directory, name)
    try {
      return existsSync(target) ? trustedOf(read(target).document) : []
    } catch {
      return []
    }
  })
}

export function trust(directory: string, folder: string) {
  const entry = path.resolve(folder)
  if (!existsSync(entry) || !statSync(entry).isDirectory()) throw new Error(`${entry} is not a folder.`)
  const target = file(directory)
  if (ProjectTrust.trusts(trusted(directory), entry)) return { entry, added: false, file: target }
  const current = read(target)
  write(target, current.text, [{ path: ["trusted_projects"], value: [...trustedOf(current.document), entry] }])
  return { entry, added: true, file: target }
}

/** Takes the folder off the list. `by` names entries that still cover it. */
export function distrust(directory: string, folder: string) {
  const entry = path.resolve(folder)
  const removed: string[] = []
  for (const item of documents(directory)) {
    const list = trustedOf(item.document)
    const kept = list.filter((value) => ProjectTrust.resolve(value) !== entry)
    if (kept.length === list.length) continue
    write(item.file, item.text, [{ path: ["trusted_projects"], value: kept }])
    removed.push(item.file)
  }
  return { entry, removed: removed.length > 0, by: trusted(directory).filter((value) => ProjectTrust.trusts([value], entry)) }
}

const settings = {
  plugins: "plugins",
  plugin: "plugins",
  mcp: "MCP servers",
  formatter: "formatters",
  lsp: "language servers",
  shell: "a shell",
  identities: "sign-in commands",
} as const

/** What the project at `cwd` would start if it were trusted, in words, or undefined when there is nothing to say. */
export function untrustedNotice(directory: string, cwd: string) {
  const list = trusted(directory)
  const found = new Set<string>()
  const own = path.resolve(directory)
  for (let folder = path.resolve(cwd); ; folder = path.dirname(folder)) {
    if (folder !== own && !ProjectTrust.trusts(list, folder)) {
      const nested = path.join(folder, ".opencode")
      for (const name of ["plugin", "plugins"])
        try {
          if (readdirSync(path.join(nested, name)).length) found.add("plugins")
        } catch {}
      for (const target of [folder, nested].flatMap((item) => names.map((name) => path.join(item, name))))
        try {
          const document = record(parse(readFileSync(target, "utf8"), [], { allowTrailingComma: true }))
          for (const [key, label] of Object.entries(settings)) if (document[key]) found.add(label)
          for (const provider of Object.values(record(document.providers)))
            if (record(provider).package !== undefined) found.add("provider packages")
        } catch {}
    }
    if (path.dirname(folder) === folder) break
  }
  if (found.size === 0) return undefined
  return `This project sets ${[...found].join(", ")}. They can run programs and were not loaded. If you trust the project, run: hayboat trust add`
}

export * as UserConfig from "./user-config"
