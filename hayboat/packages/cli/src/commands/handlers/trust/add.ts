import { EOL } from "node:os"
import { Effect, Option } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"
import { attempt } from "../fail"

export default Runtime.handler(
  Commands.commands.trust.commands.add,
  Effect.fn("cli.trust.add")(function* (input) {
    const directory = Netguard.configDirectory(Global.appName)
    const edit = yield* attempt(() =>
      UserConfig.trust(directory, Option.getOrElse(input.folder, () => process.cwd())),
    )
    if (!edit.ok) return
    const lines = edit.value.added
      ? [
          `Trusted ${edit.value.entry}`,
          "Plugins, MCP servers and other programs set by this project, and by anything inside it, now run without asking.",
          `Saved in ${edit.value.file}. Restart an open interface to load the project's interface plugins.`,
        ]
      : [`${edit.value.entry} was already trusted`]
    process.stdout.write(lines.join(EOL) + EOL)
  }),
)
