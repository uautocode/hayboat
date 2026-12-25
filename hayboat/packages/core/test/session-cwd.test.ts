import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Environments } from "@opencode/core/environments"
import { Environment } from "@opencode/core/environment/index"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Project } from "@opencode/core/project"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { InstructionEntry } from "@opencode/core/session/instruction-entry"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionStore } from "@opencode/core/session/store"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { promptLocationNode } from "./fixture/prompt-location"
import { globalProjectNode } from "./lib/project"
import { testEffect } from "./lib/effect"

// Durable state: create, set, inherit and reload, with no filesystem or machine behind it.
const state = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      SessionProjector.node,
      SessionStore.node,
      Session.node,
      InstructionEntry.node,
    ]),
    [
      Bus.node.replace(Bus.configured({ persist: true })),
      Project.node.replace(globalProjectNode),
      LocationServiceMap.node.replace(promptLocationNode),
      SessionExecution.node.replace(SessionExecution.noopLayer),
      // Virtual directories have nothing to check on disk.
      Environments.node.replace(
        Layer.mock(Environments.Service, { availability: () => Effect.succeed({ _tag: "Cold" }) }),
      ),
    ],
  ),
)

const local = Location.Ref.make({ directory: AbsolutePath.make("/project") })
const gpu = Environment.ID.make("gpu")
const gpuCwd = { absolute: AbsolutePath.make("/work/app"), environment: { id: gpu } }
const otherGpuCwd = { absolute: AbsolutePath.make("/work/other"), environment: { id: gpu } }

describe("Session cwd", () => {
  state.effect("creates a session with a cwd and leaves Session.Info metadata clean", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const created = yield* sessions.create({ location: local, cwd: gpuCwd })

      expect(yield* sessions.cwd(created.id)).toEqual(gpuCwd)
      expect(created.metadata).toBeUndefined()
      expect((yield* sessions.get(created.id)).metadata).toBeUndefined()
    }),
  )

  state.effect("sets and clears a session's cwd", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const created = yield* sessions.create({ location: local })
      expect(yield* sessions.cwd(created.id)).toBeUndefined()

      yield* sessions.setCwd({ sessionID: created.id, cwd: gpuCwd })
      expect(yield* sessions.cwd(created.id)).toEqual(gpuCwd)

      yield* sessions.setCwd({ sessionID: created.id, cwd: undefined })
      expect(yield* sessions.cwd(created.id)).toBeUndefined()
    }),
  )

  state.effect("lets a child inherit its parent's cwd, and overrides it when given one", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const parent = yield* sessions.create({ location: local, cwd: gpuCwd })
      const inheriting = yield* sessions.create({ parentID: parent.id })
      const overriding = yield* sessions.create({ parentID: parent.id, cwd: otherGpuCwd })

      expect(yield* sessions.cwd(inheriting.id)).toEqual(gpuCwd)
      expect(yield* sessions.cwd(overriding.id)).toEqual(otherGpuCwd)
      // Inheritance is a fact at creation; the parent does not remain a later source of truth.
      yield* sessions.setCwd({ sessionID: parent.id, cwd: undefined })
      expect(yield* sessions.cwd(inheriting.id)).toEqual(gpuCwd)
    }),
  )

  state.effect("keeps experimental cwd isolated from caller metadata updates", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const created = yield* sessions.create({ location: local, cwd: gpuCwd, metadata: { source: "test" } })
      expect(yield* sessions.cwd(created.id)).toEqual(gpuCwd)
      expect(created.metadata).toEqual({ source: "test" })

      yield* sessions.setMetadata({
        sessionID: created.id,
        metadata: { source: "updated", $opencode_experimental_cwd: otherGpuCwd },
      })
      const afterMeta = yield* sessions.get(created.id)
      expect(yield* sessions.cwd(created.id)).toEqual(gpuCwd)
      expect(afterMeta.metadata).toEqual({ source: "updated" })

      yield* sessions.setCwd({ sessionID: created.id, cwd: undefined })
      const cleared = yield* sessions.get(created.id)
      expect(yield* sessions.cwd(created.id)).toBeUndefined()
      expect(cleared.metadata).toEqual({ source: "updated" })
    }),
  )
})

describe("Session cwd in a workspace environment", () => {
})

