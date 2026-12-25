import { expect, test } from "bun:test"
import { gzipSync } from "node:zlib"
import parsers from "../src/parsers-config"
import { localParsers, unpack } from "../src/parsers-local"

test("the grammar archive unpacks to the files it was packed from", () => {
  const files = [
    { name: "a.wasm", content: new Uint8Array([1, 2, 3]) },
    { name: "b.scm", content: new TextEncoder().encode("(x) @y") },
    { name: "empty", content: new Uint8Array() },
  ]
  const header = new TextEncoder().encode(
    JSON.stringify({ files: files.map((file) => ({ name: file.name, size: file.content.byteLength })) }),
  )
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, header.byteLength, true)
  const unpacked = unpack(gzipSync(Buffer.concat([length, header, ...files.map((file) => file.content)])))
  expect(unpacked.map((file) => file.name)).toEqual(["a.wasm", "b.scm", "empty"])
  expect([...unpacked[0].content]).toEqual([1, 2, 3])
  expect(new TextDecoder().decode(unpacked[1].content)).toBe("(x) @y")
  expect(unpacked[2].content.byteLength).toBe(0)
})

test("without an embedded archive the parser list is unchanged", () => {
  expect(localParsers(parsers.parsers, "/nonexistent")).toEqual(parsers.parsers)
})
