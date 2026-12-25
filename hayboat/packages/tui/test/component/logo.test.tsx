/** @jsxImportSource @opentui/solid */
// hayboat: a search for the name cannot see it when it is drawn, so the drawings are checked here.
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { Logo } from "../../src/component/logo"
import { ConfigProvider } from "../../src/config"
import { Keymap } from "../../src/context/keymap"
import { ThemeProvider } from "../../src/context/theme"
import { emptyThemeSource } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

const large = [
  "█  █ ▄██▄ █  █ ███▄ ▄██▄ ▄██▄ ████",
  "█  █ █  █ █  █ █  █ █  █ █  █  ██",
  "████ ████ ▀██▀ ███▀ █  █ ████  ██",
  "█  █ █  █  ██  █  █ █  █ █  █  ██",
  "█  █ █  █  ██  ███▀ ▀██▀ █  █  ██",
]
const boat = ["     ▄▒▒▄        ", "   ▄▒▒▒▒▒▒▄      ", "  ▒▒▒▒▒▒▒▒▒▒     ", "▀████████████▀   ", "  ▀████████▀     "]
const small = ["█ █ █▀█ █ █ █▀▄ █▀█ █▀█ ▀█▀", "█▀█ █▀█ ▀█▀ █▀▄ █ █ █▀█  █", "▀ ▀ ▀ ▀  ▀  ▀▀  ▀▀▀ ▀ ▀  ▀"]

const cases: { name: string; width: number; height: number; small?: boolean; expected: string[] }[] = [
  { name: "boat and large name", width: 80, height: 24, expected: large.map((line, index) => boat[index] + line) },
  { name: "boat at the narrowest", width: 55, height: 24, expected: large.map((line, index) => boat[index] + line) },
  { name: "large name", width: 54, height: 24, expected: large },
  { name: "large name at the narrowest", width: 40, height: 24, expected: large },
  { name: "small name in a short window", width: 80, height: 23, expected: small },
  { name: "small name when asked for", width: 80, height: 40, small: true, expected: small },
  { name: "mark", width: 39, height: 24, expected: ["█ █", "█▀█", "▀ ▀"] },
  { name: "nothing", width: 80, height: 11, expected: [] },
]

test.each(cases)("draws the name: $name", async (input) => {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <Keymap.Provider>
            <ThemeProvider mode="dark" source={emptyThemeSource}>
              <Logo small={input.small} />
              <text>end</text>
            </ThemeProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: input.width, height: input.height },
  )
  try {
    await app.waitForFrame((frame) => frame.includes("end"))
    const lines = app
      .captureCharFrame()
      .split("\n")
      .map((line) => line.trimEnd())
    expect(lines.slice(0, lines.indexOf("end")).filter(Boolean)).toEqual(input.expected)
  } finally {
    app.renderer.destroy()
  }
})
