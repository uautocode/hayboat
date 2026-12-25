// hayboat: a change made in the interface is in force at once, not up to a second later.
import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Netguard } from "../src/netguard"
import { TuiSettingsBridge } from "../src/tui-settings"

let directory: string
let before: string | undefined

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), "hayboat-tui-settings-"))
  before = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = directory
})

afterEach(() => {
  if (before === undefined) delete process.env.OPENCODE_CONFIG_DIR
  else process.env.OPENCODE_CONFIG_DIR = before
  Netguard.install({ app: "hayboat-test", policy: { rules: [], sources: [] } })
  rmSync(directory, { recursive: true, force: true })
})

test("a host is allowed and refused again as soon as the interface says so", () => {
  Netguard.install({ app: "hayboat-test" })
  const settings = TuiSettingsBridge.make("hayboat-test")
  expect(() => Netguard.checkHost("wiki.invalid", 8443)).toThrow(Netguard.NetworkPolicyError)
  expect(settings.allowHost("wiki.invalid:8443").ok).toBe(true)
  expect(() => Netguard.checkHost("wiki.invalid", 8443)).not.toThrow()
  expect(settings.removeHost("wiki.invalid:8443").ok).toBe(true)
  expect(() => Netguard.checkHost("wiki.invalid", 8443)).toThrow(Netguard.NetworkPolicyError)
})

test("a removed model server is refused at once", () => {
  writeFileSync(
    path.join(directory, "opencode.jsonc"),
    JSON.stringify({
      providers: { lab: { server: "llamacpp", settings: { baseURL: "http://model.invalid:9030/v1" } } },
    }),
  )
  Netguard.install({ app: "hayboat-test" })
  expect(() => Netguard.checkHost("model.invalid", 9030)).not.toThrow()
  expect(TuiSettingsBridge.make("hayboat-test").removeServer("lab").ok).toBe(true)
  expect(() => Netguard.checkHost("model.invalid", 9030)).toThrow(Netguard.NetworkPolicyError)
})
