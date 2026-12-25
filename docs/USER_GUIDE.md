# hayboat

A coding agent for the terminal that works with local language models on a restricted
network.

hayboat is a modified copy of [OpenCode](https://github.com/anomalyco/opencode) v2.6.5.
It is **not affiliated with, endorsed by or supported by the OpenCode project**. Do not
report hayboat problems to OpenCode.

What differs from OpenCode:

- Hosted model providers and their sign-in flows are removed. Only local servers remain:
  llama.cpp, Ollama, LM Studio, vLLM and any other OpenAI-compatible server you name.
- Sharing, remote access, pairing, push notifications, telemetry, web search and
  self-update are removed.
- The program refuses every connection to a host you have not allowed (see "Network").
- Nothing is downloaded at run time. ripgrep and the syntax-highlighting grammars are
  inside the binary.
- Defaults are tuned for slow hardware: a short prompt, few tools, no background model
  calls.

## Requirements

- Linux, x86-64 or ARM64, with glibc 2.17 or later. Every distribution with a 5.x or
  later kernel has that. (The Bun runtime inside works down to kernel 3.10.)
- macOS 13 or later, Apple Silicon or Intel.
- A running model server: llama.cpp, Ollama, LM Studio, vLLM or any other server that
  speaks the OpenAI chat API. Tested with llama.cpp serving Qwen3-Coder 30B (Q4_K_M) with
  a 65,536-token context.
- No Bun, Node or internet access.

## Install

Unpack the release for your machine and run the install script. It needs no network and no
root.

    tar -xzf hayboat-<version>-<os>-<arch>.tar.gz
    cd hayboat-<version>-<os>-<arch>
    sh install.sh

The script copies `hayboat` to `~/.local/bin` (set `PREFIX` to use another place) and,
if you have no config yet, writes `~/.config/hayboat/opencode.jsonc`. Then name your
model server and check that its models are found:

    hayboat models add http://10.0.0.5:8080
    hayboat models

`MODEL_SERVER=http://10.0.0.5:8080 sh install.sh` does the first of these as it installs.

`install.sh` checks the program against the checksum in the archive, which finds a damaged copy.
To check where the archive came from, compare it with `SHA256SUMS` on the release page first.

### macOS blocks the program

This release is not signed with an Apple developer identity, so macOS blocks a copy that
arrived through a browser or mail. `install.sh` tells you when that applies and does not
switch the protection off. If the archive's checksum matches and you trust it:

1. Run `hayboat` once. macOS refuses to open it.
2. Open System Settings > Privacy & Security and choose **Open Anyway**.
3. Run `hayboat` again.

## Use

Start the interactive interface in a project folder:

    cd my-project
    hayboat

Run one task and exit:

    hayboat run --auto "fix the failing tests in tests/"

`--auto` approves file edits and shell commands without asking. Leave it out to be asked.

The interactive interface starts a background server for your account and reuses it
between runs. `hayboat service stop` stops it. Add `--standalone` to run without it.

## Model servers

    hayboat models add http://10.0.0.5:8080     # asks the server what it is, and saves it
    hayboat models add 10.0.0.6:11434 --name big-box
    hayboat models servers                      # each server, its kind, and whether it answers
    hayboat models remove big-box
    hayboat models                              # the models, as server/model

In the interactive interface, `/servers` does the same, `/models` picks a model, and
ctrl+a in the model list opens the servers.

`models add` asks the address what it is: llama.cpp, Ollama, LM Studio or vLLM. Any other
server that answers `/v1/models` is saved as an OpenAI-compatible server. If the server is
not running yet, say what it is with `--kind llamacpp|ollama|lmstudio|vllm|openai`. `--key`
saves an API key, in plain text, in your config.

The first server of a kind is saved under the kind's name (`llamacpp`, `ollama`,
`lmstudio`, `vllm`, `openai-server`), later ones as `llamacpp-2` and so on, or under the
name you give with `--name`. In the config a named server looks like this:

    "providers": {
      "llamacpp": { "settings": { "baseURL": "http://10.0.0.5:8080/v1" } },
      "big-box": { "server": "ollama", "settings": { "baseURL": "http://10.0.0.6:11434/v1" } }
    }

