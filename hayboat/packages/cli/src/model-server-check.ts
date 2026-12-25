/**
 * hayboat: says why no model was found.
 *
 * The server reports only that no model is available. The usual causes are outside it: the model server is not
 * running, its address is wrong, or the network policy refuses it. This reads the provider addresses from the
 * user's config, asks each for its model list, and turns the answers into lines the user can act on.
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { parse } from "jsonc-parser"
import { Netguard } from "./netguard"

export type Finding = { readonly address: string; readonly from: string; readonly status: string; readonly ok: boolean }

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** Provider addresses named in the user's config files, with where each was found. */
export function configured(directory: string) {
  const found: { address: string; from: string }[] = []
  for (const name of ["opencode.json", "opencode.jsonc"]) {
    const file = path.join(directory, name)
    try {
      for (const [id, provider] of Object.entries(record(record(parse(readFileSync(file, "utf8"))).providers))) {
        const baseURL = record(record(provider).settings).baseURL
        if (typeof baseURL === "string" && baseURL) found.push({ address: baseURL, from: `providers.${id} in ${file}` })
      }
    } catch {}
  }
  return found
}

/** One request to the address's model list, described in plain words. */
export async function probe(address: string, timeout = 4_000): Promise<{ status: string; ok: boolean }> {
  const url = `${address.replace(/\/+$/, "")}/models`
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeout) })
    if (!response.ok) return { status: `answered HTTP ${response.status} for ${url}`, ok: false }
    const body: unknown = await response.json().catch(() => undefined)
    const models = record(body).data
    if (!Array.isArray(models)) return { status: `answered, but not with a model list (is this a model server?)`, ok: false }
    if (models.length === 0) return { status: "is running but has no model loaded", ok: false }
    return { status: `is running with ${models.length} model${models.length === 1 ? "" : "s"}`, ok: true }
  } catch (error) {
    if (error instanceof Netguard.NetworkPolicyError) return { status: "refused by hayboat's network policy", ok: false }
    const name = error instanceof Error ? error.name : ""
    const code = error instanceof Error ? String((error as { code?: unknown }).code ?? "") : ""
    if (name === "TimeoutError" || name === "AbortError")
      return { status: `did not answer within ${Math.round(timeout / 1000)} seconds (wrong address, or a firewall)`, ok: false }
    if (code === "ConnectionRefused" || code === "ECONNREFUSED")
      return { status: "refused the connection (the server is not running, or the port is wrong)", ok: false }
    if (code === "ENOTFOUND" || /resolve|getaddrinfo|dns/i.test(String(error)))
      return { status: "host name could not be resolved", ok: false }
    return { status: `could not be reached (${error instanceof Error ? error.message : String(error)})`, ok: false }
  }
}

export async function findings(app: string): Promise<Finding[]> {
  const addresses = configured(Netguard.configDirectory(app))
  return Promise.all(addresses.map(async (item) => ({ ...item, ...(await probe(item.address)) })))
}

/** The lines to show under a "no model" error. */
export function explain(found: readonly Finding[], configFile: string): string[] {
  if (found.length === 0)
    return [
      `No model server is set in ${configFile}.`,
      "Add one with:  hayboat models add http://HOST:PORT   (llama.cpp, Ollama, LM Studio, vLLM or any OpenAI-compatible server)",
      "A server on this machine at a default address (llama.cpp 8080, Ollama 11434, LM Studio 1234, vLLM 8000) is also found, when it is running as hayboat starts.",
    ]
  const lines = found.map((item) => `${item.address} ${item.status}  [${item.from}]`)
  if (found.every((item) => item.ok))
    return [...lines, "The server answers now. hayboat asks a configured address again every 30 seconds; run the command again in a moment."]
  return [...lines, "Start the model server, or correct its address with: hayboat models add http://HOST:PORT"]
}

export async function report(app: string) {
  const directory = Netguard.configDirectory(app)
  return explain(await findings(app), path.join(directory, "opencode.jsonc"))
}

export * as ModelServerCheck from "./model-server-check"
