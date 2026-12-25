import { AIError, ToolFailure, type FinishReason } from "@opencode/ai/effect"
import { Tool } from "@opencode/schema/tool"
import { SessionError } from "@opencode/schema/session-error"
import { PlatformError } from "effect"
import { AppProcess } from "@opencode/util/process"
import { Environment } from "../environment/index.js"
import { EnvironmentPath } from "../environment/path.js"
import { Permission } from "../permission.js"
import { Integration } from "../integration.js"
import { AgentNotFoundError, StepFailedError } from "./error.js"
import { ModelResolver } from "../model-resolver.js"
import { ModelRetry } from "../model-retry.js"
import { Workspace } from "../workspace.js"
import { SessionRunnerModel } from "./runner/model.js"

const CERTIFICATE_HINT =
  "\n\nIf this certificate is trusted elsewhere, the OpenCode background service may have started before it changed. " +
  "Set the CA with `hayboat service set env NODE_EXTRA_CA_CERTS <pem>`, then run `hayboat service restart`."

export function toSessionError(cause: unknown): SessionError.Error {
  if (cause instanceof AIError) {
    const reason = cause.reason
    if (reason._tag === "Network" && ModelRetry.isUnreachable(cause)) return unreachable(reason)
    return providerError(legacyNames(reason).type, reason)
  }
  if (cause instanceof Permission.BlockedError) return { type: "permission.rejected", message: cause.message }
  if (cause instanceof Permission.CorrectedError) return { type: "permission.rejected", message: cause.feedback }
  if (cause instanceof ToolFailure || cause instanceof Tool.Error) {
    if (cause.error === undefined) return { type: "tool.execution", message: cause.message }
    // A machine failure says why, however the tool wrapped it; every other cause keeps the tool's curated message.
    const machine = machineMessage(cause.error)
    if (machine !== undefined) return { type: "tool.execution", message: machine }
    // The canonical error is the sole model-visible representation, so a cause
    // with no message must not erase the tool's curated failure message.
    const unwrapped = toSessionError(cause.error)
    return unwrapped.message === "" ? { ...unwrapped, type: "tool.execution", message: cause.message } : unwrapped
  }
  if (cause instanceof StepFailedError) return cause.error
  if (cause instanceof ModelResolver.UnsupportedCompactionError)
    return { type: "provider.unsupported-operation", message: cause.message }
  if (cause instanceof AgentNotFoundError) return { type: "unknown", message: cause.message }
  if (
    cause instanceof SessionRunnerModel.ModelNotSelectedError ||
    cause instanceof SessionRunnerModel.ModelUnavailableError ||
    cause instanceof ModelResolver.VariantUnavailableError ||
    cause instanceof ModelResolver.UnsupportedPackageError ||
    cause instanceof ModelResolver.ModelConfigurationError ||
    cause instanceof ModelResolver.ModelInitializationError ||
    cause instanceof ModelResolver.UnresolvedProviderVariablesError
  )
    return { type: "provider.no-route", message: cause.message }
  if (cause instanceof Integration.AuthorizationError) return { type: "provider.auth", message: cause.message }
  return { type: "unknown", message: cause instanceof Error ? cause.message : String(cause) }
}

/**
 * The names an `AIError` reason had before each failure kind got its own tag: its reason tag (span `error.type`), its
 * kind (logs) and its session error type. Session events, spans and logs keep them, since dashboards and alerts query
 * those values.
 */