A model server's host is allowed by the network policy without further settings. Changes
take effect in a running hayboat within a few seconds; a server that starts later is
found within about 30 seconds.

An OpenAI-compatible server says which models it has and nothing more. hayboat assumes
they can call tools, and uses a default context size unless you set it:

    "providers": { "openai-server": { "models": { "MODEL": { "limit": { "context": 32768 } } } } }

## Network

hayboat connects only to:

- this machine (loopback);
- the model servers named under `providers` in your config;
- remote MCP servers named under `mcp.servers` in your config;
- hosts you list under `network.allow` in your config.

Every other connection is refused inside the program, before anything is sent, with a
message naming the host. Refusals are also written to
`~/.local/share/hayboat/log/network-refused.log`.

Change the list with a command, or with `/network` in the interactive interface:

    hayboat network allow git.corp.local "*.corp.local" 10.50.0.0/16 wiki.corp.local:8443
    hayboat network remove wiki.corp.local:8443
    hayboat network list        # every allowed host, and which setting allows it

The commands edit this part of your config:

    "network": {
      "allow": ["git.corp.local", "*.corp.local", "10.50.0.0/16"]
    }

An entry is a host name, `*.suffix` (subdomains only), an IPv4 range, or any of these with
`:port`. `"*"` turns the policy off. `HAYBOAT_ALLOW_HOSTS` takes the same entries,
separated by commas.

Rules to know:

- **Only your own config counts.** A project's `opencode.jsonc` or `.env` file cannot allow a host. A
  project that names an outside MCP server or reference repository is refused until you
  allow the host yourself.
- **A project you trust can change this list**, because its code runs as you. See "Projects you
  trust" below.
- **Changes need no restart.** hayboat looks at your config again when it changes, so
  a host you allow or remove takes effect within a few seconds, also in the background
  server. `HAYBOAT_ALLOW_HOSTS` is read once, at startup.
- **It covers hayboat itself, not programs it starts.** Shell commands the model runs,
  `git`, and local MCP servers are separate programs. Your firewall governs those.
- At startup hayboat tries, once each, the default local addresses of Ollama
  (`127.0.0.1:11434`), LM Studio (`127.0.0.1:1234`) and vLLM (`127.0.0.1:8000`), and of
  llama.cpp (`127.0.0.1:8080`) when no llama.cpp address is in your config.

### Web fetch

The `webfetch` tool is off. To let the model read pages from a host, allow the host and
add a permission rule:

    "network": { "allow": ["wiki.corp.local"] },
    "permissions": [
      { "action": "webfetch", "resource": "https://wiki.corp.local/*", "effect": "allow" }
    ]

Permission rules are read in order and the last match wins, so a later rule that allows
everything (`"action": "*"`) also turns web fetch on. The network policy still applies.

### Reference repositories

A reference repository is cloned with `git` the first time it is used. Its host must be
allowed. Public hosts such as github.com are refused like any other host. A short
`owner/repo` name means github.com; to send those to an internal mirror, set
`OPENCODE_REPO_CLONE_GITHUB_BASE_URL` to the mirror's address and allow the mirror's host.
Checkouts are read-only.

### MCP servers

Local MCP servers (a command) run as separate programs. Remote MCP servers (a URL) named in
your config are allowed automatically. Servers that need sign-in use OAuth with a
`client_id` from your config or dynamic client registration.

## Projects you trust

A project can carry its own plugins and settings. Some of them start programs, so
hayboat leaves these out until you trust the project:

- plugins, from the project's `.opencode` folder or its config;
- MCP servers, local and remote;
- `formatter`, `lsp`, `shell` and `identities`;
- a provider with a `package` that is not built in;
- shell commands inside the project's slash commands.

