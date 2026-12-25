#!/usr/bin/env python3
"""List what is new in OpenCode since the version in upstream.json, as issues to open. Changes nothing itself.

Prints a JSON list of {"title", "body"}: one for the newest release, one for each security advisory that the base
version does not have the fix for. Set GITHUB_TOKEN to raise the request limit. Usage: upstream-watch.py
Text written by others (release notes, advisory summaries) is left out: in an issue it could notify people or
link back to their pull requests.
"""
import json, os, re, urllib.request
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
upstream = json.load(open(os.path.join(root, "upstream.json")))
repository, base = upstream["repository"], upstream["version"]

def get(path):
    request = urllib.request.Request(f"https://api.github.com/repos/{repository}/{path}", headers={
        "Accept": "application/vnd.github+json", "User-Agent": "upstream-watch"})
    if os.environ.get("GITHUB_TOKEN"): request.add_header("Authorization", f"Bearer {os.environ['GITHUB_TOKEN']}")
    with urllib.request.urlopen(request, timeout=30) as response: return json.load(response)

def number(text):
    match = re.search(r"(\d+)\.(\d+)\.(\d+)", text or "")
    return tuple(map(int, match.groups())) if match else None

issues = []
releases = {number(r["tag_name"]): r for r in get("releases?per_page=100")
            if re.fullmatch(r"v\d+\.\d+\.\d+", r["tag_name"]) and not r["prerelease"] and not r["draft"]}
newer = sorted((v for v in releases if v > number(base)), reverse=True)
steps = ("A person decides whether and when to sync. Nothing is merged or published automatically.\n\n"
         "- [ ] Read the release notes for security fixes and new outside connections\n"
         "- [ ] Apply the release, then run `tools/release.sh`\n"
         "- [ ] Explain every new host name in `tools/known-hosts.txt`\n"
         "- [ ] Update `upstream.json`")
if newer:
    dotted = lambda v: ".".join(map(str, v))
    rows = "\n".join(f"- [v{dotted(v)}](https://github.com/{repository}/releases/tag/v{dotted(v)}), {releases[v]['published_at'][:10]}" for v in newer)
    issues.append({"title": f"OpenCode v{dotted(newer[0])} is available (base is v{base})",
                   "body": f"Releases since v{base}:\n\n{rows}\n\n{steps}"})
for advisory in get("security-advisories?state=published&per_page=100"):
    fixes = [number(v.get("patched_versions")) for v in advisory.get("vulnerabilities") or []] or [None]
    if all(fix and fix <= number(base) for fix in fixes): continue
    name, severity = advisory["ghsa_id"], advisory.get("severity") or "unknown"
    issues.append({"title": f"Check OpenCode advisory {name} against v{base}",
                   "body": f"Severity: {severity}. The advisory names no fix at or before v{base}, so this release may be affected.\n\n"
                           f"https://github.com/{repository}/security/advisories/{name}\n\n{steps}"})
print(json.dumps(issues, indent=2))
