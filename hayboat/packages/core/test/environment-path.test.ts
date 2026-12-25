// The grammar of a path that names an environment, as in `wrk_abc:/work/x`. hayboat has no paired machines; the
// same grammar serves workspaces, and an unknown name fails with NotFound.
import path from "path"
import { describe, expect, test } from "bun:test"
import { Environment } from "@opencode/core/environment/index"
import { EnvironmentPath } from "@opencode/core/environment/path"
import { Effect } from "effect"

describe("EnvironmentPath", () => {
  const environmentPaths: ReadonlyArray<readonly [string, { environment: string; path: string } | undefined]> = [
    ["gpu:/work/train.py", { environment: "gpu", path: "/work/train.py" }],
    ["gpu:/work/../a", { environment: "gpu", path: "/work/../a" }],
    ["gpu-2:/x", { environment: "gpu-2", path: "/x" }],
    ["gpu:/a//b", { environment: "gpu", path: "/a//b" }],
    ["gpu:/", { environment: "gpu", path: "/" }],
    ["gpu:~/notes", { environment: "gpu", path: "~/notes" }],
    ["gpu:~", { environment: "gpu", path: "~" }],
    ["local:/x", { environment: "local", path: "/x" }],
    ["C:/Users/x", undefined],
    ["C:\\x", undefined],
    ["skill://thing", undefined],
    ["https://host/x", undefined],
    ["gpu:relative", undefined],
    ["gpu:", undefined],
    ["/plain/path", undefined],
    ["relative/a:b/c", undefined],
    [":only", undefined],
    ["todo:list.txt", undefined],
    ["win:C:\\Users\\app", { environment: "win", path: "C:\\Users\\app" }],
    ["win:C:/Users/app", { environment: "win", path: "C:/Users/app" }],
    ["win:~/app", { environment: "win", path: "~/app" }],
    ["win:C:relative", undefined],
    ["win:\\\\server\\share", { environment: "win", path: "\\\\server\\share" }],
    ["win:\\foo", { environment: "win", path: "\\foo" }],
    ["wrk_box:C:\\x", undefined],
    ["C:\\Users\\app", undefined],
  ]

  const plain = (parsed: ReturnType<typeof EnvironmentPath.parse>) =>
    parsed && { environment: `${parsed.environment}`, path: `${parsed.path}` }

  for (const [input, expected] of environmentPaths)
    test(`parse ${JSON.stringify(input)}`, () => expect(plain(EnvironmentPath.parse(input))).toEqual(expected))

  test("reads a drive or UNC path on this server as an environment path only on a Windows host", () => {
    expect(plain(EnvironmentPath.parse("local:C:\\x"))).toEqual(
      process.platform === "win32" ? { environment: "local", path: "C:\\x" } : undefined,
    )
    expect(plain(EnvironmentPath.parse("local:\\\\server\\share\\x"))).toEqual(
      process.platform === "win32" ? { environment: "local", path: "\\\\server\\share\\x" } : undefined,
    )
  })

  test("rejects uppercase or invalid machine-like rooted prefixes in typed without breaking URLs, drives, or colon filenames", async () => {
    const known = () => Effect.succeed(false)
    for (const typo of [
      "GPU:/work/x",
      "GPU:~/notes",
      "GPU:C:\\Users\\x",
      "GPU:\\\\server\\share\\x",
      "LOCAL:/etc/passwd",
      "My_Box:/etc/passwd",
      "WRK_01JXYZ:/workspace",
      "wrk_:/x",
    ]) {
      expect(await Effect.runPromise(EnvironmentPath.typed(typo, known).pipe(Effect.flip))).toBeInstanceOf(
        EnvironmentPath.NotFound,
      )
    }
    for (const allowed of [
      "HTTPS://host/x",
      "https://host/x",
      "skill://thing",
      "C:/Users/x",
      "C:\\Users\\x",
      "./GPU:/work/x",
      "relative/GPU:/work/x",
      "TODO:notes.txt",
      "12:30/log.txt",
    ]) {
      expect(await Effect.runPromise(EnvironmentPath.typed(allowed, known))).toBeUndefined()
    }
  })

  test("types a bare Windows drive as a plain path, and a drive-relative machine path as not absolute", async () => {
    const known = () => Effect.succeed(true)
    expect(await Effect.runPromise(EnvironmentPath.typed("C:\\Users\\app", known))).toBeUndefined()
    expect(plain(await Effect.runPromise(EnvironmentPath.typed("win:C:\\Users\\app", known)))).toEqual({
      environment: "win",
      path: "C:\\Users\\app",
    })
    expect(await Effect.runPromise(EnvironmentPath.typed("win:C:app", known).pipe(Effect.flip))).toBeInstanceOf(
      EnvironmentPath.NotAbsolute,
    )
  })

  test("resolvePrefixed expands ~, checks Windows drive roots, and optionally refuses UNC/device shares", async () => {
    const gpu = Environment.ID.make("gpu")
    const win = Environment.ID.make("win")

    expect(
      await Effect.runPromise(
        EnvironmentPath.resolvePrefixed({
          machine: gpu,
          written: "~/sub/../file.txt",
          rules: path.posix,
          home: Effect.succeed("/home/worker"),
        }),
      ),
    ).toBe("/home/worker/file.txt")

    expect(
      await Effect.runPromise(
        EnvironmentPath.resolvePrefixed({
          machine: win,
          written: "~\\Docs\\a.txt",
          rules: path.win32,
          home: Effect.succeed("C:\\Users\\worker"),
        }),
      ),
    ).toBe("C:\\Users\\worker\\Docs\\a.txt")

    // POSIX does not expand backslash tilde; missing home refuses `~`.
    expect(
      await Effect.runPromise(
        EnvironmentPath.resolvePrefixed({
          machine: gpu,
          written: "~\\x",
          rules: path.posix,
          home: Effect.succeed("/home/worker"),
        }).pipe(Effect.flip),
      ),
    ).toBeInstanceOf(EnvironmentPath.NotAbsolute)
    expect(
      await Effect.runPromise(
        EnvironmentPath.resolvePrefixed({
          machine: gpu,
          written: "~/x",
          rules: path.posix,
          home: Effect.undefined,
        }).pipe(Effect.flip),
      ),
    ).toBeInstanceOf(EnvironmentPath.NotAbsolute)

    // Windows UNC shares are allowed by default (for FileAccess) and refused when rejectWindowsShare is true (HTTP routes).
    expect(
      await Effect.runPromise(
        EnvironmentPath.resolvePrefixed({
          machine: win,
          written: "\\\\server\\share\\a.png",
          rules: path.win32,
        }),
      ),
    ).toBe("\\\\server\\share\\a.png")
    const shareErr = await Effect.runPromise(
      EnvironmentPath.resolvePrefixed({
        machine: win,
        written: "\\\\server\\share\\a.png",
        text: "win:\\\\server\\share\\a.png",
        rules: path.win32,
        rejectWindowsShare: true,
      }).pipe(Effect.flip),
    )
    expect(shareErr).toBeInstanceOf(EnvironmentPath.WindowsShareNotAllowed)
    expect(shareErr.message).toContain("Windows network shares and device paths are not read")

    // Bare Windows drives (`C:sub`) are always refused even when requireAbsolute is false.
    const driveRelativeErr = await Effect.runPromise(
      EnvironmentPath.resolvePrefixed({
        machine: win,
        written: "C:sub",
        rules: path.win32,
        origin: "D:\\work",
        requireAbsolute: false,
      }).pipe(Effect.flip),
    )
    expect(driveRelativeErr).toBeInstanceOf(EnvironmentPath.NotAbsolute)
    expect(driveRelativeErr instanceof EnvironmentPath.NotAbsolute && driveRelativeErr.windows).toBe(true)

    // Relative and drive-root-relative paths resolve against origin when requireAbsolute is false.
    expect(
      await Effect.runPromise(
        EnvironmentPath.resolvePrefixed({
          machine: win,
          written: "\\x",
          rules: path.win32,
          origin: "D:\\work",
          requireAbsolute: false,
        }),
      ),
    ).toBe("D:\\x")
  })
})
