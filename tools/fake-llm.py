#!/usr/bin/env python3
"""Stand-in LLM server for prompt inspection: GETs go to the real server, chat completions are
logged and answered at once with the word OK. Usage: fake.py <port> <upstream-url> <log-dir>"""
import http.client, http.server, json, sys, os, threading, urllib.parse
PORT, UP, LOG = int(sys.argv[1]), urllib.parse.urlparse(sys.argv[2]), sys.argv[3]
os.makedirs(LOG, exist_ok=True); lock, n = threading.Lock(), [0]
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def do_GET(self):
        c = http.client.HTTPConnection(UP.hostname, UP.port, timeout=60); c.request("GET", self.path); r = c.getresponse(); b = r.read()
        self.send_response(r.status); self.send_header("Content-Type", r.getheader("content-type", "application/json"))
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length", 0)))
        with lock: n[0] += 1; k = n[0]
        open(os.path.join(LOG, f"req-{k:03d}.json"), "wb").write(body)
        j = json.loads(body)
        def chunk(delta, finish=None, usage=None):
            d = {"id": "x", "object": "chat.completion.chunk", "created": 0, "model": j.get("model"), "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
            if usage: d["usage"] = usage
            return b"data: " + json.dumps(d).encode() + b"\n\n"
        out = chunk({"role": "assistant", "content": "OK"}) + chunk({}, "stop", {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}) + b"data: [DONE]\n\n"
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
