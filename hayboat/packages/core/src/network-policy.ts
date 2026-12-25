/**
 * hayboat: the core library's view of the network policy the CLI puts in force (packages/cli/src/netguard.ts).
 *
 * The CLI guards connections made inside its own process. Work handed to another program, such as a `git clone`
 * of a reference repository, has to be checked before the program starts. The CLI publishes its check under a
 * well-known symbol; when nothing is published (the library used on its own, or in tests) there is no policy.
 */
const key = Symbol.for("hayboat.netguard.checkHost")

/** The reason `host` may not be contacted, or undefined when it may. */
export function refusal(host: string, port?: number): Error | undefined {
  const check = (globalThis as { [key]?: (host: string, port?: number) => void })[key]
  if (typeof check !== "function") return undefined
  try {
    check(host, port)
    return undefined
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

export * as NetworkPolicy from "./network-policy.js"
