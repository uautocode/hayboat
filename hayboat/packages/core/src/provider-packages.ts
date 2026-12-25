export * as ProviderPackages from "./provider-packages.js"

import { AISDKNative } from "./aisdk-native.js"
import {
  GENERATED_PROVIDER_PACKAGES,
  type AuthKind,
  type GeneratedProviderPackage,
} from "./provider-packages.generated.js"

export type { AuthKind, GeneratedProviderPackage }
export type Spec = GeneratedProviderPackage

/**
 * Legacy `@opencode/ai/providers/*` paths removed from `@opencode/ai` that existing user configs,
 * Copilot routes, and catalogs may still name. Each maps to its replacement generated entrypoint.
 */
export const aliases: Readonly<Record<string, string>> = {
  "@opencode/ai/providers/openai-compatible-responses": "@opencode/ai/providers/openai-compatible/responses",
}

/** Native `@opencode/ai/providers/*` entrypoints bundled with Core and loadable by name from config. */
export const all: ReadonlySet<string> = new Set([
  ...Object.keys(GENERATED_PROVIDER_PACKAGES),
  ...Object.keys(aliases),
])

function resolveExact(specifier: string | undefined): string | undefined {
  if (specifier === undefined) return undefined
  return Object.hasOwn(aliases, specifier) ? aliases[specifier] : specifier
}

/** Generated metadata for an exact bundled `@opencode/ai/providers/*` specifier (plus legacy aliases). */
export function get(specifier: string | undefined): GeneratedProviderPackage | undefined {
  const key = resolveExact(specifier)
  if (key === undefined || !Object.hasOwn(GENERATED_PROVIDER_PACKAGES, key)) return undefined
  return GENERATED_PROVIDER_PACKAGES[key]
}

/** Lazy module loader for a bundled `@opencode/ai/providers/*` specifier (accepts old `@opencode-ai/ai/` scope). */
export function load(specifier: string): (() => Promise<unknown>) | undefined {
  return get(AISDKNative.packageName(specifier))?.load
}

// The bundled packages a provider without a key may use: a model server on the user's own network usually has none.
const KEYLESS_ALLOWLIST: ReadonlySet<string> = new Set([
  "@opencode/ai/providers/openai-compatible",
  "@opencode/ai/providers/openai-compatible/decisions",
  "@opencode/ai/providers/openai-compatible/transcriptions",
])

/**
 * Whether an enabled provider without credentials gets `apiKey: false` (keyless host).
 * Derived `auth` guarantees only API-key/auth-token packages qualify; `openai`/`azure` allow all subpaths,
 * while other providers stay scoped to `KEYLESS_ALLOWLIST` for exact parity with pre-refactor behavior.
 */
export function usesAPIKeyAuth(specifier: string | undefined): boolean {
  const name = AISDKNative.packageName(specifier)
  if (name === undefined) return false
  const spec = get(name)
  if (!spec || (spec.auth !== "api-key" && spec.auth !== "auth-token")) return false
  if (spec.provider === "openai" || spec.provider === "azure") return true
  return KEYLESS_ALLOWLIST.has(name)
}

/** Which credential setting key receives an OAuth token for a normalized `@opencode/ai` specifier. */
export function oauthTokenKey(specifier: string): "authToken" | "accessToken" | "apiKey" {
  // Preserve pre-refactor behavior for the legacy hyphenated path until a separate fix updates it.
  if (specifier === "@opencode/ai/providers/google-vertex-messages") return "apiKey"
  const auth = get(specifier)?.auth
  if (auth === "auth-token") return "authToken"
  if (auth === "access-token") return "accessToken"
  return "apiKey"
}