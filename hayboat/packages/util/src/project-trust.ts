export * as ProjectTrust from "./project-trust.js"

/**
 * hayboat: whether a project may start programs on this machine.
 *
 * A project's files arrive with the code being worked on and are not the user's decision, so the settings in them
 * that run something are left out unless the user names the project under `trusted_projects` in their own config.
 */
import { realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { containsDirectory } from "./path.js"

function real(directory: string) {
  try {
    return realpathSync.native(directory)
  } catch {
    return path.resolve(directory)
  }
}

/** An entry of `trusted_projects` as a full path, or undefined for text that names no folder by itself. */
export function resolve(entry: string, home = os.homedir()) {
  const text = entry.trim()
  if (text === "~") return home
  if (text.startsWith("~/")) return path.join(home, text.slice(2))
  return path.isAbsolute(text) ? path.normalize(text) : undefined
}

/** Whether `directory` is one of the trusted folders or inside one. Links are followed on both sides. */
export function trusts(entries: readonly string[], directory: string, home = os.homedir()) {
  if (entries.length === 0) return false
  const target = real(directory)
  return entries.some((entry) => {
    if (entry.trim() === "*") return true
    const folder = resolve(entry, home)
    return folder !== undefined && containsDirectory(real(folder), target)
  })
}
