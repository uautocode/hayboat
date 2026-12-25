# Contributing

Bug reports and pull requests are welcome. Report security problems as described in
[SECURITY.md](SECURITY.md), not in an issue.

- Read [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the layout, build and tests.
- Run `tools/check.sh <label>` before you open a pull request. CI runs the same tests.
- Say in the pull request whether the change affects which hosts the program can contact.
- A new host name in the binary fails the release. Explain it in `tools/known-hosts.txt`.
- Mark changes to upstream code with a comment that starts `hayboat:`, so that they
  survive the next OpenCode sync.

Contributions are accepted under the Apache License 2.0.
