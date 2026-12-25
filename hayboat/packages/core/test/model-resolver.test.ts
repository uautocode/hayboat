import { describe, expect } from "bun:test"
import { AI, ai, type LanguageModel, Message } from "@opencode/ai/effect"
import { ChatCompletions } from "@opencode/ai/apis"
import { compileRequest } from "@opencode/ai/testing"
import { ConfigProvider, Effect, Exit, Layer } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { createOpenAICompatible } from "@ai-sdk/openai-compatible"
import { AISDKNative } from "@opencode/core/aisdk-native"
import { Credential } from "@opencode/core/credential"
import { Identity } from "@opencode/core/identity"
import { Integration } from "@opencode/core/integration"
import { Compatibility, ID, Info, Model, VariantID } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { ModelResolver } from "@opencode/core/model-resolver"
import { AISDK } from "@opencode/core/aisdk"
import { Npm } from "@opencode/util/npm"
import { withEnv } from "./fixture/env"
import { it } from "./lib/effect"
import { languageModel } from "../../ai/test/lib/model"

// The request a model sends, captured before it leaves; fails when the request fails before it is sent.
const sent = Effect.fnUntraced(function* (model: LanguageModel) {
  const requests: Array<HttpClientRequest.HttpClientRequest> = []
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => requests.push(request)).pipe(Effect.andThen(Effect.die("captured"))),
    ),
  )
  const exit = yield* ai
    .generate({ model, prompt: "Hello" })
    .pipe(Effect.provide(AI.layer.pipe(Layer.provide(http))), Effect.exit)
  const request = requests[0]
  if (request !== undefined) return request
  return yield* Exit.isFailure(exit) ? Effect.failCause(exit.cause) : Effect.die("no request was sent")
})

interface RequestOptions {
  readonly providerID?: Provider.ID
  readonly canonical?: Provider.ID
  readonly modelID?: string
  readonly family?: string
  readonly compatibility?: Compatibility
  readonly settings?: Info["settings"]
  readonly headers?: Info["headers"]
  readonly body?: Info["body"]
  readonly variants?: Info["variants"]
  readonly limit?: Info["limit"]
  readonly freeform?: Info["capabilities"]["freeform"]
  readonly temperature?: boolean
}

function model(packageName: string | undefined, options: RequestOptions = {}) {
  const info: Model.MutableInfo = {
    id: ID.make("test-model"),
    modelID: ID.make(options.modelID ?? "api-test-model"),
    providerID: options.providerID ?? Provider.ID.make("test-provider"),
    canonical: options.canonical,
    family: options.family === undefined ? undefined : Model.Family.make(options.family),
    name: "Test model",
    compatibility: options.compatibility,
    package: packageName,
    settings: options.settings ?? {},
    headers: options.headers ?? { "x-test": "header" },
    body: options.body ?? { custom_extension: { enabled: true } },
    capabilities: {
      tools: true,
      input: ["text"],
      output: ["text"],
      freeform: options.freeform?.slice(),
      temperature: options.temperature,
    },
    variants: structuredClone(options.variants ?? []) as Model.MutableInfo["variants"],
    time: { released: 0 },
    cost: [],
    status: "active",
    enabled: true,
    limit: options.limit ?? { context: 100, output: 20 },
  }
  AISDKNative.rewrite(info, {
    builtins: Provider.builtinPackages,
    specifier: packageName,
    providerID: info.providerID,
    canonical: info.canonical,
    modelID: info.modelID,
  })
  return Info.make(info)
}

function withConfigEnv<A, E, R>(env: Record<string, string>, effect: () => Effect.Effect<A, E, R>) {
  return effect().pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))))
}

