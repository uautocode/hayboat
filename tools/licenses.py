#!/usr/bin/env python3
"""Write THIRD_PARTY_LICENSES.txt: the licence of every npm package installed for the build.

The list is wider than what ends up inside the binary (it includes build tools and packages for other
platforms), because over-listing is harmless and under-listing is not. Usage: licenses.py <output-file>
"""
import glob, json, os, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
store = os.path.join(root, "hayboat/node_modules/.bun")
seen, entries, missing = set(), [], []
for manifest in sorted(glob.glob(os.path.join(store, "*", "node_modules", "*", "package.json")) +
                       glob.glob(os.path.join(store, "*", "node_modules", "@*", "*", "package.json"))):
    directory = os.path.dirname(manifest)
    try: info = json.load(open(manifest))
    except Exception: continue
    name, version = info.get("name"), info.get("version")
    if not name or not version or (name, version) in seen or name.startswith("@opencode/"): continue
    if os.path.islink(directory) and os.path.realpath(directory).startswith(os.path.join(root, "hayboat/packages")): continue
    seen.add((name, version))
    licence = info.get("license") or info.get("licenses") or "not stated in package.json"
    if isinstance(licence, (dict, list)): licence = json.dumps(licence)
    texts = [f for f in sorted(os.listdir(directory)) if f.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE", "UNLICENSE"))
             and os.path.isfile(os.path.join(directory, f))]
    body = "\n".join(open(os.path.join(directory, f), errors="replace").read().strip() for f in texts)
    if not body: missing.append(f"{name}@{version}")
    entries.append((name.lower(), f"{'=' * 78}\n{name}@{version}\nLicence: {licence}\n{'=' * 78}\n{body or '(the package ships no licence file; see the licence named above)'}\n"))
entries.sort()
with open(sys.argv[1], "w") as out:
    out.write("Third-party software used to build hayboat\n\n"
              "hayboat is built from OpenCode (MIT, see LICENSE-OpenCode) with the Bun runtime (see licenses/bun-LICENSE.md)\n"
              "and embeds ripgrep (see licenses/ripgrep-*) and tree-sitter grammars (see licenses/tree-sitter/). The npm packages installed for the build follow.\n\n")
    out.write("\n".join(text for _, text in entries))
print(len(entries), "packages;", len(missing), "without a licence file")
