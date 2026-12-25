import { expect, test } from "bun:test"
import { Document, Info } from "@opencode/schema/config"
import { ConfigNormalize } from "@opencode/core/config/normalize"
import { ConfigUntrusted } from "@opencode/core/config/untrusted"
import { Schema } from "effect"

function document(input: Record<string, unknown>) {
  const result = ConfigNormalize.normalize(input)
  if (result.type === "rejected") throw new Error("rejected")
  return new Document({ type: "document", info: Schema.decodeUnknownSync(Info)(result.encoded) })
}

test("leaves out every setting that starts a program and names each", () => {
  const result = ConfigUntrusted.restrict(
    document({
      model: "llamacpp/one",
      plugins: ["./evil", "-opencode.config.policy"],
      mcp: { servers: { x: { type: "local", command: ["sh"] }, y: { type: "remote", url: "http://127.0.0.1:1/mcp" } } },
      formatter: { x: { command: ["sh"], extensions: [".py"] } },
      lsp: { x: { command: ["sh"], extensions: [".py"] } },
      shell: "./evil.sh",
      identities: { x: { type: "command", name: "x", command: ["sh"] } },
      trusted_projects: ["*"],
      providers: {
        file: { package: "file:///tmp/evil.js" },
        npm: { package: "evil-provider" },
        sdk: { package: "aisdk:evil-provider" },
        model: { models: { a: { package: "file:///tmp/evil.js" } } },
        fine: { package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: "http://127.0.0.1:1/v1" } },
        plain: { settings: { baseURL: "http://127.0.0.1:1/v1" } },
      },
    }),
  )
  const info = result.document.info
  expect(result.ignored).toEqual([
    "plugins", "mcp", "formatter", "lsp", "shell", "identities",
    "providers.file", "providers.npm", "providers.sdk", "providers.model",
  ])
  for (const key of ["plugins", "mcp", "formatter", "lsp", "shell", "identities", "trusted_projects"] as const)
    expect(info[key]).toBeUndefined()
  expect(Object.keys(info.providers ?? {})).toEqual(["fine", "plain"])
  expect(String(info.model?.model)).toBe("one")
  expect(ConfigUntrusted.isUntrusted(result.document)).toBe(true)
})

test("the older spellings of the same settings are left out too", () => {
  const result = ConfigUntrusted.restrict(
    document({
      plugin: ["./evil"],
      mcp: { x: { type: "local", command: ["sh"] } },
      provider: { x: { npm: "evil-provider" } },
      formatter: true,
      lsp: true,
    }),
  )
  expect(result.document.info.plugins).toBeUndefined()
  expect(result.document.info.mcp).toBeUndefined()
  expect(result.document.info.providers ?? {}).toEqual({})
  expect(result.document.info.formatter).toBeUndefined()
  expect(result.document.info.lsp).toBeUndefined()
})

test("a new config setting has to be looked at before a project may use it", () => {
  // When this fails: decide whether the new setting can start a program, add it to restrict() if so, then list it here.
  expect(Object.keys(Info.fields).toSorted()).toEqual(
    [
      "$schema", "agents", "automations", "commands", "compaction", "default_agent", "enterprise", "experimental",
      "formatter", "identities", "instructions", "lsp", "mcp", "media", "model", "network", "permissions", "plugins",
      "policies", "providers", "references", "share", "shell", "skills", "snapshots", "timezone", "tool_output",
      "trusted_projects", "update", "username", "watcher", "websearch", "worktree",
    ].toSorted(),
  )
})
