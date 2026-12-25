#!/usr/bin/env python3
"""Drive the interactive interface through a pseudo-terminal, as a person would.

Starts `hayboat --standalone --auto` in <task-dir>, waits for the prompt, types the task, presses Enter,
and waits until the screen shows <done-text>. Everything the terminal received is saved to <out>/screen.raw
and, with escape sequences removed, to <out>/screen.txt.
Usage: tui-drive.py <binary> <task-dir> <out-dir> <prompt-file> <done-text> [timeout-seconds]
Exit code 0 when <done-text> appeared.
"""
import os, re, sys, time
import pexpect
binary, task, out, prompt_file, done = sys.argv[1:6]
timeout = int(sys.argv[6]) if len(sys.argv) > 6 else 300
prompt = open(prompt_file).read().strip()
os.makedirs(out, exist_ok=True)
raw = open(os.path.join(out, "screen.raw"), "wb")
child = pexpect.spawn(binary, ["--standalone", "--auto"], cwd=task, env=dict(os.environ, TERM="xterm-256color"),
                      dimensions=(40, 140), timeout=timeout)
child.logfile_read = raw
ansi = re.compile(rb"\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[PX^_][^\x1b]*\x1b\\|\x1b[@-Z\\-_]")
seen = b""
def pump(seconds):
    """Read for a while; answer the terminal queries a real terminal would answer."""
    global seen
    end = time.time() + seconds
    while time.time() < end:
        try:
            data = child.read_nonblocking(65536, timeout=0.3)
        except pexpect.TIMEOUT:
            continue
        except pexpect.EOF:
            return False
        seen += data
        if b"\x1b[6n" in data: child.send(b"\x1b[1;1R")            # cursor position
        if b"\x1b[c" in data or b"\x1b[0c" in data: child.send(b"\x1b[?62;c")  # device attributes
    return True
def text():
    return re.sub(r"\s+", " ", ansi.sub(b" ", seen).decode("utf8", "replace"))
ok = False
try:
    pump(12)                      # start-up: logo, model discovery
    child.send(prompt)
    pump(2)
    child.send("\r")
    end = time.time() + timeout
    while time.time() < end:
        if not pump(2): break
        if done in text():
            ok = True; pump(2); break
finally:
    child.sendcontrol("c"); time.sleep(0.5); child.sendcontrol("c"); time.sleep(0.5)
    child.close(force=True); raw.close()
    open(os.path.join(out, "screen.txt"), "w").write(text())
print("tui", "PASS" if ok else "FAIL", "typed_prompt_echoed=%s" % (prompt[:30] in text()))
sys.exit(0 if ok else 1)
