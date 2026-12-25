import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { gzipSync } from "node:zlib"

// hayboat: packs the grammars and queries kept in vendor/tree-sitter into one archive for the executable.
// Nothing is downloaded; every file is checked against the hash recorded when it was vendored
// (tools/vendor-treesitter.py). The archive layout is read by packages/tui/src/parsers-local.ts.
export async function packTreeSitter(output: string) {
  const vendor = path.resolve(
    process.env.HAYBOAT_VENDOR_DIR ?? path.resolve(import.meta.dirname, "..", "..", "..", "..", "vendor"),
    "tree-sitter",
  )
  const manifest = JSON.parse(await readFile(path.join(vendor, "manifest.json"), "utf8")) as Record<
    string,
    { file: string; sha256: string }
  >
  const names = [...new Set(Object.values(manifest).map((entry) => entry.file))].sort()
  const expected = new Map(Object.values(manifest).map((entry) => [entry.file, entry.sha256]))
  const contents: Uint8Array[] = []
  for (const name of names) {
    const content = new Uint8Array(await readFile(path.join(vendor, name)))
    if (createHash("sha256").update(content).digest("hex") !== expected.get(name))
      throw new Error(`Checksum mismatch for vendored grammar file ${name}`)
    contents.push(content)
  }
  const header = new TextEncoder().encode(
    JSON.stringify({ files: names.map((name, index) => ({ name, size: contents[index].byteLength })) }),
  )
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, header.byteLength, true)
  const archive = gzipSync(Buffer.concat([length, header, ...contents]), { level: 9 })
  await Bun.write(output, archive)
  return {
    path: output,
    sha256: createHash("sha256").update(archive).digest("hex"),
    files: Object.fromEntries(Object.entries(manifest).map(([url, entry]) => [url, entry.file])),
    size: archive.byteLength,
  }
}
