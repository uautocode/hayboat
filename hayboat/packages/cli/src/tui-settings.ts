/**
 * hayboat: what the interactive interface may change in the user's config, in the words the commands use.
 * See `TuiSettings` in the tui package.
 */
import type { TuiSettings } from "@opencode/tui"
import { ModelServerCheck } from "./model-server-check"
import { Netguard } from "./netguard"
import { UserConfig } from "./user-config"

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Puts a saved change in force now. The policy is otherwise read again only once a second, and the dialog that
 * opens after a change asks the servers for their state sooner than that. */
function saved<T>(result: T): T {
  Netguard.reload()
  return result
}

export function make(app: string): TuiSettings {
  const directory = Netguard.configDirectory(app)
  return {
    servers: async () =>
      Promise.all(
        UserConfig.servers(directory).map(async (server) => {
          const probe = server.kind
            ? await ModelServerCheck.probe(server.baseURL)
            : { status: `no kind set: add "server" to providers.${server.id}`, ok: false }
          return {
            id: server.id,
            kind: server.kind ? UserConfig.kinds[server.kind].name : "unknown",
            baseURL: server.baseURL,
            // The row has little room: the state without the advice in brackets.
            status: probe.status.replace(/ \(.*$/, "").replace(/^is /, ""),
            ok: probe.ok,
          }
        }),
      ),
    addServer: async (address) => {
      try {
        const found = await UserConfig.detect(address)
        if (!found.kind) return { ok: false, message: `No model server answered: ${found.status}. Nothing was saved.` }
        const server = saved(UserConfig.addServer(directory, { kind: found.kind, baseURL: found.baseURL }))
        const models = found.models.length ? `Models: ${found.models.join(", ")}` : "It has no model loaded."
        return { ok: true, message: `${UserConfig.kinds[found.kind].name} server saved as "${server.id}". ${models}` }
      } catch (error) {
        return { ok: false, message: message(error) }
      }
    },
    removeServer: (id) => {
      try {
        return saved(UserConfig.removeServer(directory, id)).length
          ? { ok: true, message: `Model server "${id}" removed.` }
          : { ok: false, message: `No model server is named "${id}".` }
      } catch (error) {
        return { ok: false, message: message(error) }
      }
    },
    hosts: () => {
      const listed = new Set(
        (() => {
          try {
            return UserConfig.allowed(directory).map((entry) => entry.trim().toLowerCase())
          } catch {
            return []
          }
        })(),
      )
      return [
        { entry: "loopback", from: "always", removable: false },
        ...Netguard.load(app).sources.map((source) => {
          const removable = source.from.endsWith("network.allow") && listed.has(source.entry.trim().toLowerCase())
          return {
            entry: removable ? source.entry.trim().toLowerCase() : (UserConfig.normalizeEntry(source.entry) ?? source.entry),
            // The file's path is long and always the same; what matters is which setting allows the host.
            from: removable ? "allowed" : source.from.replace(/^.*[\\/]opencode\.jsonc? /, ""),
            removable,
          }
        }),
      ]
    },
    allowHost: (entry) => {
      try {
        const result = saved(UserConfig.allow(directory, [entry]))
        if (result.invalid.length) return { ok: false, message: `"${entry}" is not a host. Nothing was added.` }
        return { ok: true, message: result.added.length ? `Allowed ${result.added[0]}` : `${result.present[0]} was already allowed` }
      } catch (error) {
        return { ok: false, message: message(error) }
      }
    },
    removeHost: (entry) => {
      try {
        return saved(UserConfig.disallow(directory, [entry])).removed.length
          ? { ok: true, message: `Removed ${entry}` }
          : { ok: false, message: `${entry} is not on the list.` }
      } catch (error) {
        return { ok: false, message: message(error) }
      }
    },
  }
}

export * as TuiSettingsBridge from "./tui-settings"
