export * as Generate from "./generate.js"

import {
  ai,
  AI,
  AIError,
  type LLMRequest,
  Media,
  Message,
  type StreamOptions,
  SystemPart,
} from "@opencode/ai/effect"
import type {
  DecisionRequest,
  DecisionResult,
} from "@opencode/schema/generate"
import { Money } from "@opencode/schema/money"
import { SessionID } from "@opencode/schema/session-id"
import { absurd, Context, Effect, Layer, Schema } from "effect"
import type { JsonSchema } from "effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { App } from "./app.js"
import { aiClient } from "./effect/app-node-platform.js"
import { Integration } from "./integration.js"
import { ModelResolver } from "./model-resolver.js"
import { Model } from "./model.js"
import { ModelRetry } from "./model-retry.js"

export interface TextInput {
  readonly prompt: string
  readonly model?: Model.Ref
}

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("Generate.UnavailableError", {
  message: Schema.String,
  service: Schema.optional(Schema.String),
}) {}

export class ModelNotFoundError extends Schema.TaggedError<ModelNotFoundError>()("Generate.ModelNotFoundError", {
  providerID: Schema.String,
  modelID: Schema.String,
  message: Schema.String,
}) {}

/** The model exists but cannot serve this request, such as a chat model asked for images. */
export class UnsupportedModelError extends Schema.TaggedError<UnsupportedModelError>()(
  "Generate.UnsupportedModelError",
  {
    providerID: Schema.String,
    modelID: Schema.String,
    capability: Schema.String,
    message: Schema.String,
  },
) {}

export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>()("Generate.InvalidRequestError", {
  message: Schema.String,
  field: Schema.optional(Schema.String),
}) {}

export const ProviderFailure = Schema.Literals([
  "authentication",
  "rate_limit",
  "content_filter",
  "invalid_request",
  "overloaded",
  "provider",
])

/** The provider rejected or failed the request after it was sent. */
export class ProviderRequestError extends Schema.TaggedError<ProviderRequestError>()("Generate.ProviderRequestError", {
  providerID: Schema.String,
  reason: ProviderFailure,
  message: Schema.String,
  status: Schema.optional(Schema.Int),
  retryAfterMs: Schema.optional(Schema.Int),
}) {}

export type Error =
  | ModelNotFoundError
  | UnsupportedModelError
  | InvalidRequestError
  | ProviderRequestError
  | UnavailableError

export interface Interface {
  readonly text: (input: TextInput) => Effect.Effect<string, Error>
  readonly decisions: (input: DecisionRequest) => Effect.Effect<DecisionResult, Error>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Generate") {}

const OUTPUT_TOOL = "respond"

/** Stateless text generation shared by generate.text and Code Mode llm(). */
export const text = Effect.fn("Generate.text")(function* (
  llm: AI.Interface,
  model: ModelResolver.Resolved,
  input: {
    readonly prompt: string
    readonly system?: string
    readonly output?: JsonSchema.JsonSchema
    readonly prepare?: (base: LLMRequest) => Effect.Effect<{ request: LLMRequest; options: StreamOptions }>
  },
) {
  const base = ai.request({
    model: model.model,
    prompt: input.prompt,
    system: input.system,
    // Gateways require session attribution even for a stateless call; no Session is stored.
    http: { headers: { "x-opencode-session": SessionID.create() }, fetch: model.fetch },
    tools:
      input.output === undefined
        ? []
        : [
            {
              type: "tool",
              name: OUTPUT_TOOL,
              description: "Return your answer by calling this tool.",
              inputSchema: input.output,
            },
          ],
    toolChoice: input.output === undefined ? undefined : { type: "tool", name: OUTPUT_TOOL },
  })
  const prepared = input.prepare ? yield* input.prepare(base) : { request: base, options: {} }
  const send = (request: LLMRequest) => llm.generate(request, prepared.options).pipe(ModelRetry.retryOneShot)
  const response = yield* send(prepared.request).pipe(
    // Some providers reject named tool_choice (#45953). Offer just the output tool and ask for it explicitly.
    Effect.catchIf(
      (error) => input.output !== undefined && isToolChoiceRejected(error),
      () =>
        send({
          ...prepared.request,
          toolChoice: { type: "auto" },
          system: [
            ...prepared.request.system,
            SystemPart.make(`Return your answer by calling the \`${OUTPUT_TOOL}\` tool.`),
          ],
        }),
    ),
  )
  const call = Message.toolCalls(response.message).find((item) => item.name === OUTPUT_TOOL)
  return { text: Message.text(response.message), output: call?.input, usage: response.usage }
})

const isToolChoiceRejected = (error: AIError) => {
  if (error.reason._tag === "Unsupported") return true
  if (error.reason._tag !== "InvalidRequest") return false
  if (error.reason.parameter === "tool_choice" || error.reason.parameter === "toolChoice") return true
  return /tool[_ ]?choice/i.test(`${error.reason.message}\n${error.reason.body ?? ""}`)
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const app = yield* App.Service
    const llm = yield* AI.Service
    const resolver = yield* ModelResolver.Service
    const models = yield* Model.Service

    const runText = Effect.fn("Generate.runText")(function* (input: TextInput) {
      const resolved = yield* resolver
        .resolve(input.model)
        .pipe(Effect.mapError((error) => resolutionError(input.model, "chat", error)))
      if (!resolved && input.model) return yield* missing(input.model, "chat")
      if (!resolved)
        return yield* new UnavailableError({ message: "No model specified and no supported model is available" })
      const response = yield* text(llm, resolved, input).pipe(
        Effect.mapError((error) => providerError(resolved.ref, error)),
      )
      return response.text
    })

    // A ref no model of this type has: another type's model (422) or no model at all (404).
    const missing = Effect.fnUntraced(function* (ref: Model.Ref, type: Model.Type) {
      const other = (yield* models.available(["chat", "image", "video", "decision", "transcription", "speech"])).find(
        (model) => model.providerID === ref.providerID && model.id === ref.id,
      )
      if (other)
        return yield* new UnsupportedModelError({
          providerID: ref.providerID,
          modelID: ref.id,
          capability: type,
          message: `${ref.providerID}/${ref.id} is a ${other.type ?? "chat"} model, not a ${type} model`,
        })
      return yield* new ModelNotFoundError({
        providerID: ref.providerID,
        modelID: ref.id,
        message: `Model not found: ${ref.providerID}/${ref.id}`,
      })
    })

    const decisions = Effect.fn("Generate.decisions")(function* (input: DecisionRequest) {
      const model = yield* resolver
        .resolveDecision(input.model)
        .pipe(Effect.mapError((error) => resolutionError(input.model, "decision", error)))
      if (!model) return yield* missing(input.model, "decision")
      const response = yield* ai.decision
        .generate({
          model,
          input: input.input.map((part) =>
            part.type === "file"
              ? { type: "media" as const, media: Media.base64(part.data, part.mime), filename: part.name }
              : part,
          ),
          questions: input.questions,
          http: { headers: { "User-Agent": App.useragent(app) } },
        })
        .pipe(
          Effect.provideService(AI.Service, llm),
          ModelRetry.retryOneShot,
          Effect.mapError((error) => providerError(input.model, error)),
        )
      const usage = response.usage
      return {
        answers: response.answers,
        ...(usage?.cost?.source === "provider" ? { cost: Money.USD.make(usage.cost.usd) } : {}),
        ...(usage?.inputTokens === undefined && usage?.outputTokens === undefined
          ? {}
          : { tokens: { input: usage.inputTokens, output: usage.outputTokens } }),
        ...(response.native ? { native: plainJson(response.native) } : {}),
      } satisfies DecisionResult
    })

    const credentials = <A, E, R>(effect: Effect.Effect<A, E | Integration.AuthorizationError, R>) =>
      effect.pipe(
        Effect.catchTag(
          "Integration.Authorization",
          () => new UnavailableError({ message: "Generation credentials are unavailable" }),
        ),
      )

    return Service.of({
      text: (input) => credentials(runText(input)),
      decisions: (input) => credentials(decisions(input)),
    })
  }),
)

