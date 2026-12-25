import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import bundled from "./parsers-bundled"

type Parser = {
  readonly filetype: string
  readonly wasm: string
  readonly queries: { readonly highlights: readonly string[]; readonly locals?: readonly string[] }
}

/**
 * The grammar archive: gzip of a 4-byte little-endian header length, a JSON header `{ files: [{ name, size }] }`,
 * then every file's bytes in header order. `script/tree-sitter.ts` writes it at build time.
 */
export function unpack(archive: Uint8Array) {
  const bytes = gunzipSync(archive)
  const length = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as {
    files: { name: string; size: number }[]
  }
  const files: { name: string; content: Uint8Array }[] = []
  let offset = 4 + length
  for (const file of header.files) {
    files.push({ name: file.name, content: bytes.subarray(offset, offset + file.size) })
    offset += file.size
  }
  return files
}

/**
 * hayboat: the grammars and queries are embedded in the executable and unpacked into the cache folder the first
 * time the terminal interface starts, so syntax highlighting never downloads anything. A language whose files are
 * not in the archive is left out rather than fetched. Builds without an archive (running from source) keep the
 * upstream list unchanged.
 */
export function localParsers<T extends Parser>(parsers: readonly T[], cache: string): T[] {
  if (!bundled) return [...parsers]
  const asset = bundled
  const directory = path.join(cache, "tree-sitter", asset.sha256.slice(0, 16))
  try {
    if (!existsSync(path.join(directory, ".complete"))) {
      // Unpack beside the final folder and rename, so a second hayboat starting now never sees half of it.
      const staging = `${directory}.${process.pid}.tmp`
      rmSync(staging, { recursive: true, force: true })
      mkdirSync(staging, { recursive: true })
      for (const file of unpack(readFileSync(asset.path))) writeFileSync(path.join(staging, path.basename(file.name)), file.content)
      writeFileSync(path.join(staging, ".complete"), asset.sha256)
      rmSync(directory, { recursive: true, force: true })
      try {
        renameSync(staging, directory)
      } catch {
        rmSync(staging, { recursive: true, force: true })
        if (!existsSync(path.join(directory, ".complete"))) return []
      }
    }
  } catch {
    // No highlighting is better than no interface: a cache folder that cannot be written costs only the colours.
    return []
  }
  const local = (url: string) => (asset.files[url] ? path.join(directory, asset.files[url]) : undefined)
  return parsers.flatMap((parser) => {
    const wasm = local(parser.wasm)
    const highlights = parser.queries.highlights.map(local)
    const locals = parser.queries.locals?.map(local)
    if (!wasm || highlights.includes(undefined) || locals?.includes(undefined)) return []
    return [{ ...parser, wasm, queries: { ...parser.queries, highlights, ...(locals ? { locals } : {}) } } as T]
  })
}
