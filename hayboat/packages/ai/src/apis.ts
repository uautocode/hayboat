import type { Api } from "./api.js"
import { OpenAIChat } from "./protocols/openai-chat.js"
import { OpenAIEmbeddings } from "./protocols/openai-embeddings.js"
import { OpenAIImages } from "./protocols/openai-images.js"
import { OpenResponses } from "./protocols/open-responses.js"
import { SystemOne } from "./protocols/system-one.js"

// Each is shown by name and kind only: how it encodes requests and reaches its host stays internal.
const chatCompletions: Api.Public<typeof OpenAIChat.api> = OpenAIChat.api
const responses: Api.Public<typeof OpenResponses.api> = OpenResponses.api
const openAIImages: Api.Public<typeof OpenAIImages.api> = OpenAIImages.api
const openAIEmbeddings: Api.Public<typeof OpenAIEmbeddings.api> = OpenAIEmbeddings.api
const systemOne: Api.Public<typeof SystemOne.api> = SystemOne.api

/**
 * The wire APIs to build a provider from: `Provider.make({ apis: { language: ChatCompletions } })`. Each is named after
 * the API it serves; `api.with({ baseURL, ... })` sets what one host changes.
 */
export {
  chatCompletions as ChatCompletions,
  responses as Responses,
  openAIImages as OpenAIImages,
  openAIEmbeddings as OpenAIEmbeddings,
  systemOne as SystemOne,
}
