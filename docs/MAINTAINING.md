# Maintaining the repository

## GitHub settings

Set these once, after the first push. They are not stored in the repository.

**Settings > Rules > Rulesets**, new branch ruleset for `main`:

- Require a pull request before merging
- Require status checks to pass: `CI passed`
- Require signed commits
- Block force pushes
- Restrict deletions

A second ruleset for tags matching `v*`: restrict updates and deletions.

**Settings > Advanced Security**:

- Private vulnerability reporting: on ([SECURITY.md](../SECURITY.md) depends on it)
- Secret Protection and push protection: on
- Dependabot alerts: on

**Settings > Actions > General**:

- Workflow permissions: read repository contents
- Require approval for workflows from first-time contributors
- Require actions to be pinned to a full-length commit SHA

**Your account**: two-factor authentication on.

Requiring signed commits blocks your own unsigned ones, so set up commit signing first.

## What CI checks

| Job | Blocks a merge? |
|---|---|
| Shell scripts, secrets in every commit, licence files | Yes |
| Typecheck and tests, in five groups | Yes |
| Published advisories in dependencies | No, report only |

CI uses the network to install packages. The promise that a build downloads nothing is about
release builds: `tools/release.sh` checks it on the maintainer's machine, along with the
scenarios that need the built program.

## Following OpenCode

`upstream.json` names the OpenCode version this source is based on. The **Upstream watch**
workflow runs weekly and opens an issue for a newer release, or for an advisory that our
version has no fix for. It never merges or publishes.

GitHub stops scheduled workflows after 60 days without repository activity. Turn it back on
from the Actions tab.
