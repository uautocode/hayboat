import { EOL } from "node:os"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"
import { attempt } from "../fail"

export default Runtime.handler(
  Commands.commands.models.commands.remove,
  Effect.fn("cli.models.remove")(function* (input) {
    const directory = Netguard.configDirectory(Global.appName)
    const result = yield* attempt(() => ({
      known: UserConfig.servers(directory),
      changed: UserConfig.removeServer(directory, input.name),
    }))
    if (!result.ok) return
    const { known, changed } = result.value
    if (changed.length) return void process.stdout.write(`Model server "${input.name}" removed from ${changed.join(", ")}${EOL}`)
    process.exitCode = 1
    process.stderr.write(
      [
        `No model server is named "${input.name}".`,
        known.length ? `Configured: ${known.map((item) => item.id).join(", ")}` : "None is configured.",
      ].join(EOL) + EOL,
    )
  }),
)
