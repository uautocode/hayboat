// hayboat release builds replace this module with the grammar archive embedded in the executable: its path,
// its SHA-256, and the archive member that stands for each URL in parsers-config.ts.
const bundled:
  | { readonly path: string; readonly sha256: string; readonly files: Readonly<Record<string, string>> }
  | undefined = undefined

export default bundled
