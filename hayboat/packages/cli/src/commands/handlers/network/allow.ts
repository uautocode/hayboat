import { EOL } from "node:os"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"
import { attempt } from "../fail"

export default Runtime.handler(
  Commands.commands.network.commands.allow,
  Effect.fn("cli.network.allow")(function* (input) {
    const directory = Netguard.configDirectory(Global.appName)
    const edit = yield* attempt(() => UserConfig.allow(directory, input.hosts))
    if (!edit.ok) return
    const result = edit.value
    const lines = [
      ...result.added.map((entry) => `Allowed ${entry}`),
      ...result.present.map((entry) => `${entry} was already allowed`),
      ...(result.added.length ? [`Saved in ${result.file}. A running hayboat sees the change within a few seconds.`] : []),
    ]
    if (lines.length) process.stdout.write(lines.join(EOL) + EOL)
    if (result.invalid.length === 0) return
    process.exitCode = 1
    process.stderr.write(
      [
        ...result.invalid.map((entry) => `"${entry}" is not a host. It was not added.`),
        "Give a host name, *.suffix, or an IPv4 range such as 10.50.0.0/16, each with an optional :port.",
      ].join(EOL) + EOL,
    )
  }),
)
