import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProjectTrust } from "../src/project-trust.js"

test("trusts a named folder and what is inside it, and nothing beside or above it", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trust-")))
  try {
    for (const name of ["work/app/src", "work/app-evil"]) fs.mkdirSync(path.join(root, name), { recursive: true })
    const app = path.join(root, "work/app")
    expect(ProjectTrust.trusts([app], app)).toBe(true)
    expect(ProjectTrust.trusts([app + "/"], path.join(app, "src"))).toBe(true)
    expect(ProjectTrust.trusts([app], path.join(root, "work/app-evil"))).toBe(false)
    expect(ProjectTrust.trusts([app], path.join(root, "work"))).toBe(false)
    expect(ProjectTrust.trusts([app], path.join(app, "../app-evil"))).toBe(false)
    expect(ProjectTrust.trusts(["~/work/app"], app, root)).toBe(true)
    expect(ProjectTrust.trusts(["*"], root)).toBe(true)
    // A name alone would mean a different folder in every place.
    for (const entry of ["", " ", ".", "app", "./app"]) expect(ProjectTrust.trusts([entry], app)).toBe(false)
    // A link inside a trusted folder does not carry the trust to where it points.
    fs.symlinkSync(path.join(root, "work/app-evil"), path.join(app, "link"))
    expect(ProjectTrust.trusts([app], path.join(app, "link"))).toBe(false)
    fs.symlinkSync(app, path.join(root, "alias"))
    expect(ProjectTrust.trusts([path.join(root, "alias")], app)).toBe(true)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
