import { EOL } from "node:os"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"

export default Runtime.handler(
  Commands.commands.network.commands.list,
  Effect.fn("cli.network.list")(function* () {
    const lines = Netguard.describe(Netguard.load(Global.appName))
    process.stdout.write(["hayboat may connect to:", ...lines.map((line) => `  ${line}`)].join(EOL) + EOL)
    const warnings = UserConfig.exposed(Netguard.configDirectory(Global.appName))
    if (warnings.length) process.stderr.write(warnings.join(EOL) + EOL)
  }),
)
