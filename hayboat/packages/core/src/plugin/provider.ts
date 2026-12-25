import { LlamaCppPlugin } from "./provider/llamacpp.js"
import { LMStudioPlugin } from "./provider/lmstudio.js"
import { OllamaPlugin } from "./provider/ollama.js"
import { VLLMPlugin } from "./provider/vllm.js"
import { OpenAIServerPlugin } from "./provider/openai-server.js"
import { ServersPlugin } from "./provider/servers.js"
import type { PluginInternal } from "./internal.js"

// Model servers the user runs: one provider per kind of server, and the providers the config gives to a kind
// with `server` (see provider/servers.ts).
export const ProviderPlugins: PluginInternal.InternalPlugin[] = [
  LlamaCppPlugin,
  LMStudioPlugin,
  OllamaPlugin,
  VLLMPlugin,
  OpenAIServerPlugin,
  ServersPlugin,
]
