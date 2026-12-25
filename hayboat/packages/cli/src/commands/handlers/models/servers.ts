import { EOL } from "node:os"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ModelServerCheck } from "../../../model-server-check"
import { Netguard } from "../../../netguard"
import { UserConfig } from "../../../user-config"
import { attempt } from "../fail"

export default Runtime.handler(
  Commands.commands.models.commands.servers,
  Effect.fn("cli.models.servers")(function* () {
    const directory = Netguard.configDirectory(Global.appName)
    const listed = yield* attempt(() => UserConfig.servers(directory))
    if (!listed.ok) return
    const servers = listed.value
    const warnings = UserConfig.exposed(directory)
    if (warnings.length) process.stderr.write(warnings.join(EOL) + EOL)
    if (servers.length === 0) {
      process.stdout.write(
        [
          `No model server is configured in ${UserConfig.file(directory)}.`,
          "Add one with: hayboat models add http://HOST:PORT",
        ].join(EOL) + EOL,
      )
      return
    }
    const rows = yield* Effect.promise(() =>
      Promise.all(
        servers.map(async (server) => ({
          id: server.id,
          kind: server.kind ? UserConfig.kinds[server.kind].name : "no kind set",
          baseURL: server.baseURL,
          status: server.kind
            ? (await ModelServerCheck.probe(server.baseURL)).status
            : `add "server": "<kind>" to providers.${server.id}, or run models add with --name ${server.id}`,
        })),
      ),
    )
    const width = (field: "id" | "kind" | "baseURL") => Math.max(...rows.map((row) => row[field].length))
    process.stdout.write(
      rows
        .map((row) => `${row.id.padEnd(width("id"))}  ${row.kind.padEnd(width("kind"))}  ${row.baseURL.padEnd(width("baseURL"))}  ${row.status}`)
        .join(EOL) + EOL,
    )
  }),
)