describe("ModelResolver", () => {
  describe("identities", () => {
    const unused = () => Effect.die("unused")
    const acmeProvider = (fields: Partial<Provider.Info> = {}) =>
      Provider.Info.make({
        ...Provider.Info.empty(Provider.ID.make("acme-ai")),
        activation: "enabled",
        experimental: { identity: "acme" },
        ...fields,
      })
    const integrations = (active: Integration.Interface["connection"]["active"] = unused) =>
      Layer.mock(Integration.Service, {
        revision: () => 0,
        connection: {
          active,
          resolve: unused,
          key: unused,
          external: unused,
          activate: unused,
          remove: unused,
          status: unused,
        },
        oauth: { connect: unused, status: unused, complete: unused, cancel: unused },
        command: { connect: unused, status: unused, cancel: unused },
      })
    const identities = (token: Identity.Interface["token"]) =>
      Layer.mock(Identity.Service, {
        token,
        headers: (headers) =>
          Effect.succeed(
            headers &&
              Object.fromEntries(
                Object.entries(headers).map(([key, value]) => [key, value.replace("{identity:acme}", "header-token")]),
              ),
          ),
      })
    const resolverLayer = (input: {
      readonly provider: Provider.Info
      readonly identities: Layer.Layer<Identity.Service>
      readonly integrations?: Layer.Layer<Integration.Service>
      readonly aisdk?: Layer.Layer<AISDK.Service>
    }) =>
      ModelResolver.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.mock(Provider.Service, { get: () => Effect.succeed(input.provider) }),
            Layer.mock(Model.Service, {}),
            // A provider with an identity never reads a connection of its own.
            input.integrations ?? integrations(),
            input.identities,
            Layer.mock(Npm.Service, { add: unused, which: unused }),
            input.aisdk ?? Layer.mock(AISDK.Service, { hook: { sdk: unused, language: unused }, model: unused }),
          ),
        ),
      )
    const packages = [
      "@opencode/ai/providers/openai-compatible",
      "@opencode/ai/providers/anthropic",
      "@opencode/ai/providers/google",
    ]
    const native = packages.map((name) =>
      model(name, {
        providerID: Provider.ID.make("acme-ai"),
        settings: { apiKey: "configured-key", baseURL: `https://gateway.example.com/${name.split("/").at(-1)}` },
        headers: { authorization: "Bearer stale", "x-gateway-key": "header" },
      }),
    )

    it.effect("fails with the identity's message, and fails closed for an identity no config defines", () =>
      Effect.gen(function* () {
        for (const error of [
          new Identity.SignInRequiredError({ identity: "acme", name: "Acme SSO" }),
          new Identity.NotFoundError({ identity: "acme" }),
        ]) {
          const refused = yield* Effect.gen(function* () {
            const resolver = yield* ModelResolver.Service
            return yield* Effect.flip(resolver.resolveModel(native[0]))
          }).pipe(
            Effect.provide(
              resolverLayer({ provider: acmeProvider(), identities: identities(() => Effect.fail(error)) }),
            ),
          )
          expect(refused).toBeInstanceOf(Integration.AuthorizationError)
          expect(refused.message).toBe(error.message)
        }
        expect(new Identity.NotFoundError({ identity: "acme" }).message).toBe(
          'Identity "acme" isn\'t defined. Add it to "identities" in your config.',
        )
      }),
    )

    it.effect("never sends an identity's token for a provider that doesn't name the identity", () =>
      withConfigEnv({}, () =>
        Effect.gen(function* () {
          const resolver = yield* ModelResolver.Service
          const resolved = yield* resolver.resolveModel(native[0])
          // Its own key, never the identity's token.
          expect((yield* sent(resolved.model)).headers.authorization).toBe("Bearer configured-key")
        }).pipe(
          Effect.provide(
            resolverLayer({
              // Its integration happens to share the identity's name.
              provider: acmeProvider({ integrationID: Integration.ID.make("acme"), experimental: undefined }),
              identities: identities(unused),
              integrations: integrations(() => Effect.undefined),
            }),
          ),
        ),
      ),
    )

    it.effect("sends the token as an AI SDK package's bearer auth, not where the package puts its key", () =>
      Effect.gen(function* () {
        const requests: Array<{ readonly url: string; readonly headers: Headers }> = []
        const outbound = Object.assign(
          async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
            requests.push({
              url: String(input instanceof Request ? input.url : input),
              headers: new Headers(init?.headers),
            })
            return Response.json({ error: { message: "captured" } }, { status: 400 })
          },
          { preconnect: fetch.preconnect },
        )
        const tokens = ["token-1", "token-2"]
        yield* Effect.gen(function* () {
          const aisdk = yield* AISDK.Service
          // A package that sends its key as a header and a query parameter of its own.
          yield* aisdk.hook.sdk((event) => {
            const key = String(event.options.apiKey)
            event.sdk = createOpenAICompatible({
              ...event.options,
              name: String(event.options.name),
              baseURL: String(event.options.baseURL),
              queryParams: { key, "api-version": "1" },
              headers: { ...(event.options.headers as Record<string, string>), "x-goog-api-key": key },
            })
          })
          const resolver = yield* ModelResolver.Service
          // A package with no native equivalent, so it stays on the AI SDK route.
          const selection = model(Provider.aisdk("acme-ai-sdk-provider"), {
            providerID: Provider.ID.make("acme-ai"),
            settings: { apiKey: "configured-key", baseURL: "https://gateway.example.com/v1" },
          })
          for (const _ of tokens.slice()) {
            const resolved = yield* resolver.resolveModel(selection)
            // AI SDK requests go out through the client's HTTP.
            yield* ai.generate({ model: resolved.model, prompt: "Hello" }).pipe(
              Effect.provide(
                AI.layer.pipe(
                  Layer.provide(
                    Layer.succeed(
                      HttpClient.HttpClient,
                      HttpClient.make((request) =>
                        HttpClientRequest.toWeb(request).pipe(
                          Effect.flatMap((web) => Effect.promise(() => outbound(web.url, { headers: web.headers }))),
                          Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
                          Effect.orDie,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              Effect.exit,
            )
          }
        }).pipe(
          Effect.provide(
            resolverLayer({
              provider: acmeProvider(),
              identities: identities(() => Effect.sync(() => tokens.shift() ?? "")),
              aisdk: AISDK.locationLayer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, outbound))),
            }),
          ),
        )

        expect(requests.map((request) => request.headers.get("authorization"))).toEqual([
          "Bearer token-1",
          "Bearer token-2",
        ])
        for (const request of requests) {
          const url = new URL(request.url)
          expect(url.origin + url.pathname).toBe("https://gateway.example.com/v1/chat/completions")
          expect(Object.fromEntries(url.searchParams)).toEqual({ "api-version": "1" })
          expect(request.headers.get("x-goog-api-key")).toBeNull()
          expect(Array.from(request.headers.values()).join(" ")).not.toContain(AISDK.IDENTITY_KEY)
          expect(Array.from(request.headers.values()).join(" ")).not.toContain("configured-key")
        }
      }),
    )
  })

  it.effect("applies AI SDK settings to native packages instead of passing them as provider options", () =>
    Effect.gen(function* () {
      const chat = yield* ModelResolver.fromCatalogModel(
        model("@opencode/ai/providers/openai-compatible", { settings: { baseURL: "https://compatible.example/v1" } }),
      )
      yield* ModelResolver.fromCatalogModel(
        model("@opencode/ai/providers/custom", {
          settings: {
            region: "test",
            extraBody: { extra: 1, custom: false },
            includeUsage: false,
            name: "Proxy",
            strictJsonSchema: true,
            supportsStructuredOutputs: true,
          },
          body: { custom: true },
        }),
        undefined,
        {
          loadPackage: () =>
            Effect.succeed({
              model: (modelID, settings) => {
                expect(settings).toEqual({
                  region: "test",
                  headers: { "x-test": "header" },
                  body: { extra: 1, custom: true },
                })
                return languageModel({ id: modelID, provider: "package-provider", api: chat.api })
              },
            }),
        },
      )
      const usage = (options: RequestOptions) =>
        ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            ...options,
            settings: { baseURL: "https://compatible.example/v1", apiKey: "key", ...options.settings },
          }),
        ).pipe(
          Effect.flatMap(sent),
          Effect.map((request) =>
            request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : undefined,
          ),
          Effect.map((body) => body.stream_options),
        )
      expect(yield* usage({})).toEqual({ include_usage: true })
      expect(yield* usage({ settings: { includeUsage: false } })).toBeUndefined()
      expect(yield* usage({ settings: { includeUsage: false }, compatibility: { streamUsage: true } })).toEqual({
        include_usage: true,
      })
    }),
  )

  it.effect("uses merged API settings for OpenAI-compatible auth and request defaults", () =>
    Effect.gen(function* () {
      const resolved = yield* ModelResolver.fromCatalogModel(
        model(Provider.aisdk("@ai-sdk/openai-compatible"), {
          canonical: Provider.ID.make("deepseek"),
          compatibility: {
            reasoningField: "vendor_reasoning",
            requireReasoning: true,
            maxTokensField: "max_completion_tokens",
            requireFinishReason: false,
            requireAssistantAfterTool: true,
            requireSignature: false,
          },
          settings: {
            apiKey: "settings-secret",
            baseURL: "https://compatible.example/v1",
            compatibility: "strict",
          },
          headers: {},
          body: {},
        }),
      )
      const request = ai.request({ model: resolved, prompt: "Hello", maxTokens: 10 })
      const prepared = yield* compileRequest(request)
      const headers = (yield* sent(resolved)).headers

      expect(headers.authorization).toBe("Bearer settings-secret")
      expect(resolved.api.name).toBe("chat-completions")
      expect(String(resolved.provider)).toBe("deepseek")
      expect(resolved.api.metadataKey).toBe("deepseek")
      expect(resolved.compatibility?.reasoningField).toBe("vendor_reasoning")
      expect(resolved.compatibility?.requireReasoning).toBe(true)
      expect(resolved.compatibility?.maxTokensField).toBe("max_completion_tokens")
      expect(resolved.compatibility?.requireFinishReason).toBe(false)
      expect(resolved.compatibility?.requireAssistantAfterTool).toBe(true)
      expect(resolved.compatibility?.requireSignature).toBe(false)
      expect(prepared.body).toMatchObject({ max_completion_tokens: 10 })
      expect(prepared.body).not.toHaveProperty("max_tokens")
      expect(resolved.api.baseURL).toBe("https://compatible.example/v1")
      expect(resolved.options?.http?.body).toBeUndefined()
    }),
  )

  it.effect("resolves provider URLs from environment without mutating the catalog model", () =>
    withEnv({ ACME_HOST: "api.acme.test" }, () =>
      Effect.gen(function* () {
        const catalog = model(Provider.aisdk("@ai-sdk/openai-compatible"), {
          settings: { baseURL: "https://${ACME_HOST}/v1" },
        })
        const resolved = yield* ModelResolver.fromCatalogModel(catalog)

        expect(resolved.api.baseURL).toBe("https://api.acme.test/v1")
        expect(catalog.settings?.baseURL).toBe("https://${ACME_HOST}/v1")
      }),
    ),
  )

  it.effect("rejects unresolved variables in constructed provider routes", () =>
    withEnv({ REQUIRED_HOST: undefined }, () =>
      Effect.gen(function* () {
        const failure = yield* ModelResolver.fromCatalogModel(
          model(Provider.aisdk("@ai-sdk/openai-compatible"), {
            settings: { baseURL: "https://${REQUIRED_HOST}/${REQUIRED_PATH}/v1" },
          }),
        ).pipe(Effect.flip)

        expect(failure).toMatchObject({
          _tag: "SessionRunnerModel.UnresolvedProviderVariablesError",
          providerID: "test-provider",
          modelID: "test-model",
          variables: ["REQUIRED_HOST", "REQUIRED_PATH"],
        })
        expect(failure.message).toBe(
          "Cannot initialize test-provider/test-model: REQUIRED_HOST, REQUIRED_PATH are required to resolve the provider endpoint",
        )
      }),
    ),
  )

  it.effect("overlays selected OpenAI-compatible variant bodies", () =>
    Effect.gen(function* () {
      const catalog = model(Provider.aisdk("@ai-sdk/openai-compatible"), {
        settings: { baseURL: "https://compatible.example/v1" },
        variants: [
          {
            id: VariantID.make("high"),
            settings: {},
            headers: {},
            body: { store: false, reasoning_effort: "high" },
          },
        ],
      })
      const resolved = yield* ModelResolver.resolveModel(catalog, VariantID.make("high"))

      expect(resolved.options?.http?.body).toEqual({
        custom_extension: { enabled: true },
        store: false,
        reasoning_effort: "high",
      })
    }),
  )

  it.effect("rejects an explicit unavailable variant during model resolution", () =>
    Effect.gen(function* () {
      const catalog = model(Provider.aisdk("@ai-sdk/openai"), {
        settings: { baseURL: "https://openai.example/v1" },
      })
      const failure = yield* ModelResolver.resolveModel(catalog, VariantID.make("unknown")).pipe(Effect.flip)

      expect(failure).toMatchObject({
        _tag: "SessionRunnerModel.VariantUnavailableError",
        providerID: "test-provider",
        modelID: "test-model",
        variant: "unknown",
      })
      expect(failure.message).toBe("Variant unavailable for test-provider/test-model: unknown")
    }),
  )

  it.effect("applies plugin-projected OpenAI endpoint and headers", () =>
    Effect.gen(function* () {
      const resolved = yield* ModelResolver.fromCatalogModel(
        model("@opencode/ai/providers/openai-compatible/responses", {
          settings: { baseURL: "https://chatgpt.com/backend-api/codex" },
          headers: { "chatgpt-account-id": "acct_123" },
          body: {},
        }),
        Credential.OAuth.make({
          type: "oauth",
          methodID: Integration.MethodID.make("chatgpt-browser"),
          access: "chatgpt-token",
          refresh: "refresh",
          expires: Date.now() + 60_000,
          metadata: { accountID: "acct_123" },
        }),
      )
      const request = ai.request({
        model: resolved,
        system: [
          { type: "text", text: "Base instructions." },
          { type: "text", text: "Project instructions." },
        ],
        messages: [Message.user("Hello"), Message.system("Updated instructions.")],
      })
      const prepared = yield* compileRequest(request)
      const headers = (yield* sent(resolved)).headers

      expect(resolved.api).toMatchObject({
        name: "responses",
        baseURL: "https://chatgpt.com/backend-api/codex",
      })
      expect(resolved.options?.http?.headers).toMatchObject({ "chatgpt-account-id": "acct_123" })
      expect(headers.authorization).toBe("Bearer chatgpt-token")
      expect(prepared.body).not.toHaveProperty("instructions")
      expect(prepared.body).toMatchObject({
        input: [
          { role: "developer", content: "Base instructions.\nProject instructions." },
          { role: "user", content: [{ type: "input_text", text: "Hello" }] },
          { role: "developer", content: "Updated instructions." },
        ],
      })
    }),
  )

  it.effect("does not route native OpenAI-compatible packages to the codex backend", () =>
    Effect.gen(function* () {
      const resolved = yield* ModelResolver.fromCatalogModel(
        model("@opencode/ai/providers/openai-compatible", {
          settings: { baseURL: "https://compatible.example/v1" },
        }),
        Credential.OAuth.make({
          type: "oauth",
          methodID: Integration.MethodID.make("chatgpt-browser"),
          access: "chatgpt-token",
          refresh: "refresh",
          expires: Date.now() + 60_000,
          metadata: { accountID: "acct_123" },
        }),
      )

      expect(resolved.api.name).toBe("chat-completions")
      expect(resolved.api.baseURL).toBe("https://compatible.example/v1")
    }),
  )

  it.effect("merges mapped OpenRouter headers and body with catalog overlays", () =>
    ModelResolver.fromCatalogModel(
      model(Provider.aisdk("@openrouter/ai-sdk-provider"), {
        settings: {
          appName: "OpenCode",
          appUrl: "https://opencode.ai",
          extraBody: { transforms: ["middle-out"], provider: { sort: "price" } },
        },
        headers: { "X-OpenRouter-Title": "Custom" },
        body: { provider: { only: ["anthropic"] } },
      }),
      undefined,
      {
        loadPackage: () =>
          Effect.succeed({
            model: (modelID, settings) => {
              expect(settings.headers).toEqual({
                "HTTP-Referer": "https://opencode.ai",
                "X-OpenRouter-Title": "Custom",
              })
              expect(settings.body).toEqual({
                transforms: ["middle-out"],
                provider: { sort: "price", only: ["anthropic"] },
              })
              return languageModel({
                id: modelID,
                provider: "openrouter",
                api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1" }),
              })
            },
          }),
      },
    ),
  )

  it.effect("merges mapped Mistral headers and body with catalog overlays", () =>
    ModelResolver.fromCatalogModel(
      model(Provider.aisdk("@ai-sdk/mistral"), {
        settings: {
          headers: { "x-factory": "factory", "x-shared": "factory" },
          extraBody: { factory: true, custom: { source: true } },
        },
        headers: { "x-shared": "catalog" },
        body: { custom: { catalog: true } },
      }),
      undefined,
      {
        loadPackage: () =>
          Effect.succeed({
            model: (modelID, settings) => {
              expect(settings.headers).toEqual({
                "x-factory": "factory",
                "x-shared": "catalog",
              })
              expect(settings.body).toEqual({
                factory: true,
                custom: { source: true, catalog: true },
              })
              return languageModel({
                id: modelID,
                provider: "mistral",
                api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1" }),
              })
            },
          }),
      },
    ),
  )

  it.effect("rejects unresolved variables before loading opaque AISDK packages", () =>
    withEnv({ REQUIRED_HOST: undefined }, () =>
      Effect.gen(function* () {
        const failure = yield* ModelResolver.fromCatalogModel(
          model(Provider.aisdk("@ai-sdk/perplexity"), {
            settings: { baseURL: "https://${REQUIRED_HOST}/v1" },
          }),
          undefined,
          { loadAISDK: () => Effect.die("AI SDK loader should not be called") },
        ).pipe(Effect.flip)

        expect(failure).toMatchObject({
          _tag: "SessionRunnerModel.UnresolvedProviderVariablesError",
          variables: ["REQUIRED_HOST"],
        })
      }),
    ),
  )

  it.effect("rejects placeholders introduced by environment expansion before loading providers", () =>
    withEnv({ PROVIDER_HOST: "${MISSING_HOST}", MISSING_HOST: undefined }, () =>
      Effect.gen(function* () {
        const failure = yield* ModelResolver.fromCatalogModel(
          model(Provider.aisdk("@ai-sdk/perplexity"), {
            settings: { baseURL: "https://${PROVIDER_HOST}/v1" },
          }),
          undefined,
          { loadAISDK: () => Effect.die("AI SDK loader should not be called") },
        ).pipe(Effect.flip)

        expect(failure).toMatchObject({
          _tag: "SessionRunnerModel.UnresolvedProviderVariablesError",
          variables: ["MISSING_HOST"],
        })
      }),
    ),
  )

  it.effect("rejects unresolved variables before loading native provider packages", () =>
    withEnv({ REQUIRED_HOST: undefined }, () =>
      Effect.gen(function* () {
        const failure = yield* ModelResolver.fromCatalogModel(
          model(Provider.aisdk("@ai-sdk/google"), {
            settings: { baseURL: "https://${REQUIRED_HOST}/v1" },
          }),
          undefined,
          { loadPackage: () => Effect.die("Native package loader should not be called") },
        ).pipe(Effect.flip)

        expect(failure).toMatchObject({
          _tag: "SessionRunnerModel.UnresolvedProviderVariablesError",
          variables: ["REQUIRED_HOST"],
        })
      }),
    ),
  )

  it.effect("rejects AISDK packages without an available loader", () =>
    Effect.gen(function* () {
      const failure = yield* ModelResolver.fromCatalogModel(
        model(Provider.aisdk("@ai-sdk/perplexity"), {
          settings: { baseURL: "https://perplexity.example/v1" },
        }),
      ).pipe(Effect.flip)

      expect(failure).toMatchObject({
        _tag: "SessionRunnerModel.UnsupportedPackageError",
        providerID: "test-provider",
        modelID: "test-model",
        package: "aisdk:@ai-sdk/perplexity",
      })
      expect(failure.message).toBe("Unsupported package for test-provider/test-model: aisdk:@ai-sdk/perplexity")
    }),
  )

  it.effect("distinguishes unexpected constructor failures from configuration errors", () =>
    Effect.gen(function* () {
      const failure = yield* ModelResolver.fromCatalogModel(model("@opencode/ai/providers/custom"), undefined, {
        loadPackage: () =>
          Effect.succeed({
            model: () => {
              throw new Error("custom provider crashed")
            },
          }),
      }).pipe(Effect.flip)

      expect(failure).toMatchObject({
        _tag: "SessionRunnerModel.ModelInitializationError",
        phase: "construct",
        detail: "custom provider crashed",
      })
    }),
  )

  it.effect("reports package load and AISDK initialization failures with their causes", () =>
    Effect.gen(function* () {
      const load = yield* ModelResolver.fromCatalogModel(model("@opencode/ai/providers/custom"), undefined, {
        loadPackage: (specifier) =>
          Effect.fail(
            new Provider.LoadError({ package: specifier, cause: new Error(`Provider package ${specifier} is broken`) }),
          ),
      }).pipe(Effect.flip)
      expect(load).toMatchObject({
        _tag: "SessionRunnerModel.ModelInitializationError",
        phase: "load",
        detail: "Provider package @opencode/ai/providers/custom is broken",
      })

      const init = yield* ModelResolver.fromCatalogModel(model(Provider.aisdk("@ai-sdk/perplexity")), undefined, {
        loadAISDK: (runtime) =>
          Effect.fail(
            new AISDK.InitError({ providerID: runtime.providerID, cause: new Error("Perplexity plugin failed") }),
          ),
      }).pipe(Effect.flip)
      expect(init).toMatchObject({
        _tag: "SessionRunnerModel.ModelInitializationError",
        phase: "init",
        detail: "Perplexity plugin failed",
      })
      expect(init.message).toBe("Cannot initialize test-provider/test-model: Perplexity plugin failed")
    }),
  )

  it.effect("waits 10 minutes for headers from Gemini and DeepSeek models unless settings say otherwise", () =>
    Effect.gen(function* () {
      const timeout = (providerID: string, family: string | undefined, settings: Info["settings"] = {}) =>
        ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.make(providerID),
            family,
            settings: { baseURL: "https://compatible.example/v1", apiKey: "secret", ...settings },
          }),
        ).pipe(Effect.map((resolved) => resolved.options?.http?.timeout))

      expect(yield* timeout("google-vertex", "gemini")).toMatchObject({ headers: 600_000 })
      expect(yield* timeout("opencode", "gemini-pro")).toMatchObject({ headers: 600_000 })
      expect(yield* timeout("deepseek", "deepseek-flash")).toMatchObject({ headers: 600_000 })
      expect(yield* timeout("opencode-go", "deepseek-pro")).toMatchObject({ headers: 600_000 })
      expect(yield* timeout("opencode", "claude-sonnet")).toMatchObject({ headers: 300_000 })
      expect(yield* timeout("opencode", undefined)).toMatchObject({ headers: 300_000 })
      expect(yield* timeout("google-vertex", "gemini", { headerTimeout: 120_000 })).toMatchObject({ headers: 120_000 })
      expect(yield* timeout("deepseek", "deepseek-flash", { headerTimeout: false })).toMatchObject({ headers: false })
    }),
  )

  it.effect("defaults opencode and opencode-go models on https opencode.ai hosts to gzip", () =>
    withEnv({ OPENCODE_DISABLE_GZIP: undefined }, () =>
      Effect.gen(function* () {
        const go = Provider.ID.make("opencode-go")
        const hosted = yield* ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.opencode,
            modelID: "chat",
            settings: { baseURL: "https://opencode.ai/inference/openai/v1", apiKey: "secret" },
          }),
        )
        const goHosted = yield* ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: go,
            modelID: "go-chat",
            settings: { baseURL: "https://dev.opencode.ai/inference/go/openai/v1", apiKey: "secret" },
          }),
        )
        expect(hosted.options?.http?.encoding).toBe("gzip")
        expect(goHosted.options?.http?.encoding).toBe("gzip")
      }),
    ),
  )

  it.effect("skips default gzip for non-opencode hosts, variant proxies, and other providers", () =>
    withEnv({ OPENCODE_DISABLE_GZIP: undefined }, () =>
      Effect.gen(function* () {
        const localModel = yield* ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.opencode,
            settings: { baseURL: "http://127.0.0.1:8080/v1", apiKey: "secret" },
          }),
        )
        const insecureHost = yield* ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.opencode,
            settings: { baseURL: "http://opencode.ai/inference/openai/v1", apiKey: "secret" },
          }),
        )
        const variantProxy = yield* ModelResolver.resolveModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.opencode,
            settings: { baseURL: "https://opencode.ai/inference/openai/v1", apiKey: "secret" },
            variants: [
              {
                id: VariantID.make("local"),
                settings: { baseURL: "http://127.0.0.1:9090/v1" },
                headers: {},
                body: {},
              },
            ],
          }),
          VariantID.make("local"),
        )
        const canonicalHosted = yield* ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.make("my-zen"),
            canonical: Provider.ID.opencode,
            settings: { baseURL: "https://opencode.ai/inference/openai/v1", apiKey: "secret" },
          }),
        )
        const canonicalProxy = yield* ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.make("my-zen"),
            canonical: Provider.ID.opencode,
            settings: { baseURL: "https://proxy.internal/v1", apiKey: "secret" },
          }),
        )
        const otherProvider = yield* ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible/responses", {
            providerID: Provider.ID.openai,
            settings: { baseURL: "https://api.openai.com/v1", apiKey: "secret" },
          }),
        )

        expect(localModel.options?.http?.encoding).toBeUndefined()
        expect(insecureHost.options?.http?.encoding).toBeUndefined()
        expect(variantProxy.options?.http?.encoding).toBeUndefined()
        expect(canonicalHosted.options?.http?.encoding).toBe("gzip")
        expect(canonicalProxy.options?.http?.encoding).toBeUndefined()
        expect(otherProvider.options?.http?.encoding).toBeUndefined()
      }),
    ),
  )

  it.effect("respects explicit encoding overrides and OPENCODE_DISABLE_GZIP", () =>
    withEnv({ OPENCODE_DISABLE_GZIP: undefined }, () =>
      Effect.gen(function* () {
        const disabled = yield* ModelResolver.fromCatalogModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.opencode,
            settings: { baseURL: "https://opencode.ai/inference/openai/v1", encoding: "none", apiKey: "secret" },
          }),
        )
        const variantDisabled = yield* ModelResolver.resolveModel(
          model("@opencode/ai/providers/openai-compatible", {
            providerID: Provider.ID.opencode,
            settings: { baseURL: "https://opencode.ai/inference/openai/v1", apiKey: "secret" },
            variants: [
              {
                id: VariantID.make("plain"),
                settings: { encoding: "none" },
                headers: {},
                body: {},
              },
            ],
          }),
          VariantID.make("plain"),
        )
        expect(disabled.options?.http?.encoding).toBe("none")
        expect(variantDisabled.options?.http?.encoding).toBe("none")
      }),
    ).pipe(
      Effect.andThen(
        withEnv({ OPENCODE_DISABLE_GZIP: "1" }, () =>
          Effect.gen(function* () {
            const envDisabled = yield* ModelResolver.fromCatalogModel(
              model("@opencode/ai/providers/openai-compatible", {
                providerID: Provider.ID.opencode,
                settings: { baseURL: "https://opencode.ai/inference/openai/v1", apiKey: "secret" },
              }),
            )
            const explicitGzip = yield* ModelResolver.fromCatalogModel(
              model("@opencode/ai/providers/openai-compatible", {
                providerID: Provider.ID.opencode,
                settings: { baseURL: "https://opencode.ai/inference/openai/v1", encoding: "gzip", apiKey: "secret" },
              }),
            )
            expect(envDisabled.options?.http?.encoding).toBeUndefined()
            expect(explicitGzip.options?.http?.encoding).toBe("gzip")
          }),
        ),
      ),
    ),
  )

  it.effect("resolves legacy openai-compatible-responses to the same Responses request as the nested path", () =>
    Effect.gen(function* () {
      const options = {
        providerID: Provider.ID.make("example"),
        settings: {
          apiKey: "secret",
          baseURL: "https://responses.example.test/v1",
          reasoningEffort: "low",
        },
        headers: { "x-application": "opencode" },
        body: { service_tier: "priority" },
      }
      const legacy = yield* ModelResolver.fromCatalogModel(
        model("@opencode/ai/providers/openai-compatible-responses", options),
      )
      const nested = yield* ModelResolver.fromCatalogModel(
        model("@opencode/ai/providers/openai-compatible/responses", options),
      )

      expect(legacy.api.name).toBe("responses")
      expect(legacy.api.baseURL).toBe("https://responses.example.test/v1")

      const [legacyRequest, nestedRequest] = yield* Effect.all([sent(legacy), sent(nested)])
      const [legacyWeb, nestedWeb] = yield* Effect.all([
        HttpClientRequest.toWeb(legacyRequest).pipe(Effect.orDie),
        HttpClientRequest.toWeb(nestedRequest).pipe(Effect.orDie),
      ])
      const [legacyBody, nestedBody] = yield* Effect.promise(() => Promise.all([legacyWeb.text(), nestedWeb.text()]))

      expect(legacyWeb.method).toBe("POST")
      expect(legacyWeb.url).toBe("https://responses.example.test/v1/responses")
      expect(legacyWeb.url).toBe(nestedWeb.url)
      expect(legacyWeb.method).toBe(nestedWeb.method)
      const headers = (request: Request) =>
        Object.fromEntries(
          [...request.headers.entries()].filter(
            ([key]) => key !== "b3" && key !== "traceparent" && key !== "tracestate",
          ),
        )
      expect(headers(legacyWeb)).toEqual(headers(nestedWeb))
      expect(legacyBody).toBe(nestedBody)
    }),
  )

  it.effect("reports whether a catalog model declares a provider package", () =>
    Effect.sync(() => {
      expect(ModelResolver.hasPackage(model(Provider.aisdk("@ai-sdk/openai")))).toBe(true)
      expect(ModelResolver.hasPackage(model("@opencode/ai/providers/custom"))).toBe(true)
      expect(ModelResolver.hasPackage(model(undefined))).toBe(false)
    }),
  )
})
