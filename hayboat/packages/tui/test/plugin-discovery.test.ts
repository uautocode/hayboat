import { expect, test } from "bun:test"
import { mergePluginTargets } from "../src/plugin/discovery"

test("deduplicates equivalent local plugin targets while retaining the final source", () => {
  const directory = "/project"
  const discovered = { entry: "/project/.opencode/plugins/example", install: true, optional: true }
  const server = { entry: "./.opencode/plugins/example", install: false, optional: true }

  expect(mergePluginTargets([discovered, server], directory)).toEqual([server])
})

test("preserves the first target position when a later source overrides it", () => {
  const first = { entry: "example", install: true, optional: true }
  const other = { entry: "other", install: true, optional: true }
  const configured = { entry: { package: "example", options: { enabled: true } }, install: true, optional: false }

  expect(mergePluginTargets([first, other, configured], "/project")).toEqual([configured, other])
})

test("looks for plugins in a project's folder only when the project is trusted", async () => {
  const { mkdtemp, mkdir, rm, realpath } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const path = await import("node:path")
  const { localPluginDirectories } = await import("../src/plugin/discovery")
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "tui-trust-")))
  try {
    const project = path.join(root, "project")
    await mkdir(path.join(project, ".git"), { recursive: true })
    await mkdir(path.join(project, ".opencode"))
    expect(await localPluginDirectories(project, "/config")).toEqual(["/config/plugins"])
    expect(await localPluginDirectories(project, "/config", [project])).toEqual([
      "/config/plugins",
      path.join(project, ".opencode/plugins"),
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
