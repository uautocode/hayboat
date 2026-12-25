import { EOL } from "node:os"
import { Effect, Option } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"
import { attempt } from "../fail"

export default Runtime.handler(
  Commands.commands.trust.commands.remove,
  Effect.fn("cli.trust.remove")(function* (input) {
    const directory = Netguard.configDirectory(Global.appName)
    const edit = yield* attempt(() =>
      UserConfig.distrust(directory, Option.getOrElse(input.folder, () => process.cwd())),
    )
    if (!edit.ok) return
    const { entry, removed, by } = edit.value
    if (removed)
      process.stdout.write(
        `No longer trusted: ${entry}${EOL}Code that is already running stops when hayboat restarts: hayboat service restart${EOL}`,
      )
    if (!removed && by.length === 0) process.stdout.write(`${entry} was not trusted` + EOL)
    if (by.length === 0) return
    process.exitCode = 1
    process.stderr.write(`${entry} is still trusted through: ${by.join(", ")}` + EOL)
  }),
)
