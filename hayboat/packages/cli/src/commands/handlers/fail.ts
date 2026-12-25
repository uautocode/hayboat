import { EOL } from "node:os"
import { Effect } from "effect"

/**
 * hayboat: ends a command with a message for the user and exit code 1. A failed Effect would print the same
 * message under a stack trace, which reads as a crash when the cause is a wrong address or a file to correct.
 */
export function stop(message: string) {
  process.exitCode = 1
  process.stderr.write(message + EOL)
}

/** Runs a config edit; an error from it (a name that cannot be used, a file that is not JSON) is told plainly. */
export function attempt<A>(run: () => A) {
  return Effect.sync(() => {
    try {
      return { ok: true as const, value: run() }
    } catch (error) {
      stop(error instanceof Error ? error.message : String(error))
      return { ok: false as const }
    }
  })
}
