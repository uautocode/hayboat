import { expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Location } from "@opencode/core/location"
import { Model } from "@opencode/core/model"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { location } from "./fixture/location"
import { it } from "./lib/effect"

const ref = location({ directory: AbsolutePath.make("test") })
const layer = AppNodeBuilder.build(
  LayerNode.group([Provider.node, Model.node, ModelResolver.node, SessionRunnerModel.node]),
  [Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(ref)))],
)
const other = Provider.ID.make("other")

it.effect("a model's speeds are offered only while the model is", () =>
  Effect.gen(function* () {
    const providers = yield* Provider.Service
    const models = yield* Model.Service
    const base = Model.ID.make("base")
    const fast = Model.ID.make("base-fast")
    const orphan = Model.ID.make("gone-fast")
    yield* providers.transform((editor) => {
      editor.update(other, () => {})
      editor.models.update(other, base, () => {})
      editor.models.update(other, fast, (model) => {
        model.experimental = { speed: { base, id: "fast", faster: true } }
      })
      // Its model was removed, for example by a provider that does not offer it.
      editor.models.update(other, orphan, (model) => {
        model.experimental = { speed: { base: Model.ID.make("gone"), id: "fast", faster: true } }
      })
    })
    const available = () => models.available().pipe(Effect.map((list) => list.map((model) => model.id).sort()))
    expect(yield* available()).toEqual([base, fast])

    // Disabling the model, as a workspace's settings do by its ID, takes its speeds with it.
    yield* models.transform((editor) => editor.update(other, base, (model) => void (model.enabled = false)))
    expect(yield* available()).toEqual([])
  }).pipe(Effect.provide(layer)),
)
