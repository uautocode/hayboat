import { model as responses } from "@opencode/ai/providers/openai-compatible/responses"

/**
 * A Responses-API model for tests, built on the OpenAI-compatible provider. It stands in for the hosted OpenAI
 * provider these tests used before the fork removed it; no request leaves the test harness.
 */
export const openai = (settings: { readonly apiKey?: string } = {}) => ({
  model: (id: string) => responses(id, { baseURL: "https://api.openai.com/v1", provider: "openai", ...settings }),
})
