#!/usr/bin/env python3
"""Download every grammar and query file named in the terminal UI's parser list into vendor/tree-sitter.

Run on a machine with internet when the parser list changes. Files are stored under their SHA-256 and
listed in manifest.json (url -> file, sha256), so the build can check them and never downloads.
"""
import hashlib, json, os, re, sys, urllib.request
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(root, "hayboat/packages/tui/src/parsers-config.ts")).read()
out = os.path.join(root, "vendor/tree-sitter"); os.makedirs(out, exist_ok=True)
mpath = os.path.join(out, "manifest.json")
manifest = json.load(open(mpath)) if os.path.exists(mpath) else {}
urls = []
for line in src.splitlines():
    if line.strip().startswith("//"): continue
    urls += re.findall(r'"(https://[^"]+)"', line)
urls = sorted(set(urls)); failed = []
for u in urls:
    if u in manifest and os.path.exists(os.path.join(out, manifest[u]["file"])): continue
    try:
        data = urllib.request.urlopen(u, timeout=60).read()
    except Exception as e:
        failed.append((u, str(e))); continue
    h = hashlib.sha256(data).hexdigest()
    name = h[:16] + "-" + re.sub(r"[^A-Za-z0-9._-]", "_", "-".join(u.split("/")[-2:]))[-60:]
    open(os.path.join(out, name), "wb").write(data)
    manifest[u] = {"file": name, "sha256": h}
json.dump({u: manifest[u] for u in sorted(manifest) if u in urls}, open(mpath, "w"), indent=1)
print(len(urls), "urls,", len(failed), "failed")
for f in failed: print("FAILED", *f)
sys.exit(1 if failed else 0)
