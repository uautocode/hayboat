import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Effect } from "effect"
import { EOL } from "node:os"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServerConnection } from "../../../services/server-connection"
import { waitForPlugins } from "../../../services/plugin-startup"
import { ModelServerCheck } from "../../../model-server-check"
import { Global } from "@opencode/util/global"

export default Runtime.handler(
  Commands.commands.models,
  Effect.fn("cli.models")(function* () {
    const server = yield* ServerConnection.resolve()
    const client = OpenCode.make({
      baseUrl: server.endpoint.url,
      headers: Service.headers(server.endpoint),
    })
    yield* waitForPlugins(client, process.cwd())
    const response = yield* Effect.promise(() => client.model.list({ location: { directory: process.cwd() } }))
    const models = response.data
      .map((model) => `${model.providerID}/${model.id}`)
      .toSorted((a, b) => a.localeCompare(b))
    if (models.length > 0) return void process.stdout.write(models.join(EOL) + EOL)
    // hayboat: an empty list with exit code 0 reads as success. Say what was asked and what answered.
    process.exitCode = 1
    process.stderr.write(["No model was found.", ...(yield* Effect.promise(() => ModelServerCheck.report(Global.appName)))].join(EOL) + EOL)
  }),
)