// Provider metadata may hold undefined fields, which the JSON response schema rejects.
function plainJson(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value))
}

function resolutionError(ref: Model.Ref | undefined, type: Model.Type, error: ModelResolver.Error) {
  if (error._tag === "Integration.Authorization") return error
  if (!ref) return new UnavailableError({ message: error.message, service: error.providerID })
  switch (error._tag) {
    case "SessionRunnerModel.VariantUnavailableError":
      return new InvalidRequestError({ message: error.message, field: "model.variant" })
    case "SessionRunnerModel.UnsupportedPackageError":
      return new UnsupportedModelError({
        providerID: ref.providerID,
        modelID: ref.id,
        capability: type,
        message: `${ref.providerID}/${ref.id} has no ${type} API opencode can call (package ${error.package})`,
      })
    case "SessionRunnerModel.ModelConfigurationError":
    case "SessionRunnerModel.ModelInitializationError":
    case "SessionRunnerModel.UnresolvedProviderVariablesError":
    case "SessionRunnerModel.UnsupportedCompactionError":
      return new InvalidRequestError({ message: error.message, field: "model" })
    default:
      return absurd<never>(error)
  }
}

const providerFailure = {
  InvalidRequest: "invalid_request",
  ContextOverflow: "invalid_request",
  PayloadTooLarge: "invalid_request",
  MediaLimit: "invalid_request",
  InvalidReasoning: "invalid_request",
  Authentication: "authentication",
  RateLimit: "rate_limit",
  QuotaExceeded: "rate_limit",
  ContentFilter: "content_filter",
  Provider: "provider",
  Network: "provider",
  InvalidOutput: "provider",
  Timeout: "provider",
  // `runText` calls `generate`, not `ai.text`, so it never sees these.
  Incomplete: "provider",
  JobIncomplete: "provider",
} satisfies Record<
  Exclude<AIError["reason"]["_tag"], "Unsupported" | "ProviderConfiguration">,
  typeof ProviderFailure.Type
>

function providerError(ref: Model.Ref, error: AIError) {
  const reason = error.reason
  const failure =
    reason._tag === "Unsupported" || reason._tag === "ProviderConfiguration" ? undefined : providerFailure[reason._tag]
  // A request rejected before it was sent is the caller's mistake, not the provider's.
  if (failure === undefined || (failure === "invalid_request" && reason.http === undefined))
    return new InvalidRequestError({ message: reason.message })
  const status = reason.http?.status
  const retryAfterMs = error.retryAfterMs
  return new ProviderRequestError({
    providerID: ref.providerID,
    reason: reason._tag === "Provider" && (status === 503 || status === 529) ? "overloaded" : failure,
    message: reason.message,
    ...(status === undefined ? {} : { status }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  })
}

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [App.node, ModelResolver.node, Model.node, aiClient],
})
