export * as App from "./app.js"

import { Context, Effect, Layer, Option } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"

export interface Info {
  readonly name: string
  readonly version: string
  readonly channel: string
  /**
   * hayboat: the lean profile, for a slow local model server with one request slot. The CLI turns it on; an
   * embedding that does not set it keeps upstream behaviour. With it:
   * - experimental flags are off by default even in a build from source (name one to turn it on);
   * - the built-in scheduling, session, worktree, model-listing and MCP resource tools and the built-in skills are
   *   offered only with the `extended_tools` flag;
   * - the Build agent is denied `execute` (Code Mode) and `subagent` unless the user's config allows them;
   * - new sessions are not named by a model call unless the `session_titles` flag is on;
   * - compaction defaults to no background summary, a 40% buffer and 6,000 kept tokens;
   * - a local server at a default address is probed once, then only while it keeps answering.
   */
  readonly lean: boolean
}

export class Service extends Context.Service<Service, Info>()("@opencode/App") {}

export function make(input: Partial<Info> = {}): Info {
  return {
    name: input.name ?? "opencode",
    version: input.version ?? "unknown",
    channel: input.channel ?? "unknown",
    lean: input.lean ?? false,
  }
}

export function useragent(app: Info) {
  return `opencode/${app.channel}/${app.version}/${app.name}`
}

/** The channel flags resolve against: the lean profile reads as a release, so no flag is on by default. */
export const flagChannel = (app: Info) => (app.lean ? "lean" : app.channel)

/** Whether the lean profile is on; false where no App is provided, as in most tests. */
export const lean = Effect.map(Effect.serviceOption(Service), (app) => Option.isSome(app) && app.value.lean)

export const layer = (input?: Partial<Info>) => Layer.succeed(Service, make(input))

export const configured = (input?: Partial<Info>) =>
  makeGlobalNode({ service: Service, layer: layer(input), deps: [] })

export const node = configured()
