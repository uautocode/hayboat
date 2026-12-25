/**
 * hayboat: model servers the user names.
 *
 * Each kind of server has a provider of its own name (`llamacpp`, `ollama`, `lmstudio`, `vllm`, `openai-server`),
 * which covers one address per kind. A second server of a kind, or a server under a name the user prefers, is a
 * provider with `server` set:
 *
 *   "providers": { "coder": { "server": "llamacpp", "settings": { "baseURL": "http://10.0.0.5:8080/v1" } } }
 *
 * This plugin starts one run of the kind's discovery for every such provider, and for those added while it runs.
 * A run is never stopped: one whose provider was removed or given to another kind finds nothing configured and
 * stays quiet.
 */
import { define } from "@opencode/plugin/effect/plugin"
import type { Document, Entry } from "@opencode/schema/config"
import { ConfigProvider } from "@opencode/schema/config/provider"
import { Effect, Scope, Stream } from "effect"
import { Config } from "../../config.js"
import type { PluginInternal } from "../internal.js"
import { make as llamacpp } from "./llamacpp.js"
import { make as lmstudio } from "./lmstudio.js"
import type { LocalProviderRunner } from "./local.js"
import { make as ollama } from "./ollama.js"
import { make as openai } from "./openai-server.js"
import { make as vllm } from "./vllm.js"

const kinds: Record<ConfigProvider.ServerKind, { readonly own: string; readonly name: string; readonly run: LocalProviderRunner }> = {
  llamacpp: { own: "llamacpp", name: "llama.cpp", run: llamacpp.run },
  ollama: { own: "ollama", name: "Ollama", run: ollama.run },
  lmstudio: { own: "lmstudio", name: "LM Studio", run: lmstudio.run },
  vllm: { own: "vllm", name: "vLLM", run: vllm.run },
  openai: { own: "openai-server", name: "OpenAI-compatible server", run: openai.run },
}

const own = new Set(Object.values(kinds).map((kind) => kind.own))

/** The providers the config gives to a kind of server, apart from each kind's own. The last document to say wins. */
export function declared(entries: readonly Entry[]) {
  const found = new Map<string, { kind: ConfigProvider.ServerKind; name?: string }>()
  for (const entry of entries.filter((entry): entry is Document => entry.type === "document")) {
    for (const [id, provider] of Object.entries(entry.info.providers ?? {})) {
      if (own.has(id) || provider.server === undefined) continue
      found.set(id, { kind: provider.server, name: provider.name ?? found.get(id)?.name })
    }
  }
  return found
}

export const ServersPlugin = define({
  id: "hayboat.provider.servers",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const scope = yield* Effect.scope
    const started = new Set<string>()
    const sync = Effect.fn("ServersPlugin.sync")(function* () {
      for (const [id, item] of declared(yield* config.entries())) {
        const key = `${item.kind}\n${id}`
        if (started.has(key)) continue
        started.add(key)
        const kind = kinds[item.kind]
        yield* kind
          .run(ctx, {
            providerID: id,
            name: item.name ?? `${kind.name} (${id})`,
            enabled: (entries) => declared(entries).get(id)?.kind === item.kind,
          })
          .pipe(Scope.provide(scope))
      }
    })
    yield* sync()
    yield* ctx.event
      .subscribe({ types: ["config.updated"] })
      .pipe(Stream.runForEach(sync), Effect.forkScoped({ startImmediately: true }))
  }),
} satisfies PluginInternal.InternalPlugin)
