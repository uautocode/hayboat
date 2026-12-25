import { Effect, Option } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServerConnection } from "../../services/server-connection"
import { Global } from "@opencode/util/global"
import { EOL } from "node:os"
import { Netguard } from "../../netguard"
import { UserConfig } from "../../user-config"

export default Runtime.handler(Commands.commands.run, (input) =>
  Effect.gen(function* () {
    const { reportRunError, runNonInteractive } = yield* Effect.promise(() => import("../../run/run"))
    // A one-off run uses the background service when it is already up, but never leaves a new one running.
    const server = yield* ServerConnection.resolve({ autostart: false }).pipe(
      Effect.tapError((error) => Effect.logError("run could not resolve its server", { cause: error })),
      Effect.catch((error) => Effect.sync(() => reportRunError(input, error.message))),
    )
    if (!server) return
    // hayboat: on stderr, so that output read by a program stays as it was.
    const notice = UserConfig.untrustedNotice(Netguard.configDirectory(Global.appName), process.cwd())
    if (notice) process.stderr.write(notice + EOL)
    // SIGINT and SIGTERM interrupt this fiber. Interruption waits for the run to cancel its Session and
    // jobs, so the private server and the process shut down only after that.
    yield* Effect.callback<void>((resume) => {
      const controller = new AbortController()
      const done = runNonInteractive(
        {
          server,
          message: [...input.message],
          continue: input.continue,
          session: Option.getOrUndefined(input.session),
          fork: input.fork,
          worktree: Option.getOrUndefined(input.worktree),
          model: Option.getOrUndefined(input.model),
          agent: Option.getOrUndefined(input.agent),
          format: input.format,
          file: [...input.file],
          title: Option.getOrUndefined(input.title),
          archived: input.archived,
          thinking: input.thinking,
          auto: input.auto || input.yolo || input.dangerouslySkipPermissions,
        },
        controller.signal,
      ).then(() => resume(Effect.void))
      return Effect.promise(() => {
        controller.abort()
        return done
      })
    })
    // hayboat: "No model is available" says nothing about why. Ask the configured model servers and say.
    const { UI } = yield* Effect.promise(() => import("../../run/ui"))
    if (input.format !== "json" && UI.lastError?.startsWith("No model is available")) {
      const { ModelServerCheck } = yield* Effect.promise(() => import("../../model-server-check"))
      for (const line of yield* Effect.promise(() => ModelServerCheck.report(Global.appName))) UI.println(`  ${line}`)
    }
  }),
)