Everything else works in any project: instructions, skills, agents, models, permission rules
and slash commands that hold only text. When something was left out, hayboat says so.

    hayboat trust add                 # the current folder and everything inside it
    hayboat trust add ~/work/app      # a folder by name
    hayboat trust remove ~/work/app
    hayboat trust list

The commands edit `trusted_projects` in your own config; a project's config cannot set it.
`"*"` trusts every project. A Git worktree in another folder has to be trusted separately.

**Trust only code you would run yourself.** A trusted project's code can do anything you can,
including changing your config. Your own plugins and MCP servers belong in
`~/.config/hayboat`, where they work in every project.

## When no model is found

`hayboat models` and `hayboat run` say which model server address they tried, where
that address is set, and what happened: the server refused the connection, did not answer,
answered with something that is not a model list, or was refused by the network policy.
`hayboat models servers` shows the same for every configured server.

## Long sessions

When a conversation fills 60% of the model's context window, hayboat asks the model
for a summary and carries on from the summary and the most recent messages. With a small
model this can happen several times in one session. If the model does not follow the
summary form, its plain-text summary is used.

## Files and folders

| What | Where |
|---|---|
| Your config (keep it private: `chmod 600`) | `~/.config/hayboat/opencode.jsonc` |
| Project config | `opencode.jsonc` or `.opencode/` in the project |
| Sessions and logs | `~/.local/share/hayboat/` |
| Cache (the unpacked `rg` and grammars) | `~/.cache/hayboat/` |
| Background server | `127.0.0.1:49370` |

The config file name, the project folder name and the `OPENCODE_…` environment variables
are unchanged from OpenCode, so OpenCode's configuration documentation still applies.
hayboat's own folders and port are separate from OpenCode's, so both can be installed
for the same account. A project's `opencode.jsonc` is read by both.

## Settings for slow hardware

These defaults differ from OpenCode. Each can be changed on its own.

| Default | To change it |
|---|---|
| Experimental features are off | `OPENCODE_FLAGS=<name>` or `"experimental": { "<name>": true }` in the config |
| Code Mode (`execute`) and subagents are denied | A `permissions` rule in the config that allows `execute` or `subagent` |
| Scheduling, session and worktree tools are hidden | `"experimental": { "extended_tools": true }` |
| Sessions are not given a generated title | `"experimental": { "session_titles": true }` |
| Context is compacted at 60% of the window | `compaction` in the config |
| `~/.claude` and project `.claude` folders are ignored | `OPENCODE_ENABLE_CLAUDE_CODE=1` |
| Default local addresses are tried once, at startup | Add the server with `hayboat models add` |

`HAYBOAT_FULL=1` turns all of these back to OpenCode's behaviour at once. It does not
change the network policy.

## Known limits

- `hayboat upgrade` does nothing. Install a new version by running its `install.sh`.
- A model server named in your config that starts after hayboat is found within about
  30 seconds. One at a default address is found only when hayboat next starts
  (`hayboat service stop` ends a running background service).
- The first reply takes about a minute on the tested hardware, because the model has to
  read about 3,000 tokens of instructions and tool descriptions.
- Plugins named in a config are installed from an npm registry. That works only if the
  registry's host is allowed and reachable.
- The x86-64 builds were run only on CPUs with AVX2 (2013 or later). Bun's documentation
  says SSE4.2 (2008 or later) is enough; that was not tested.
- A server's kind is fixed when it is added. To change it, remove the server and add it
  again.

## Licence

hayboat is distributed under the Apache License 2.0 (`LICENSE`). The parts that come from
OpenCode stay under the MIT licence (`LICENSE-OpenCode`). Both files, and `NOTICE`, must stay
with every copy.

The binary contains the Bun runtime, ripgrep and other open-source software. Their
licences are in `licenses/` and `THIRD_PARTY_LICENSES.txt`.
