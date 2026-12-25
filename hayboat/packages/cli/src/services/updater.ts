import { Context, Effect, Layer } from "effect"
import { parse, type ParseError } from "jsonc-parser"
import { type Policy } from "./updater-action"

export const methods = ["curl", "npm", "pnpm", "bun", "yarn", "vp", "brew", "winget"] as const

export type Method = (typeof methods)[number]
export type RunResult = { readonly type: "available" | "installed"; readonly version: string }
export type CheckResult = RunResult | { readonly type: "unavailable"; readonly message: string }

/** This build never updates itself and never contacts an update service. */
const updatesDisabled = () =>
  new UpgradeError({
    title: "hayboat does not update itself",
    detail: "This build never contacts an update service.",
    retry: "Install a newer build by hand: replace the hayboat binary with the new one.",
  })

export class UpgradeError extends Error {
  readonly title: string
  readonly detail: string
  readonly command?: string
  readonly retry: string

  constructor(
    input: {
      readonly title: string
      readonly detail: string
      readonly command?: string
      readonly retry: string
    },
    options?: ErrorOptions,
  ) {
    super(input.detail, options)
    this.name = "UpgradeError"
    this.title = input.title
    this.detail = input.detail
    this.command = input.command
    this.retry = input.retry
  }
}

export interface Interface {
  readonly run: (onInstall?: (version: string) => void) => Effect.Effect<RunResult | undefined>
  readonly check: () => Effect.Effect<CheckResult | undefined, Error>
  readonly apply: (version: string) => Effect.Effect<void, Error>
  readonly method: () => Effect.Effect<Method | undefined>
  /** Explains how to update a copy that Volta or mise manages, which `method` leaves undetected. */
  readonly managed: (version?: string) => Effect.Effect<UpgradeError | undefined, Error>
  readonly latest: (method?: Method) => Effect.Effect<string, Error>
  readonly upgrade: (method: Method, version: string) => Effect.Effect<void, Error>
  readonly removal: (
    method: Method,
  ) => { readonly command: ReadonlyArray<string>; readonly run: Effect.Effect<void, Error> } | undefined
}

export class Service extends Context.Service<Service, Interface>()("@opencode/cli/Updater") {}

export function decodePolicy(text: string): Policy | undefined {
  // The CLI only projects this host-level preference instead of initializing
  // the location-scoped server configuration graph.
  const errors: ParseError[] = []
  const input: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length || typeof input !== "object" || input === null) return
  if ("update" in input) {
    const value = input.update
    if (value === "disable" || value === "notify" || value === "auto") return value
    return
  }
  if (!("autoupdate" in input)) return
  if (input.autoupdate === false) return "disable"
  if (input.autoupdate === "notify") return "notify"
  if (input.autoupdate === true) return "auto"
}

// hayboat never updates itself and never contacts an update service. What looked up releases (OpenCode's update
// API, Homebrew, WinGet, npm), what installed them (package managers, the curl installer) and what detected a copy
// installed by one of them is removed: hayboat is installed by unpacking a release and running its install.sh.
// What remains tells the user so. `uninstall` finds no package to remove and says to remove the binary by hand.
const make = Effect.sync(() =>
  Service.of({
    run: () => Effect.succeed(undefined),
    check: () =>
      Effect.succeed({
        type: "unavailable" as const,
        message: "hayboat does not update itself. Install a newer build by hand.",
      }),
    apply: () => Effect.fail(updatesDisabled()),
    method: () => Effect.succeed(undefined),
    managed: () => Effect.succeed(undefined),
    latest: () => Effect.fail(updatesDisabled()),
    upgrade: () => Effect.fail(updatesDisabled()),
    removal: () => undefined,
  }),
)

export const layer = Layer.effect(Service, make)

export * as Updater from "./updater"
export { action, type Action, type Policy } from "./updater-action"
