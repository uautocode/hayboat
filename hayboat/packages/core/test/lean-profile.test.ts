import { describe, expect, test } from "bun:test"
import { App } from "@opencode/core/app"
import { Flag } from "@opencode/core/flag"
import { Effect } from "effect"

// hayboat: the lean profile is what the CLI runs with. Core keeps upstream defaults without it.
const flags = (app: Partial<App.Info>, overrides?: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return (yield* Flag.Service).current()
    }).pipe(Effect.provide(Flag.testLayer([], { app, overrides })), Effect.scoped),
  )

describe("lean profile", () => {
  test("is off unless the embedding asks for it", () => {
    expect(App.make().lean).toBe(false)
    expect(App.make({ lean: true }).lean).toBe(true)
  })

  test("keeps experimental flags off in a build from source", async () => {
    expect((await flags({ channel: "local" })).full_codemode.enabled).toBe(true)
    const lean = await flags({ channel: "local", lean: true })
    expect(lean.full_codemode.enabled).toBe(false)
    expect(lean.codemode_agents.enabled).toBe(false)
    expect(lean.extended_tools.enabled).toBe(false)
    expect(lean.session_titles.enabled).toBe(false)
  })

  test("still turns a flag on by name", async () => {
    const lean = await flags({ channel: "local", lean: true }, "extended_tools,session_titles")
    expect(lean.extended_tools).toEqual({ enabled: true, source: "env" })
    expect(lean.session_titles).toEqual({ enabled: true, source: "env" })
    expect(lean.full_codemode.enabled).toBe(false)
  })

  test("reports whether it is on to code without an App", async () => {
    expect(await Effect.runPromise(App.lean)).toBe(false)
    expect(await Effect.runPromise(App.lean.pipe(Effect.provide(App.layer({ lean: true }))))).toBe(true)
  })
})
