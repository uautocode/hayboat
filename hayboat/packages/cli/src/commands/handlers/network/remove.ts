import { EOL } from "node:os"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"
import { attempt } from "../fail"

export default Runtime.handler(
  Commands.commands.network.commands.remove,
  Effect.fn("cli.network.remove")(function* (input) {
    const directory = Netguard.configDirectory(Global.appName)
    const edit = yield* attempt(() => UserConfig.disallow(directory, input.hosts))
    if (!edit.ok) return
    const result = edit.value
    if (result.removed.length)
      process.stdout.write(
        [
          ...result.removed.map((entry) => `Removed ${entry}`),
          "A running hayboat sees the change within a few seconds.",
        ].join(EOL) + EOL,
      )
    if (result.missing.length === 0) return
    process.exitCode = 1
    // A host can be allowed without being on the list: a model or MCP server's own address, or the environment.
    const sources = Netguard.load(Global.appName).sources
    process.stderr.write(
      result.missing
        .map((entry) => {
          const other = sources.find((source) => UserConfig.normalizeEntry(source.entry) === entry)
          if (Netguard.allows({ rules: [], sources: [] }, entry.replace(/:\d+$/, "")))
            return `${entry} is this machine, which is always allowed.`
          return other
            ? `${entry} is not on the list; it is allowed by ${other.from}.`
            : `${entry} is not on the list (see: hayboat network list).`
        })
        .join(EOL) + EOL,
    )
  }),
)
