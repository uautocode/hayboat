import { EOL } from "node:os"
import { Effect, Option } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"
import { attempt, stop } from "../fail"

export default Runtime.handler(
  Commands.commands.models.commands.add,
  Effect.fn("cli.models.add")(function* (input) {
    const directory = Netguard.configDirectory(Global.appName)
    const apiKey = Option.getOrUndefined(input.key)
    const asked = Option.getOrUndefined(input.kind)
    if (!UserConfig.parseAddress(input.address))
      return stop(`"${input.address}" is not an address. Give one such as http://10.0.0.5:8080`)
    const found = yield* Effect.promise(() => UserConfig.detect(input.address, { apiKey }))
    const kind = asked ?? found.kind
    if (!kind)
      return stop(
        [
          `No model server answered: ${found.status}.`,
          "Nothing was saved. To save the address anyway, say what the server is with --kind " +
            `(${UserConfig.kindNames.join(", ")}).`,
        ].join(EOL),
      )
    const result = yield* attempt(() =>
      UserConfig.addServer(directory, { kind, baseURL: found.baseURL, id: Option.getOrUndefined(input.name), apiKey }),
    )
    if (!result.ok) return
    const saved = result.value
    const lines = [
      `${UserConfig.kinds[kind].name} server ${found.baseURL} saved as "${saved.id}" in ${saved.file}`,
      ...(saved.replaced ? [`It replaces ${saved.replaced}.`] : []),
      ...(found.kind && asked && found.kind !== asked
        ? [`Note: the server answers like ${UserConfig.kinds[found.kind].name}, and was saved as ${UserConfig.kinds[asked].name} as asked.`]
        : []),
      found.kind === undefined
        ? `The server does not answer now (${found.status}). Its models appear once it does.`
        : found.models.length
          ? `Models: ${found.models.map((model) => `${saved.id}/${model}`).join(", ")}`
          : "The server answers but has no model loaded.",
      ...(kind === "openai"
        ? [
            "An OpenAI-compatible server does not say how large its context is. Set it when it is not the default:",
            `  "providers": { "${saved.id}": { "models": { "MODEL": { "limit": { "context": 32768 } } } } }`,
          ]
        : []),
      "A running hayboat sees the change within a few seconds.",
    ]
    process.stdout.write(lines.join(EOL) + EOL)
  }),
)
