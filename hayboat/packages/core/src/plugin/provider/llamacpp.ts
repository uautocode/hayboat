import { Effect, Schema } from "effect"
import { createLocalProviderPlugin } from "./local.js"

const providerID = "llamacpp"

const RemoteModel = Schema.Struct({
  id: Schema.String,
  owned_by: Schema.String,
  meta: Schema.NullOr(Schema.Struct({ n_ctx: Schema.Int.pipe(Schema.optional) })).pipe(Schema.optional),
})

const Response = Schema.Struct({ data: Schema.Array(RemoteModel) })

// `/props` describes the one model a plain `llama-server` has loaded. It can be turned off, and a router serving
// several models answers for none of them, so it only refines what `/v1/models` reports.
const Props = Schema.Struct({
  default_generation_settings: Schema.Struct({ n_ctx: Schema.Int.pipe(Schema.optional) }).pipe(Schema.optional),
  modalities: Schema.Struct({ vision: Schema.Boolean.pipe(Schema.optional) }).pipe(Schema.optional),
  chat_template_caps: Schema.Struct({ supports_tools: Schema.Boolean.pipe(Schema.optional) }).pipe(Schema.optional),
})

type Discovered = typeof RemoteModel.Type & { props?: typeof Props.Type }

export const make = createLocalProviderPlugin<Discovered>({
  id: "opencode.provider.llamacpp",
  providerID,
  name: "llama.cpp",
  origin: "http://127.0.0.1:8080",
  discover: (client) =>
    Effect.gen(function* () {
      yield* client.get("/health")
      const response = yield* client.getJson("/v1/models", Response)
      const models = response.data
        .filter((model) => model.owned_by === providerID && model.id.length > 0)
        .toSorted((a, b) => a.id.localeCompare(b.id))
      if (models.length !== 1) return models
      const props = yield* client.getJson("/props", Props).pipe(Effect.catch(() => Effect.succeed(undefined)))
      return [{ ...models[0], props }]
    }),
  model: (item) => ({
    id: item.id,
    // The slot's context is what a request can use; the model's own is split between slots.
    context: item.props?.default_generation_settings?.n_ctx ?? item.meta?.n_ctx,
    tools: item.props?.chat_template_caps?.supports_tools,
    vision: item.props?.modalities?.vision,
  }),
})

export const LlamaCppPlugin = make()
