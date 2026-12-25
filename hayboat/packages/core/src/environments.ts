export * as Environments from "./environments.js"

import type { Availability } from "@opencode/schema/environment"
import { CrossSpawnSpawner } from "@opencode/util/cross-spawn-spawner"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer } from "effect"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import { EnvironmentHost } from "./environment/host.js"
import { Environment } from "./environment/index.js"
import { EnvironmentPath } from "./environment/path.js"
import { Workspace } from "./workspace.js"

export interface Interface {
  /**
   * Total lookup for any environment ID: local or a workspace sandbox. hayboat has no paired machines, so
   * any other ID returns a handle that fails every operation instead of falling back to the host.
   * Never boots a Location and never holds a workspace lease longer than one operation.
   */
  readonly get: (id: Environment.ID) => Effect.Effect<Environment.Interface>
  /**
   * Strict lookup for an environment ID typed by a user or model.
   * Fails immediately with NotFound when the environment does not exist, without waking lazy sandboxes.
   */
  readonly lookup: (id: Environment.ID) => Effect.Effect<Environment.Interface, EnvironmentPath.NotFound | Workspace.NotFound>
  /** Whether an environment prefix is known (local or a registered workspace). */
  readonly has: (id: Environment.ID) => Effect.Effect<boolean>
  /** Whether an environment can take work right now, asked without waking a cold sandbox. */
  readonly availability: (id: Environment.ID) => Effect.Effect<Availability>
}

export type { Availability }

const ready: Availability = { _tag: "Ready" }
const cold: Availability = { _tag: "Cold" }

export class Service extends Context.Service<Service, Interface>()("@opencode/Environments") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const host = yield* EnvironmentHost.Service
    const spawner = yield* ChildProcessSpawner
    const workspaces = yield* Workspace.Service
    const local = host.available ? Environment.local(spawner) : Environment.bare(spawner)

    // Workspace.connect builds a lazy per-operation driver without waking or provisioning here.
    const sandbox = (id: Workspace.ID) =>
      Effect.map(workspaces.connect(id), (driver) => Environment.workspace(id, driver))

    return Service.of({
      get: Effect.fn("Environments.get")(function* (id: Environment.ID) {
        if (id === Environment.localID) return local
        if (Workspace.isID(id)) return yield* sandbox(id)
        return Environment.unavailable(id, new EnvironmentPath.NotFound({ machine: id }))
      }),
      lookup: Effect.fn("Environments.lookup")(function* (id: Environment.ID) {
        if (id === Environment.localID) return local
        if (Workspace.isID(id)) {
          if (!(yield* workspaces.exists(id))) return yield* new Workspace.NotFound({ workspaceID: id })
          return yield* sandbox(id)
        }
        return yield* new EnvironmentPath.NotFound({ machine: id })
      }),
      has: Effect.fn("Environments.has")(function* (id: Environment.ID) {
        if (id === Environment.localID) return true
        if (Workspace.isID(id)) return yield* workspaces.exists(id)
        return false
      }),
      availability: Effect.fn("Environments.availability")(function* (id: Environment.ID) {
        if (id === Environment.localID) return ready
        if (Workspace.isID(id)) {
          if (yield* workspaces.connected(id)) return ready
          if (yield* workspaces.exists(id)) return cold
          return { _tag: "Unavailable", error: new Workspace.NotFound({ workspaceID: id }) }
        }
        return { _tag: "Unavailable", error: new EnvironmentPath.NotFound({ machine: id }) } satisfies Availability
      }),
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [EnvironmentHost.node, CrossSpawnSpawner.node, Workspace.node],
})