export function legacyNames(reason: AIError["reason"]): { tag: string; kind: string; type: string } {
  switch (reason._tag) {
    case "RateLimit":
      return { tag: "RateLimit", kind: "rate-limit", type: "provider.rate-limit" }
    case "QuotaExceeded":
      return { tag: "QuotaExceeded", kind: "quota-exceeded", type: "provider.quota" }
    case "ContextOverflow":
      return { tag: "InvalidRequest", kind: "context-overflow", type: "provider.invalid-request" }
    case "PayloadTooLarge":
      return { tag: "InvalidRequest", kind: "payload-too-large", type: "provider.invalid-request" }
    case "MediaLimit":
      return { tag: "InvalidRequest", kind: "media-limit", type: "provider.invalid-request" }
    case "InvalidReasoning":
      return { tag: "InvalidRequest", kind: "invalid-reasoning", type: "provider.invalid-request" }
    case "InvalidRequest":
      return { tag: "InvalidRequest", kind: "invalid-request", type: "provider.invalid-request" }
    case "Authentication":
      return { tag: "Authentication", kind: "auth", type: "provider.auth" }
    case "ContentFilter":
      return { tag: "ContentPolicy", kind: "content-filter", type: "provider.content-filter" }
    case "Provider":
      if (reason.problem === "internal") return { tag: "ProviderInternal", kind: "provider", type: "provider.internal" }
      if (reason.problem === "unknown") return { tag: "UnknownProvider", kind: "provider", type: "provider.unknown" }
      return { tag: "InvalidProviderOutput", kind: "provider", type: "provider.invalid-output" }
    case "InvalidOutput":
      return { tag: "InvalidProviderOutput", kind: "invalid-output", type: "provider.invalid-output" }
    // Only a job's poll deadline was a timeout of its own; an HTTP timeout was a transport failure.
    case "Timeout":
      if (reason.scope === "poll") return { tag: "Timeout", kind: "timeout", type: "provider.timeout" }
      return { tag: "Transport", kind: "timeout", type: "provider.transport" }
    case "Network":
      return { tag: "Transport", kind: "network", type: "provider.transport" }
    case "Unsupported":
      return { tag: "UnsupportedOperation", kind: "unsupported", type: "provider.unsupported-operation" }
    // Raised while a model is made, before any request, so it reads like any other failure to start.
    case "ProviderConfiguration":
      return { tag: "ProviderConfiguration", kind: "provider-configuration", type: "unknown" }
    // Only calls that need a complete answer (`ai.text`, media) fail this way; sessions use `generate`.
    case "Incomplete":
      return { tag: "Incomplete", kind: "incomplete", type: incompleteType[reason.finish.reason] }
    // Only media job results fail this way, and sessions don't read them.
    case "JobIncomplete":
      return { tag: "JobIncomplete", kind: "job-incomplete", type: "provider.invalid-request" }
    default: {
      const exhaustive: never = reason
      return exhaustive
    }
  }
}

const incompleteType = {
  length: "output-limit",
  "content-filter": "provider.content-filter",
  "tool-calls": "provider.invalid-output",
  error: "provider.unknown",
  unknown: "provider.invalid-output",
  stop: "provider.invalid-output",
} satisfies Record<FinishReason, string>

export function contentFilterError(summary: string, detail: string | undefined): SessionError.Error {
  return { type: "provider.content-filter", message: detail ? `${summary}: ${detail}` : summary }
}

// Names the network as the problem, so a DNS outage doesn't read like a broken model or provider.
function unreachable(reason: AIError["reason"]): SessionError.Error {
  const host = "url" in reason && reason.url !== undefined ? URL.parse(reason.url)?.hostname : undefined
  return {
    ...providerError("provider.transport", reason),
    message: `Can't reach ${host || "the provider"}. Check the network connection. (${reason.message})`,
  }
}

function providerError(type: string, reason: AIError["reason"]): SessionError.Error {
  const status = reason.http?.status
  const retryAfterMs = "retryAfterMs" in reason ? reason.retryAfterMs : undefined
  const message = reason.message
  return {
    type,
    message: ModelRetry.isCertificateFailure(reason) ? message + CERTIFICATE_HINT : message,
    ...(status === undefined ? {} : { status }),
    ...(reason.body === undefined ? {} : { response: { body: reason.body } }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  }
}

/**
 * The message of a failure to reach a named environment (an unknown name, a missing workspace), through the
 * wrappers a tool may have put around it. A local failure has no such error in its cause, so its text is untouched.
 */
const machineMessage = (error: unknown): string | undefined => {
  if (
    error instanceof EnvironmentPath.NotFound ||
    error instanceof Workspace.NotFound ||
    error instanceof EnvironmentPath.NotAbsolute
  )
    return error.message
  if (
    error instanceof Environment.Failed ||
    error instanceof AppProcess.AppProcessError ||
    error instanceof PlatformError.PlatformError
  )
    return machineMessage(error.cause)
}
