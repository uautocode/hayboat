import { expect, test } from "bun:test"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Variant } from "@opencode/core/variant"

const model = (packageName: string, modelID: string, output?: number, providerID = "test") => {
  const result = Model.Info.default(Provider.ID.make(providerID), Model.ID.make(modelID)) as Model.MutableInfo
  result.package = packageName
  result.modelID = Model.ID.make(modelID)
  if (output !== undefined) result.limit = { ...result.limit, output }
  return Model.Info.make(result)
}

const resolve = (input: Model.Info, supports: readonly Variant.Support[]) =>
  Variant.resolve(input, supports).map((item) => ({ ...item, id: String(item.id) }))

test.each(["@jerome-benoit/sap-ai-provider-v2", "@jerome-benoit/sap-ai-provider"])(
  "spells SAP AI Core effort and budget variants for %s",
  (packageName) => {
    const pkg = Provider.aisdk(packageName)
    expect(resolve(model(pkg, "gpt-5"), [{ type: "effort", values: ["low", "high"] }])).toEqual([
      { id: "low", settings: { modelParams: { reasoning_effort: "low" } } },
      { id: "high", settings: { modelParams: { reasoning_effort: "high" } } },
    ])
    expect(resolve(model(pkg, "gemini-2.5-flash", 20_000), [{ type: "budget_tokens", min: 0, max: 16_000 }])).toEqual([
      { id: "high", settings: { modelParams: { thinkingConfig: { includeThoughts: true, thinkingBudget: 8000 } } } },
      { id: "max", settings: { modelParams: { thinkingConfig: { includeThoughts: true, thinkingBudget: 16000 } } } },
    ])
  },
)

test("spells GitLab Duo variants for gitlab-ai-provider routes", () => {
  const pkg = Provider.aisdk("gitlab-ai-provider")
  const gitlab = (id: string, output?: number) => model(pkg, id, output, "gitlab")

  expect(
    resolve(gitlab("duo-chat-opus-5-5"), [{ type: "effort", values: ["low", "medium", "high", "xhigh", "max"] }]),
  ).toEqual(
    ["low", "medium", "high", "xhigh", "max"].map((effort) => ({
      id: effort,
      settings: { thinking: { type: "adaptive", effort } },
    })),
  )

  expect(
    resolve(gitlab("duo-chat-sonnet-5"), [{ type: "toggle" }, { type: "effort", values: ["low", "max"] }]),
  ).toEqual([
    { id: "none", settings: { thinking: { type: "disabled" } } },
    { id: "low", settings: { thinking: { type: "adaptive", effort: "low" } } },
    { id: "max", settings: { thinking: { type: "adaptive", effort: "max" } } },
  ])

  expect(resolve(gitlab("duo-chat-fable-5-1"), [{ type: "toggle" }, { type: "effort", values: ["high"] }])).toEqual([
    { id: "high", settings: { thinking: { type: "adaptive", effort: "high" } } },
  ])

  expect(resolve(gitlab("duo-chat-opus-4-5", 64_000), [{ type: "effort" }])).toEqual([
    { id: "high", settings: { thinking: { type: "enabled", budgetTokens: 16_000 } } },
    { id: "max", settings: { thinking: { type: "enabled", budgetTokens: 31_999 } } },
  ])

  expect(resolve(gitlab("duo-chat-gpt-6-sol"), [{ type: "effort", values: ["none", "low", "max"] }])).toEqual([
    { id: "none", settings: { reasoningEffort: "none" } },
    { id: "low", settings: { reasoningEffort: "low" } },
    { id: "max", settings: { reasoningEffort: "max" } },
  ])

  expect(resolve(gitlab("duo-chat-gpt-5-3-codex"), [{ type: "effort", values: ["low"] }])).toEqual([
    { id: "low", settings: { reasoningEffort: "low" } },
  ])

  expect(resolve(gitlab("duo-chat-gpt-5-4"), [])).toEqual([])
  expect(resolve(gitlab("duo-workflow-opus-5-5"), [{ type: "effort" }])).toEqual([])
})

test("spells reasoning variants for every bundled native package", () => {
  const supports: Variant.Support[] = [{ type: "toggle" }, { type: "effort" }, { type: "budget_tokens" }]
  // Image and decision APIs have no reasoning setting, except Gemini's, which has a spelling.
  // `@opencode/ai/providers/opencode` routes across six language APIs via its bundled catalog; Core's OpenCode models
  // name each protocol's package directly instead of using a single variant spelling here.
  const missing = Array.from(Provider.builtinPackages).filter(
    (packageName) =>
      packageName !== "@opencode/ai/providers/opencode" &&
      !/\/(images|videos|decisions|embeddings|speech|transcriptions)$/.test(packageName) &&
      Variant.resolve(model(packageName, "test-model", 32_000), supports).length === 0,
  )
  expect(missing).toEqual([])
})

test("reads models.dev v2 reasoning as variant support", () => {
  expect(Variant.supports({ supported: false })).toEqual([])
  expect(Variant.supports({ supported: true })).toEqual([])
  expect(
    Variant.supports({ supported: true, toggle: true, effort: ["default", "low"], budget: { min: 1024, max: 8000 } }),
  ).toEqual([{ type: "toggle" }, { type: "effort", values: ["low"] }, { type: "budget_tokens", min: 1024, max: 8000 }])
})
