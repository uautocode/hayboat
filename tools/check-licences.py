#!/usr/bin/env python3
"""Fail when a licence file the release must carry is missing. Usage: check-licences.py

Checks the project's own files, and that every project a syntax grammar or query comes from has its licence in
vendor/licenses/tree-sitter/<owner>_<repository>.txt.
"""
import os, re, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
problems = []
def need(path, *texts):
    full = os.path.join(root, path)
    if not os.path.isfile(full): return problems.append(f"missing: {path}")
    body = " ".join(open(full, errors="replace").read().split())
    problems.extend(f"{path} does not contain: {text}" for text in texts if text not in body)
need("LICENSE", "Apache License Version 2.0")
need("NOTICE", "Copyright (c) 2025 opencode", "not affiliated with")
need("hayboat/LICENSE", "MIT License", "Copyright (c) 2025 opencode")
for name in ("bun-LICENSE.md", "ripgrep-COPYING", "ripgrep-LICENSE-MIT", "ripgrep-UNLICENSE"): need(f"vendor/licenses/{name}")
source = open(os.path.join(root, "hayboat/packages/tui/src/parsers-config.ts")).read()
owners = set(re.findall(r"https://(?:raw\.githubusercontent|github)\.com/([\w.-]+/[\w.-]+)/", source))
if len(owners) < 30: problems.append(f"only {len(owners)} grammar projects found in parsers-config.ts; has its form changed?")
for owner in sorted(owners): need(f"vendor/licenses/tree-sitter/{owner.replace('/', '_')}.txt")
print("\n".join(problems) or f"licences complete: {len(owners)} grammar projects")
sys.exit(1 if problems else 0)
