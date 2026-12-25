// hayboat wordmark: "hay" on the left, "boat" on the right. Plain block letters, three cells wide, so both
// halves side by side fit in 27 columns. For short windows and the message printed on exit.
export const logo = {
  left: ["           ", "█ █ █▀█ █ █", "█▀█ █▀█ ▀█▀", "▀ ▀ ▀ ▀  ▀ "],
  right: ["               ", "█▀▄ █▀█ █▀█ ▀█▀", "█▀▄ █ █ █▀█  █ ", "▀▀  ▀▀▀ ▀ ▀  ▀ "],
}

// The start screen: a boat loaded with hay, then the same name in letters as tall as the boat. 51 columns with the
// gaps, 34 without the boat. The first three rows of the boat are hay, the last two its hull.
export const banner = {
  hay: 3,
  boat: ["     ▄▒▒▄     ", "   ▄▒▒▒▒▒▒▄   ", "  ▒▒▒▒▒▒▒▒▒▒  ", "▀████████████▀", "  ▀████████▀  "],
  left: ["█  █ ▄██▄ █  █", "█  █ █  █ █  █", "████ ████ ▀██▀", "█  █ █  █  ██ ", "█  █ █  █  ██ "],
  right: [
    "███▄ ▄██▄ ▄██▄ ████",
    "█  █ █  █ █  █  ██ ",
    "███▀ █  █ ████  ██ ",
    "█  █ █  █ █  █  ██ ",
    "███▀ ▀██▀ █  █  ██ ",
  ],
}

// Short mark for narrow terminals and the splash: "h".
export const go = {
  right: ["   ", "█ █", "█▀█", "▀ ▀"],
}
