import { EOL } from "node:os"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"

export default Runtime.handler(
  Commands.commands.trust.commands.list,
  Effect.fn("cli.trust.list")(function* () {
    const entries = UserConfig.trusted(Netguard.configDirectory(Global.appName))
    process.stdout.write(
      (entries.length ? ["Trusted project folders:", ...entries.map((entry) => `  ${entry}`)] : ["No project is trusted."]).join(EOL) + EOL,
    )
  }),
)
