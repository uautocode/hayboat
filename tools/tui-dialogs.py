#!/usr/bin/env python3
"""Drive the /servers, /network and /models dialogs of the interactive interface through a pseudo-terminal.

Adds the model server at <server-address> with /servers, allows <host> with /network, and opens /models to
see the server's model. Each step waits for a text to appear on screen; the first one that does not ends the run.
Everything the terminal received is saved to <out>/screen.raw and, without escape sequences, <out>/screen.txt.
Usage: tui-dialogs.py <binary> <task-dir> <out-dir> <server-address> <host> <model-name>
Exit code 0 when every step's text appeared.
"""
import os, re, sys, time
import pexpect
binary, task, out, address, host, model = sys.argv[1:7]
os.makedirs(out, exist_ok=True)
raw = open(os.path.join(out, "screen.raw"), "wb")
child = pexpect.spawn(binary, ["--standalone"], cwd=task, env=dict(os.environ, TERM="xterm-256color"),
                      dimensions=(40, 140), timeout=120)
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
def text(since=0):
    return re.sub(r"\s+", " ", ansi.sub(b" ", seen[since:]).decode("utf8", "replace"))
steps = []
mark = 0
def step(name, keys, want, seconds=20):
    """Send keys, then wait for `want` among what the terminal receives from now on.
    A step that sends nothing looks at what arrived since the step before it."""
    global mark
    if keys: mark = len(seen)
    for key in keys:
        child.send(key); pump(0.8)
    end = time.time() + seconds
    while time.time() < end:
        if want in text(mark):
            steps.append((name, True)); return True
        if not pump(0.5): break
    steps.append((name, False)); return False
ENTER, ESC = "\r", "\x1b"
try:
    pump(12)                      # start-up: logo, model discovery
    ok = (
        step("servers dialog opens", ["/servers", ENTER], "Add a model server")
        and step("add prompt opens", [ENTER], "http://HOST:PORT")
        and step("server is saved", [address, ENTER], 'saved as "llamacpp"')
        and step("server is listed as running", [], "running with 1 model")
        and step("network dialog opens", [ESC, "/network", ENTER], "Allow a host")
        and step("allow prompt opens", [ENTER], "git.corp.local, *.corp.local")
        and step("host is allowed and listed", [host, ENTER], host + " allowed")
        and step("model of the new server is offered", [ESC, "/models", ENTER], model, 45)
    )
finally:
    child.sendcontrol("c"); time.sleep(0.5); child.sendcontrol("c"); time.sleep(0.5)
    child.close(force=True); raw.close()
    open(os.path.join(out, "screen.txt"), "w").write(text())
failed = [name for name, passed in steps if not passed]
print("dialogs", "PASS" if not failed else "FAIL", "steps_passed=%d/8" % sum(1 for _, passed in steps if passed),
      ("first_failed='%s'" % failed[0]) if failed else "")
sys.exit(0 if not failed else 1)
