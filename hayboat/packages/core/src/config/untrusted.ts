export * as ConfigUntrusted from "./untrusted.js"

/**
 * hayboat: a project's config as it is used when the user has not trusted the project.
 *
 * Every setting that names a program or code to run is left out. What remains is data: models, agents, permissions,
 * instructions, skills and the text of slash commands. The two classes mark where an entry came from, for the readers
 * that find code in a folder (plugins) or in text (shell commands inside a slash command).
 */
import { Directory, Document, Info } from "@opencode/schema/config"
import type { ConfigProvider } from "@opencode/schema/config/provider"
import { AISDKNative } from "../aisdk-native.js"
import { ProviderPackages } from "../provider-packages.js"

export class UntrustedDocument extends Document {}
export class UntrustedDirectory extends Directory {}

export function isUntrusted(entry: unknown) {
  return entry instanceof UntrustedDocument || entry instanceof UntrustedDirectory
}

// Any other package is a file or an npm package, loaded into this process.
function runsCode(specifier: string | undefined) {
  return specifier !== undefined && ProviderPackages.get(AISDKNative.packageName(specifier)) === undefined
}

function providerRunsCode(provider: ConfigProvider.Info) {
  return runsCode(provider.package) || Object.values(provider.models ?? {}).some((model) => runsCode(model.package))
}

/** The document without the settings that run something, and the names of those settings. */
export function restrict(document: Document) {
  const info = document.info
  const unsafe = new Set(
    Object.entries(info.providers ?? {}).flatMap(([id, provider]) => (providerRunsCode(provider) ? [id] : [])),
  )
  const ignored = [
    ...(info.plugins?.length ? ["plugins"] : []),
    ...(Object.keys(info.mcp?.servers ?? {}).length ? ["mcp"] : []),
    ...(info.formatter ? ["formatter"] : []),
    ...(info.lsp ? ["lsp"] : []),
    ...(info.shell ? ["shell"] : []),
    ...(Object.keys(info.identities ?? {}).length ? ["identities"] : []),
    ...[...unsafe].map((id) => `providers.${id}`),
  ]
  return {
    ignored,
    document: new UntrustedDocument({
      type: "document",
      path: document.path,
      info: new Info({
        ...info,
        plugins: undefined,
        mcp: undefined,
        // Turning formatters off runs nothing; turning them on runs the project's own copies.
        formatter: info.formatter === false ? false : undefined,
        lsp: info.lsp === false ? false : undefined,
        shell: undefined,
        identities: undefined,
        trusted_projects: undefined,
        providers:
          info.providers && Object.fromEntries(Object.entries(info.providers).filter(([id]) => !unsafe.has(id))),
      }),
    }),
  }
}
