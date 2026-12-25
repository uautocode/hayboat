import { Config } from "@opencode/core/config"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { LlamaCppPlugin, make } from "@opencode/core/plugin/provider/llamacpp"
import { Provider } from "@opencode/core/provider"
import { describe, expect } from "bun:test"
import { Duration, Effect, Layer } from "effect"
import { eventually } from "../lib/eventually"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(Layer.merge(PluginTestLayer, Config.testLayer()))

const addPlugin = Effect.fn(function* (origin: string, interval: Duration.Input = "1 hour") {
  const plugin = yield* Plugin.Service
  const host = yield* PluginHost.make(plugin, "test")
  yield* make(origin, interval).effect(host)
})

// The shape `llama-server` answers `/v1/models` with.
const remoteModel = (id: string, n_ctx: number, owned_by = "llamacpp") => ({
  id,
  object: "model",
  created: 1,
  owned_by,
  meta: { vocab_type: 2, n_vocab: 151_936, n_ctx, n_ctx_train: 262_144 },
})

const serve = (routes: Record<string, () => Response>) =>
  Bun.serve({
    port: 0,
    fetch: (request) => routes[new URL(request.url).pathname]?.() ?? new Response(null, { status: 404 }),
  })

const providerID = Provider.ID.make("llamacpp")

describe("LlamaCppPlugin", () => {
  it.live("reads the model, its slot context and tool support from the server", () =>
    Effect.acquireUseRelease(
      Effect.sync(() =>
        serve({
          "/health": () => Response.json({ status: "ok" }),
          "/v1/models": () => Response.json({ object: "list", data: [remoteModel("qwen3-coder", 131_072)] }),
          "/props": () =>
            Response.json({
              default_generation_settings: { n_ctx: 65_536 },
              total_slots: 2,
              modalities: { vision: false },
              chat_template_caps: { supports_tools: true },
            }),
        }),
      ),
      (server) =>
        Effect.gen(function* () {
          const providers = yield* Provider.Service
          const models = yield* Model.Service
          expect(LlamaCppPlugin.id).toBe("opencode.provider.llamacpp")
          expect(ProviderPlugins.map((item) => item.id)).toContain("opencode.provider.llamacpp")
          yield* addPlugin(server.url.origin)
          const model = yield* eventually(
            models.get(providerID, Model.ID.make("qwen3-coder")),
            (item) => item !== undefined,
          )
          expect(yield* providers.get(providerID)).toEqual({
            id: providerID,
            name: "llama.cpp",
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: `${server.url.origin}/v1`, provider: "llamacpp", apiKey: "" },
            activation: "enabled",
          })
          expect(model).toMatchObject({
            modelID: "qwen3-coder",
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            limit: { context: 65_536 },
          })
        }),
      (server) => Effect.promise(() => server.stop(true)),
    ),
  )

  it.live("falls back to the model list when /props is turned off", () =>
    Effect.acquireUseRelease(
      Effect.sync(() =>
        serve({
          "/health": () => Response.json({ status: "ok" }),
          "/v1/models": () => Response.json({ object: "list", data: [remoteModel("qwen3-coder", 32_768)] }),
        }),
      ),
      (server) =>
        Effect.gen(function* () {
          const models = yield* Model.Service
          yield* addPlugin(server.url.origin)
          const model = yield* eventually(
            models.get(providerID, Model.ID.make("qwen3-coder")),
            (item) => item !== undefined,
          )
          expect(model).toMatchObject({
            capabilities: { tools: false, input: ["text"], output: ["text"] },
            limit: { context: 32_768 },
          })
        }),
      (server) => Effect.promise(() => server.stop(true)),
    ),
  )

  it.live("ignores a server that is not llama.cpp", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const state = { models: 0 }
        return {
          state,
          server: serve({
            "/health": () => new Response(),
            "/v1/models": () => {
              state.models++
              return Response.json({ object: "list", data: [remoteModel("other-model", 4096, "vllm")] })
            },
          }),
        }
      }),
      ({ state, server }) =>
        Effect.gen(function* () {
          const providers = yield* Provider.Service
          yield* addPlugin(server.url.origin, "5 millis")
          yield* eventually(
            Effect.sync(() => state.models),
            (count) => count > 1,
          )
          expect(yield* providers.get(providerID)).toBeUndefined()
        }),
      ({ server }) => Effect.promise(() => server.stop(true)),
    ),
  )
})
