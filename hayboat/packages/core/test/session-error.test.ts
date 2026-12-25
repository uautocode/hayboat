import { describe, expect, test } from "bun:test"
import { AIError, ProviderID, ToolFailure, HttpContext } from "@opencode/ai/effect"
import { Permission } from "@opencode/core/permission"
import { ID } from "@opencode/core/model"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Provider } from "@opencode/core/provider"
import { Tool } from "@opencode/schema/tool"
import { toSessionError } from "@opencode/core/session/to-session-error"

const llm = (reason: AIError["reason"]) => new AIError({ reason })

describe("toSessionError", () => {
  test("maps every AI error reason to the open wire type", () => {
    expect(toSessionError(llm(new AIError.RateLimit({ message: "rate", retryAfterMs: 123 })))).toEqual({
      type: "provider.rate-limit",
      message: "rate",
      retryAfterMs: 123,
    })
    expect(toSessionError(llm(new AIError.Authentication({ message: "auth" }))).type).toBe("provider.auth")
    expect(toSessionError(llm(new AIError.QuotaExceeded({ message: "quota", retryAfterMs: 456 })))).toEqual({
      type: "provider.quota",
      message: "quota",
      retryAfterMs: 456,
    })
    expect(toSessionError(llm(new AIError.ContentFilter({ message: "blocked" }))).type).toBe("provider.content-filter")
    expect(
      toSessionError(llm(new AIError.Network({ message: "transport", transport: "http", operation: "request" }))).type,
    ).toBe("provider.transport")
    expect(
      toSessionError(llm(new AIError.Provider({ problem: "internal", message: "internal", retryAfterMs: 789 }))),
    ).toEqual({
      type: "provider.internal",
      message: "internal",
      retryAfterMs: 789,
    })
    expect(toSessionError(llm(new AIError.InvalidOutput({ message: "output" }))).type).toBe("provider.invalid-output")
    expect(toSessionError(llm(new AIError.InvalidRequest({ message: "request" }))).type).toBe(
      "provider.invalid-request",
    )
    expect(
      toSessionError(
        llm(
          new AIError.Unsupported({
            message: "no compact endpoint",
            operation: "compact",
            provider: ProviderID.make("provider"),
            route: "route",
          }),
        ),
      ),
    ).toEqual({ type: "provider.unsupported-operation", message: "no compact endpoint" })
    expect(toSessionError(llm(new AIError.Provider({ problem: "unknown", message: "unknown" }))).type).toBe(
      "provider.unknown",
    )
  })

  test("points a certificate failure at the background service trust store", () => {
    const selfSigned = llm(
      new AIError.Network({
        message: "DEPTH_ZERO_SELF_SIGNED_CERT: self signed certificate",
        transport: "http",
        operation: "request",
        code: "DEPTH_ZERO_SELF_SIGNED_CERT",
      }),
    )
    expect(toSessionError(selfSigned).message).toContain("NODE_EXTRA_CA_CERTS")
    expect(toSessionError(selfSigned).message).toContain("hayboat service restart")
    expect(
      toSessionError(
        llm(
          new AIError.Network({
            message: "self signed certificate in certificate chain",
            transport: "http",
            operation: "request",
          }),
        ),
      ).message,
    ).toContain("hayboat service restart")
    expect(
      toSessionError(
        llm(
          new AIError.Network({
            message: "ECONNRESET",
            transport: "http",
            operation: "request",
            code: "ECONNRESET",
          }),
        ),
      ).message,
    ).not.toContain("hayboat service restart")
  })

  test("preserves the permission rejection type without exposing internal fields", () => {
    const blocked = new Permission.BlockedError({ rules: [], permission: "external_directory", resources: [] })
    expect(toSessionError(blocked)).toEqual({
      type: "permission.rejected",
      message: "Permission denied: external_directory",
    })
    expect(toSessionError(new ToolFailure({ message: blocked.message, error: blocked }))).toEqual({
      type: "permission.rejected",
      message: "Permission denied: external_directory",
    })
    expect(toSessionError(new Tool.Error({ message: "failed" }))).toEqual({
      type: "tool.execution",
      message: "failed",
    })
  })

  test("preserves provider HTTP status without exposing runtime diagnostics", () => {
    const http = new HttpContext({
      url: "https://example.com",
      status: 413,
      headers: { "x-request-id": "request-1" },
    })
    expect(
      toSessionError(
        llm(
          new AIError.ContextOverflow({
            message: "too large",
            body: '{"error":"context limit"}',
            http,
            cause: new Error("request failed"),
          }),
        ),
      ),
    ).toEqual({
      type: "provider.invalid-request",
      message: "too large",
      status: 413,
      response: { body: '{"error":"context limit"}' },
    })
    expect(
      toSessionError(
        llm(
          new AIError.Provider({
            problem: "internal",
            message: "bad gateway",
            http: new HttpContext({ url: "https://example.com", status: 502, headers: {} }),
          }),
        ),
      ),
    ).toEqual({
      type: "provider.internal",
      message: "bad gateway",
      status: 502,
    })
  })

  test("preserves provider response body without HTTP status", () => {
    expect(
      toSessionError(llm(new AIError.RateLimit({ message: "Slow down", body: '{"error":"rate limit"}' }))),
    ).toEqual({
      type: "provider.rate-limit",
      message: "Slow down",
      response: { body: '{"error":"rate limit"}' },
    })
  })

  test("preserves unresolved provider endpoint errors", () => {
    const error = new ModelResolver.UnresolvedProviderVariablesError({
      providerID: Provider.ID.make("cloudflare-workers-ai"),
      modelID: ID.make("model"),
      variables: ["CLOUDFLARE_ACCOUNT_ID"],
    })
    expect(toSessionError(error)).toEqual({
      type: "provider.no-route",
      message:
        "Cannot initialize cloudflare-workers-ai/model: CLOUDFLARE_ACCOUNT_ID is required to resolve the provider endpoint",
    })
  })

  test("preserves provider configuration and initialization errors", () => {
    const configuration = new ModelResolver.ModelConfigurationError({
      providerID: Provider.ID.make("azure"),
      modelID: ID.make("gpt-5.4-nano"),
      package: "@opencode/ai/providers/azure/responses",
      detail: "Azure requires resourceName or baseURL",
    })
    expect(toSessionError(configuration)).toEqual({
      type: "provider.no-route",
      message: "Cannot initialize azure/gpt-5.4-nano: Azure requires resourceName or baseURL",
    })
    const initialization = new ModelResolver.ModelInitializationError({
      providerID: Provider.ID.make("custom"),
      modelID: ID.make("model"),
      package: "@opencode/ai/providers/custom",
      phase: "load",
      detail: "Provider package @opencode/ai/providers/custom is broken",
    })
    expect(toSessionError(initialization)).toEqual({
      type: "provider.no-route",
      message: "Cannot initialize custom/model: Provider package @opencode/ai/providers/custom is broken",
    })
  })

  test("retries rate limits, provider-internal, transport, and unrecognized failures", () => {
    const eligible = [
      llm(new AIError.RateLimit({ message: "rate" })),
      llm(new AIError.Provider({ problem: "internal", message: "internal" })),
      llm(new AIError.Network({ message: "transport", transport: "http", operation: "request" })),
      llm(new AIError.Provider({ problem: "unknown", message: "unknown" })),
    ]
    const ineligible = [
      llm(new AIError.Authentication({ message: "auth" })),
      llm(new AIError.QuotaExceeded({ message: "quota" })),
      llm(new AIError.ContentFilter({ message: "blocked" })),
      llm(new AIError.InvalidOutput({ message: "output" })),
      llm(new AIError.InvalidRequest({ message: "request" })),
      llm(new AIError.Unsupported({ message: "unsupported", operation: "compact" })),
    ]

    expect(eligible.map((error) => error.isRetryable)).toEqual([true, true, true, true])
    expect(ineligible.map((error) => error.isRetryable)).toEqual([false, false, false, false, false, false])
  })

  test("retries accepted transport reads but not accepted writes or rejected requests", () => {
    const retryable = [
      llm(new AIError.Network({ message: "http transport", transport: "http", operation: "request" })),
      llm(
        new AIError.Network({
          message: "connect failed",
          transport: "websocket",
          operation: "request",
          delivery: "not-sent",
          phase: "connect",
        }),
      ),
      llm(
        new AIError.Network({
          message: "send uncertain",
          transport: "websocket",
          operation: "write",
          delivery: "ambiguous",
          phase: "send",
        }),
      ),
      llm(
        new AIError.Network({
          message: "response interrupted",
          transport: "websocket",
          operation: "read",
          delivery: "accepted",
          phase: "receive",
        }),
      ),
    ]
    const ineligible = [
      llm(
        new AIError.Network({
          message: "accepted write failed",
          transport: "websocket",
          operation: "write",
          delivery: "accepted",
          phase: "send",
        }),
      ),
      llm(
        new AIError.Network({
          message: "continuation rejected",
          transport: "websocket",
          operation: "read",
          delivery: "rejected",
          recovery: "retry-full",
          phase: "receive",
        }),
      ),
    ]

    expect(retryable.map((error) => error.isRetryable)).toEqual([true, true, true, true])
    expect(ineligible.map((error) => error.isRetryable)).toEqual([false, false])
  })

  test("honors provider retry header overrides", () => {
    const http = (headers: Record<string, string>) =>
      new HttpContext({
        url: "https://example.com",
        status: 500,
        headers,
      })

    expect(
      llm(
        new AIError.Provider({
          problem: "internal",
          message: "do not retry",
          http: http({ "x-should-retry": "false" }),
        }),
      ).isRetryable,
    ).toBeFalse()
    expect(
      llm(new AIError.InvalidRequest({ message: "retry", http: http({ "x-should-retry": "true" }) })).isRetryable,
    ).toBeTrue()
  })

  test("retries a stream that drops after a successful response that said not to retry", () => {
    expect(
      llm(
        new AIError.Network({
          message: "Connection lost while reading the response: ECONNRESET",
          transport: "http",
          operation: "read",
          code: "ECONNRESET",
          http: new HttpContext({ url: "https://example.com", status: 200, headers: { "x-should-retry": "false" } }),
        }),
      ).isRetryable,
    ).toBeTrue()
  })
})
