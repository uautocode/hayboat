// hayboat: model servers the user names with `providers.<id>.server`, and the generic OpenAI-compatible kind.
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { make as makeOpenAI } from "@opencode/core/plugin/provider/openai-server"
import { declared, ServersPlugin } from "@opencode/core/plugin/provider/servers"
import { Provider } from "@opencode/core/provider"
import { Document, Event, Info } from "@opencode/schema/config"
import { describe, expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { eventually } from "../lib/eventually"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(Layer.merge(PluginTestLayer, Config.testLayer()))
const decode = Schema.decodeUnknownSync(Info)
const document = (providers: Record<string, unknown>) => new Document({ type: "document", info: decode({ providers }) })

const host = Effect.gen(function* () {
  return yield* PluginHost.make(yield* Plugin.Service, "test")
})

const serve = (routes: Record<string, () => Response>) =>
  Bun.serve({
    port: 0,
    fetch: (request) => routes[new URL(request.url).pathname]?.() ?? new Response(null, { status: 404 }),
  })

const llama = (id: string) =>
  serve({
    "/health": () => Response.json({ status: "ok" }),
    "/v1/models": () => Response.json({ data: [{ id, owned_by: "llamacpp", meta: { n_ctx: 16_384 } }] }),
    "/props": () =>
      Response.json({ default_generation_settings: { n_ctx: 8_192 }, chat_template_caps: { supports_tools: true } }),
  })

const stop = (...servers: { stop: (force: boolean) => Promise<void> }[]) =>
  Effect.promise(() => Promise.all(servers.map((server) => server.stop(true))))

describe("ServersPlugin", () => {
  it.effect("is a built-in plugin, with the generic kind", () =>
    Effect.sync(() => {
      const ids = ProviderPlugins.map((item) => item.id)
      expect(ids).toContain("hayboat.provider.servers")
      expect(ids).toContain("hayboat.provider.openai-server")
    }),
  )

  it.effect("reads which providers the config gives to a kind", () =>
    Effect.sync(() => {
      const found = declared([
        document({
          coder: { server: "llamacpp", settings: { baseURL: "http://a/v1" } },
          // A kind's own provider needs no `server`, and is not ours when it has one.
          ollama: { server: "ollama", settings: { baseURL: "http://b/v1" } },
          plain: { settings: { baseURL: "http://c/v1" } },
        }),
        document({ coder: { name: "Coder" }, chat: { server: "openai" } }),
      ])
      expect([...found]).toEqual([
        ["coder", { kind: "llamacpp", name: undefined }],
        ["chat", { kind: "openai", name: undefined }],
      ])
    }),
  )

  it.live("fills two llama.cpp servers under the names the user gave them", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => ({ first: llama("qwen3-coder"), second: llama("gemma") })),
      ({ first, second }) =>
        Effect.gen(function* () {
          const config = yield* Config.Test
          const providers = yield* Provider.Service
          const models = yield* Model.Service
          yield* config.setEntries([
            document({
              coder: { server: "llamacpp", settings: { baseURL: `${first.url.origin}/v1` } },
              chat: { server: "llamacpp", name: "Chat box", settings: { baseURL: `${second.url.origin}/v1` } },
            }),
          ])
          yield* ServersPlugin.effect(yield* host)
          const coder = yield* eventually(
            models.get(Provider.ID.make("coder"), Model.ID.make("qwen3-coder")),
            (item) => item !== undefined,
          )
          yield* eventually(models.get(Provider.ID.make("chat"), Model.ID.make("gemma")), (item) => item !== undefined)
          expect(coder).toMatchObject({ capabilities: { tools: true }, limit: { context: 8_192 } })
          expect(yield* providers.get(Provider.ID.make("coder"))).toMatchObject({
            name: "llama.cpp (coder)",
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: `${first.url.origin}/v1`, provider: "coder" },
          })
          expect((yield* providers.get(Provider.ID.make("chat")))?.name).toBe("Chat box")
          // Each server's model belongs to its own provider only.
          expect(yield* models.get(Provider.ID.make("coder"), Model.ID.make("gemma"))).toBeUndefined()
        }),
      ({ first, second }) => stop(first, second),
    ),
  )

  it.live("picks up a server added to the config while it runs, and drops one that is removed", () =>
    Effect.acquireUseRelease(
      Effect.sync(() =>
        serve({ "/v1/models": () => Response.json({ object: "list", data: [{ id: "any-model" }, { id: "" }] }) }),
      ),
      (server) =>
        Effect.gen(function* () {
          const config = yield* Config.Test
          const bus = yield* Bus.Service
          const models = yield* Model.Service
          const id = Provider.ID.make("gateway")
          yield* ServersPlugin.effect(yield* host)
          expect(yield* models.get(id, Model.ID.make("any-model"))).toBeUndefined()

          yield* config.setEntries([document({ gateway: { server: "openai", settings: { baseURL: `${server.url.origin}/v1` } } })])
          yield* bus.publish(Event.Updated, {})
          const model = yield* eventually(models.get(id, Model.ID.make("any-model")), (item) => item !== undefined)
          // A plain OpenAI-compatible server says nothing about tools; a code agent needs them, so they are assumed.
          expect(model).toMatchObject({ capabilities: { tools: true } })

          yield* config.setEntries([])
          yield* bus.publish(Event.Updated, {})
          yield* eventually(models.get(id, Model.ID.make("any-model")), (item) => item === undefined)
        }),
      (server) => stop(server),
    ),
  )
})

describe("OpenAIServerPlugin", () => {
  it.live("asks no address until one is configured", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const state = { calls: 0 }
        return {
          state,
          server: serve({
            "/v1/models": () => {
              state.calls++
              return Response.json({ data: [{ id: "served", max_model_len: 4_096 }] })
            },
          }),
        }
      }),
      ({ state, server }) =>
        Effect.gen(function* () {
          const config = yield* Config.Test
          const bus = yield* Bus.Service
          const models = yield* Model.Service
          yield* makeOpenAI().effect(yield* host)
          expect(state.calls).toBe(0)
          yield* config.setEntries([document({ "openai-server": { settings: { baseURL: `${server.url.origin}/v1` } } })])
          yield* bus.publish(Event.Updated, {})
          const model = yield* eventually(
            models.get(Provider.ID.make("openai-server"), Model.ID.make("served")),
            (item) => item !== undefined,
          )
          expect(model).toMatchObject({ limit: { context: 4_096 } })
        }),
      ({ server }) => stop(server),
    ),
  )
})
