#!/usr/bin/env python3
"""Scripted stand-in for a llama.cpp server, for acceptance tests that must not depend on a real model.

It answers /health, /v1/models and /props like llama.cpp, and plays a fixed script for the fixture task in
tools/fixtures/task: read both files, make two edits, run pytest, then finish. The step is chosen from the
number of tool results already in the conversation, so the server keeps no state between requests.
Every request body is saved to <log-dir>/req-NNN.json.  Usage: scripted-llm.py <port> <log-dir>

Other scripts, chosen with SCENARIO:
  webfetch  one webfetch call to WEBFETCH_URL, then finish (tests the tool and the network policy)
  long      LONG_STEPS file reads in a row, counted in the server, to fill a small context window (set N_CTX)
            until hayboat compacts the conversation; a request without tools is answered with a summary
"""
import http.server, json, os, sys, threading
PORT, LOG = int(sys.argv[1]), sys.argv[2]
os.makedirs(LOG, exist_ok=True); lock, n = threading.Lock(), [0]
MODEL = "scripted-model"
OLD1 = '        total += item["quantity"] + item["unit_price"]'
NEW1 = '        total += item["quantity"] * item["unit_price"]'
OLD2 = '    return [item["name"] for item in items if item["quantity"] < threshold]'
NEW2 = '    return sorted(item["name"] for item in items if item["quantity"] <= threshold)'
SCENARIO = os.environ.get("SCENARIO", "task")
N_CTX = int(os.environ.get("N_CTX", "65536"))
LONG_STEPS = int(os.environ.get("LONG_STEPS", "40"))
served = [0]
# SUMMARY_STYLE=template answers a summary request in the form hayboat asks for; "prose" ignores the form,
# as a small model may.
PROSE = "The user asked for file reads; inventory.py and its tests were read several times; nothing was changed."
SUMMARY = PROSE if os.environ.get("SUMMARY_STYLE", "template") == "prose" else (
    "## Objective\n- Read inventory.py and tests/test_inventory.py repeatedly until told to stop.\n\n"
    "## Work State\n### Completed\n- Both files were read several times.\n\n### Active\n- Keep reading.\n\n"
    "## Next Move\n1. Read inventory.py again.\n\n## Relevant Files\n- `inventory.py`: the file being read\n")
SCRIPT = [
    ("read", {"path": "inventory.py"}),
    ("read", {"path": "tests/test_inventory.py"}),
    ("edit", {"path": "inventory.py", "oldString": OLD1, "newString": NEW1}),
    ("edit", {"path": "inventory.py", "oldString": OLD2, "newString": NEW2}),
    ("shell", {"command": "python3 -m pytest -q"}),
]
if SCENARIO == "webfetch":
    SCRIPT = [("webfetch", {"url": os.environ["WEBFETCH_URL"], "format": "text"})]
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def send(self, body, ctype="application/json"):
        self.send_response(200); self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        p = self.path.split("?")[0]
        if p == "/health": return self.send(b'{"status":"ok"}')
        if p == "/v1/models":
            return self.send(json.dumps({"object": "list", "data": [{"id": MODEL, "object": "model", "owned_by": "llamacpp", "meta": {"n_ctx": N_CTX}}]}).encode())
        if p == "/props":
            return self.send(json.dumps({"default_generation_settings": {"n_ctx": N_CTX}, "modalities": {"vision": False}, "chat_template_caps": {"supports_tools": True}}).encode())
        self.send_response(404); self.send_header("Content-Length", "0"); self.end_headers()
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length", 0)))
        with lock: n[0] += 1; k = n[0]
        open(os.path.join(LOG, f"req-{k:03d}.json"), "wb").write(body)
        j = json.loads(body)
        def chunk(delta, finish=None, usage=None):
            d = {"id": f"c{k}", "object": "chat.completion.chunk", "created": 0, "model": j.get("model"), "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
            if usage: d["usage"] = usage
            return b"data: " + json.dumps(d).encode() + b"\n\n"
        usage = {"prompt_tokens": len(body) // 4, "completion_tokens": 10, "total_tokens": len(body) // 4 + 10}
        step = sum(1 for m in j.get("messages", []) if m.get("role") == "tool")
        script = SCRIPT
        if SCENARIO == "long" and j.get("tools"):
            # Counted here, not from the conversation: compaction removes the earlier tool results.
            with lock: step = served[0]; served[0] += 1
            script = [("read", {"path": "tests/test_inventory.py" if i % 2 else "inventory.py"}) for i in range(LONG_STEPS)]
        if j.get("tools") and step < len(script):
            name, args = script[step]
            call = {"index": 0, "id": f"call_{step}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
            out = chunk({"role": "assistant", "content": None, "tool_calls": [call]}) + chunk({}, "tool_calls", usage)
        else:
            out = chunk({"role": "assistant", "content": "SCRIPT-DONE: both bugs are fixed and the tests pass." if j.get("tools") else SUMMARY}) + chunk({}, "stop", usage)
        self.send(out + b"data: [DONE]\n\n", "text/event-stream")
# BIND names another address of this machine, for tests of hosts that are not loopback.
http.server.ThreadingHTTPServer((os.environ.get("BIND", "127.0.0.1"), PORT), H).serve_forever()
