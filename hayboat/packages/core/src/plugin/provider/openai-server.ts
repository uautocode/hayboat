/**
 * hayboat: any server that speaks the OpenAI chat API and is none of the kinds above, such as a LiteLLM or
 * llama-swap proxy, text-generation-inference, SGLang or an MLX server.
 *
 * Such a server says which models it has and little else, so tool calling is assumed (a code agent is of no use
 * without it) and the context size is left to `providers.<id>.models.<model>.limit.context` in the config.
 * It has no default address: it is asked only where the config points.
 */
import { Effect, Schema } from "effect"
import { createLocalProviderPlugin } from "./local.js"

const RemoteModel = Schema.Struct({
  id: Schema.String,
  // What some servers add. Each is used when present.
  max_model_len: Schema.NullOr(Schema.Int).pipe(Schema.optional),
  context_length: Schema.NullOr(Schema.Int).pipe(Schema.optional),
  context_window: Schema.NullOr(Schema.Int).pipe(Schema.optional),
})

const Response = Schema.Struct({ data: Schema.Array(RemoteModel) })

export const make = createLocalProviderPlugin({
  id: "hayboat.provider.openai-server",
  providerID: "openai-server",
  name: "OpenAI-compatible server",
  discover: (client) =>
    client.getJson("/v1/models", Response).pipe(
      Effect.map((response) =>
        response.data.filter((model) => model.id.length > 0).toSorted((a, b) => a.id.localeCompare(b.id)),
      ),
    ),
  model: (item) => ({
    id: item.id,
    tools: true,
    context: item.max_model_len ?? item.context_length ?? item.context_window,
  }),
})

export const OpenAIServerPlugin = make()
