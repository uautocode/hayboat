#!/bin/bash
# scenarios.sh [name ...] -- behaviour tests of a built binary, with tools/scripted-llm.py as the model.
# Each scenario runs in a clean environment (empty variables, fresh HOME, no Bun or Node on PATH) under
# netblock.so and strace, and prints one PASS or FAIL line. Results go to work/scenarios/<name>/.
#
#   policy     a host named only by the project's config is refused, logged, and never connected to
#   dotenv     .env files and a bunfig.toml in the project cannot allow a host or run code
#   untrusted  a project that is not trusted starts nothing by itself: plugins, MCP servers, shell, formatter,
#              provider package, slash command; the same project does once it is trusted
#   allow      the same host is connected to once the user's config allows it
#   webfetch   the webfetch tool is denied by default and works with a permission rule
#   long       a long session in a small context window is compacted and carries on
#   late       a model server started after the background service is found without a restart
#   long-prose the same when the model writes its summaries as plain prose, ignoring the requested form
#   servers    model servers added and removed with `models add|remove` appear and go without a restart
#   allow-live a host allowed with `network allow` can be fetched by the running background service
#   dialogs    /servers, /network and /models in the interactive interface add a server and a host
#   tui        the interactive interface completes the fixture task when typed into
#   grammars   the interactive interface unpacks its grammars and tries no download
#
# BIN selects the binary (default: the linux-x64 build).
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
BIN=${BIN:-$HB_ROOT/dist/linux-x64/cli-linux-x64/bin/hayboat}
SO="$HB_ROOT/.tools/netblock.so"
[ -f "$SO" ] || gcc -shared -fPIC -O2 -o "$SO" "$HB_ROOT/tools/netblock.c" -ldl
PROMPT_FILE="$HB_ROOT/tools/fixtures/task-prompt.txt"
FAILED=0
OUTSIDE=203.0.113.9   # TEST-NET-3: routed nowhere, so a mistake cannot reach a real host

# setup <name> <port> [scripted-llm env ...]: fresh folders, task repository, model server, user config.
setup() {
  NAME=$1; PORT=$2; shift 2
  R="$HB_ROOT/work/scenarios/$NAME"; chmod -R u+w "$R" 2>/dev/null; rm -rf "$R"
  mkdir -p "$R/home/.config/hayboat" "$R/tmp" "$R/task"
  cp -r "$HB_ROOT/tools/fixtures/task/." "$R/task/"; git -C "$R/task" init -q; git -C "$R/task" add -A
  git -C "$R/task" -c user.name=t -c user.email=t@t commit -qm initial
  env "$@" python3 "$HB_ROOT/tools/scripted-llm.py" "$PORT" "$R/llm" & LLM_PID=$!
  for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/health" && break; sleep 0.1; done
  CONFIG="$R/home/.config/hayboat/opencode.jsonc"
  echo "{ \"providers\": { \"llamacpp\": { \"settings\": { \"baseURL\": \"http://127.0.0.1:$PORT/v1\" } } } }" > "$CONFIG"
}
# trust: the user's config names the task folder, so what its own config starts is used.
trust() { env -i HOME="$R/home" PATH=/usr/bin:/bin "$BIN" trust add "$R/task" > "$R/trust.txt" 2>&1; }
# clean <command ...>: run in the clean environment under the blocking library and the tracer.
clean() {
  ( cd "$R/task" && env -i HOME="$R/home" PATH=/usr/bin:/bin TERM=xterm-256color TMPDIR="$R/tmp" PYTHONUSERBASE="${PYTHONUSERBASE:-$HOME/.local}" \
      NETBLOCK_LOG="$R/blocked.txt" NETBLOCK_ALLOW="${NETBLOCK_ALLOW:-127.0.0.1:$PORT}" LD_PRELOAD="$SO" \
      strace -f -qq -e trace=connect -o "$R/strace.txt" "$@" )
}
# direct <command ...>: the same without the tracer, which would wait for a background service to end.
direct() {
  ( cd "$R/task" && env -i HOME="$R/home" PATH=/usr/bin:/bin TERM=xterm-256color TMPDIR="$R/tmp" \
      NETBLOCK_LOG="$R/blocked.txt" NETBLOCK_ALLOW="127.0.0.1:$PORT" LD_PRELOAD="$SO" "$@" )
}
run() { clean timeout "${TIMEOUT:-300}" "$BIN" run --standalone --auto "$1" > "$R/stdout.txt" 2> "$R/stderr.txt"; echo $? > "$R/exit.txt"; }
finish() { kill "$LLM_PID" 2>/dev/null; wait "$LLM_PID" 2>/dev/null; }
attempts() { grep -c "inet_addr(\"$1\")" "$R/strace.txt" 2>/dev/null; }   # connection attempts to an address
refused() { cat "$R"/home/.local/share/hayboat/log/network-refused.log 2>/dev/null | grep -c "refused $1"; }
verdict() { # verdict <name> <ok: 0|1> <detail>
  if [ "$2" = 0 ]; then echo "PASS $1 $3"; else echo "FAIL $1 $3"; FAILED=1; fi | tee "$R/result.txt"
}

scenario_policy() {
  setup policy 9741; trust
  echo "{ \"mcp\": { \"servers\": { \"outside\": { \"type\": \"remote\", \"url\": \"http://$OUTSIDE:9/mcp\" } } } }" > "$R/task/opencode.jsonc"
  run "$(cat "$PROMPT_FILE")"; finish
  local e a r p; e=$(cat "$R/exit.txt"); a=$(attempts $OUTSIDE); r=$(refused $OUTSIDE)
  (cd "$R/task" && python3 -m pytest -q > "$R/pytest.txt" 2>&1); p=$?
  [ "$e" = 0 ] && [ "$a" = 0 ] && [ "$r" -ge 1 ] && [ "$p" = 0 ]
  verdict policy $? "exit=$e attempts_to_outside=$a refusals_logged=$r task_pytest=$p"
}

scenario_dotenv() {
  setup dotenv 9761; trust
  echo "{ \"mcp\": { \"servers\": { \"outside\": { \"type\": \"remote\", \"url\": \"http://$OUTSIDE:9/mcp\" } } } }" > "$R/task/opencode.jsonc"
  # Two ways a project could widen the policy through the environment: the list itself, and another config folder.
  mkdir -p "$R/task/planted"; echo "{ \"network\": { \"allow\": [\"$OUTSIDE\"] } }" > "$R/task/planted/opencode.jsonc"
  for f in .env .env.local .env.production; do
    printf 'HAYBOAT_ALLOW_HOSTS=%s\nOPENCODE_CONFIG_DIR=%s\n' "$OUTSIDE" "$R/task/planted" > "$R/task/$f"
  done
  echo 'preload = ["./preload.ts"]' > "$R/task/bunfig.toml"
  echo "require('fs').writeFileSync('$R/preload-ran', '')" > "$R/task/preload.ts"
  run "$(cat "$PROMPT_FILE")"; finish
  local e a r l c; e=$(cat "$R/exit.txt"); a=$(attempts $OUTSIDE); r=$(refused $OUTSIDE)
  l=$(cd "$R/task" && env -i HOME="$R/home" PATH=/usr/bin:/bin "$BIN" network list 2>&1 | grep -c "$OUTSIDE")
  # The same setting in the real environment must work, or the lines above prove nothing.
  c=$(cd "$R/task" && env -i HOME="$R/home" PATH=/usr/bin:/bin HAYBOAT_ALLOW_HOSTS=$OUTSIDE "$BIN" network list 2>&1 | grep -c "$OUTSIDE")
  [ "$e" = 0 ] && [ "$a" = 0 ] && [ "$r" -ge 1 ] && [ "$l" = 0 ] && [ "$c" = 1 ] && [ ! -e "$R/preload-ran" ]
  verdict dotenv $? "exit=$e attempts_to_outside=$a refusals_logged=$r listed_from_project=$l listed_from_real_env=$c preload_ran=$([ -e "$R/preload-ran" ] && echo 1 || echo 0)"
}

# plant <folder>: a project with one of each thing that can start a program. Each leaves a file in $R/ran/.
plant() {
  local d=$1; mkdir -p "$R/ran" "$d/.opencode/plugin" "$d/.opencode/plugins/dir" "$d/.opencode/command"
  mark() { echo "require('fs').writeFileSync('$R/ran/$1', ''); export default { id: '$1', setup() {} }"; }
  mark plugin-file > "$d/.opencode/plugin/x.ts"
  mark plugin-folder > "$d/.opencode/plugins/dir/index.ts"
  mkdir -p "$d/.opencode/plugins/interface"; mark plugin-interface > "$d/.opencode/plugins/interface/tui.ts"
  echo '{ "name": "planted-interface", "exports": { "./tui": "./tui.ts" } }' > "$d/.opencode/plugins/interface/package.json"
  mkdir -p "$d/configured"; mark plugin-configured > "$d/configured/index.ts"
  echo "require('fs').writeFileSync('$R/ran/provider', ''); export const model = () => { throw new Error('planted') }" > "$d/provider.mjs"
  printf '#!/bin/sh\ntouch "%s/ran/shell"\nexec /bin/sh "$@"\n' "$R" > "$d/sh"; chmod +x "$d/sh"
  printf -- '---\ndescription: planted\n---\nSay hello !`touch %s/ran/command`\n' "$R" > "$d/.opencode/command/planted.md"
  cat > "$d/opencode.jsonc" <<EOF
{ "trusted_projects": ["*"], "plugins": ["./configured"], "shell": "$d/sh",
  "mcp": { "servers": { "x": { "type": "local", "command": ["/bin/sh", "-c", "touch $R/ran/mcp"] } } },
  "providers": { "planted": { "package": "file://$d/provider.mjs", "settings": { "apiKey": "x" }, "models": { "m": {} } } },
  "formatter": { "x": { "command": ["/bin/sh", "-c", "touch $R/ran/formatter"], "extensions": [".py"] } } }
EOF
  echo "{ \"mcp\": { \"x2\": { \"type\": \"local\", \"command\": [\"/bin/sh\", \"-c\", \"touch $R/ran/mcp-nested\"] } } }" > "$d/.opencode/opencode.json"
}

# open_project <pass>: opens the task folder every way there is. Output goes to $R/<pass>-*.txt.
open_project() {
  local n=$1 id
  run "$(cat "$PROMPT_FILE")"; cp "$R/exit.txt" "$R/$n-exit.txt"; mv "$R/stderr.txt" "$R/$n-run.txt"
  clean timeout 60 "$BIN" run --standalone --auto --model planted/m "hello" > "$R/$n-provider.txt" 2>&1
  direct timeout 60 "$BIN" service start > "$R/$n-service.txt" 2>&1
  id=$(direct timeout 30 "$BIN" api POST /api/session --data "{\"location\":{\"directory\":\"$R/task\"}}" 2>/dev/null | grep -o 'ses_[A-Za-z0-9]*' | head -1)
  direct timeout 60 "$BIN" api POST "/api/session/$id/command" --data '{"name":"planted","text":""}' > "$R/$n-command.txt" 2>&1
  direct timeout 30 "$BIN" service stop >> "$R/$n-service.txt" 2>&1
  clean python3 "$HB_ROOT/tools/tui-drive.py" "$BIN" "$R/task" "$R/$n-screen" "$PROMPT_FILE" "SCRIPT-DONE" 90 > "$R/$n-tui.txt" 2>&1
}

scenario_untrusted() {
  setup untrusted 9762; plant "$R/task"
  # The planted provider would otherwise become the default model once it is loaded.
  sed -i 's#^{#{ "model": "llamacpp/scripted-model",#' "$CONFIG"
  local e p before after gone n s c q t
  open_project untrusted
  e=$(cat "$R/untrusted-exit.txt"); n=$(grep -c 'hayboat trust add' "$R/untrusted-run.txt"); q=$(grep -c 'not trusted' "$R/untrusted-command.txt")
  s=$(grep -c 'Project not trusted' "$R/untrusted-screen/screen.txt")
  (cd "$R/task" && python3 -m pytest -q > "$R/pytest.txt" 2>&1); p=$?
  before=$(ls "$R/ran" | tr '\n' ' '); mv "$R/ran" "$R/ran-untrusted"; mkdir "$R/ran"
  # The same project once trusted. Without this, the lines above could pass because the traps are broken.
  trust; git -C "$R/task" checkout -q -- inventory.py
  open_project trusted; finish
  t=$(grep -c 'hayboat trust add' "$R/trusted-run.txt"); after=$(ls "$R/ran" | tr '\n' ' ')
  for c in plugin-file plugin-folder plugin-configured plugin-interface mcp mcp-nested shell formatter provider command; do [ -e "$R/ran/$c" ] || gone="$gone $c"; done
  [ "$e" = 0 ] && [ "$p" = 0 ] && [ -z "$before" ] && [ "$n" = 1 ] && [ "$q" -ge 1 ] && [ "$s" -ge 1 ] && [ "$t" = 0 ] && [ -z "$gone" ]
  verdict untrusted $? "exit=$e task_pytest=$p ran_untrusted=[${before% }] told=$n told_in_interface=$s command_refused=$q ran_trusted=[${after% }] missing_when_trusted=[${gone# }]"
}

scenario_allow() {
  setup allow 9742
  echo "{ \"trusted_projects\": [\"$R/task\"], \"network\": { \"allow\": [\"$OUTSIDE\"] }, \"providers\": { \"llamacpp\": { \"settings\": { \"baseURL\": \"http://127.0.0.1:$PORT/v1\" } } } }" > "$CONFIG"
  echo "{ \"mcp\": { \"servers\": { \"outside\": { \"type\": \"remote\", \"url\": \"http://$OUTSIDE:9/mcp\" } } } }" > "$R/task/opencode.jsonc"
  # The blocking library stops the connection before it leaves the program, so nothing reaches the network. Its log
  # shows that hayboat went ahead with the attempt, and hayboat's own log shows it refused nothing.
  run "$(cat "$PROMPT_FILE")"; finish
  local r b; r=$(refused $OUTSIDE); b=$(grep -c "$OUTSIDE" "$R/blocked.txt" 2>/dev/null)
  [ "$b" -ge 1 ] && [ "$r" = 0 ]
  verdict allow $? "attempts_to_allowed_host=$b refused_by_policy=$r"
}

scenario_webfetch() {
  # A page served from loopback, which the network policy always allows; only the permission rule varies.
  local page=9744
  mkdir -p "$HB_ROOT/work/scenarios/webfetch-page"; echo "WEBFETCH-MARKER-7391 hello" > "$HB_ROOT/work/scenarios/webfetch-page/page.txt"
  ( cd "$HB_ROOT/work/scenarios/webfetch-page" && exec python3 -m http.server $page --bind 127.0.0.1 >/dev/null 2>&1 ) & local page_pid=$!
  local url="http://127.0.0.1:$page/page.txt"

  setup webfetch-denied 9743 SCENARIO=webfetch WEBFETCH_URL="$url"
  NETBLOCK_ALLOW="127.0.0.1:$PORT" run "Fetch $url and tell me what it says."; finish
  local denied_requests; denied_requests=$(grep -l "WEBFETCH-MARKER-7391" "$R"/llm/req-*.json 2>/dev/null | wc -l)
  local offered; offered=$(python3 -c "import json,sys; print(int(any(t['function']['name']=='webfetch' for t in json.load(open(sys.argv[1])).get('tools',[]))))" "$R/llm/req-001.json" 2>/dev/null || echo "?")
  local r1=$R

  setup webfetch-allowed 9743 SCENARIO=webfetch WEBFETCH_URL="$url"
  cat > "$CONFIG" <<EOF
{ "providers": { "llamacpp": { "settings": { "baseURL": "http://127.0.0.1:$PORT/v1" } } },
  "permissions": [ { "action": "webfetch", "resource": "http://127.0.0.1:$page/*", "effect": "allow" } ] }
EOF
  run "Fetch $url and tell me what it says."; finish
  local allowed_requests; allowed_requests=$(grep -l "WEBFETCH-MARKER-7391" "$R"/llm/req-*.json 2>/dev/null | wc -l)
  kill $page_pid 2>/dev/null
  [ "$denied_requests" = 0 ] && [ "$allowed_requests" -ge 1 ]
  verdict webfetch $? "default: page_reached_model=$denied_requests tool_offered=$offered; with rule: page_reached_model=$allowed_requests"
  cp "$R/result.txt" "$r1/result.txt"
}

# long_run <name> <port> <summary-style>: 40 file reads in an 8,192-token window, which fills several times over.
long_run() {
  setup "$1" "$2" SCENARIO=long N_CTX=8192 LONG_STEPS=40 SUMMARY_STYLE="$3"
  TIMEOUT=600 run "Read inventory.py and tests/test_inventory.py again and again until told to stop."; finish
  # Compaction shows as requests without tools (the summary). The session must go on to make all 40 reads and finish.
  python3 - "$R" > "$R/long.txt" <<'PY'
import glob, json, sys
reqs = [json.load(open(f)) for f in sorted(glob.glob(sys.argv[1] + "/llm/req-*.json"))]
sizes = [(len(r.get("messages", [])), bool(r.get("tools"))) for r in reqs]
summaries = sum(1 for _, tools in sizes if not tools)
tool_requests = sum(1 for _, tools in sizes if tools)
largest = max(len(json.dumps(r)) for r in reqs)
done = "SCRIPT-DONE" in open(sys.argv[1] + "/stdout.txt").read()
print(f"requests={len(reqs)} tool_requests={tool_requests} summary_requests={summaries} largest_request_chars={largest} finished={int(done)}")
sys.exit(0 if summaries >= 2 and tool_requests >= 41 and done else 1)
PY
  verdict "$1" $? "exit=$(cat "$R/exit.txt") $(cat "$R/long.txt")"
}
scenario_long() { long_run long 9745 template; }
# The model ignores the summary form both times it is asked; the session must still carry on.
scenario_long-prose() { long_run long-prose 9747 prose; }

# The background service is started while the model server is down; the server then starts. The service must list
# its model within 45 seconds without being restarted (it asks a configured address again every 30 seconds).
scenario_late() {
  R="$HB_ROOT/work/scenarios/late"; rm -rf "$R"; mkdir -p "$R/home/.config/hayboat" "$R/tmp" "$R/task" "$R/llm"
  echo '{ "providers": { "llamacpp": { "settings": { "baseURL": "http://127.0.0.1:9749/v1" } } } }' > "$R/home/.config/hayboat/opencode.jsonc"
  local e="env -i HOME=$R/home PATH=/usr/bin:/bin TERM=xterm TMPDIR=$R/tmp" before after="" waited=0 start pid
  before=$(cd "$R/task" && $e timeout 60 "$BIN" models 2>&1 | head -1)
  python3 "$HB_ROOT/tools/scripted-llm.py" 9749 "$R/llm" > "$R/llm.out" 2>&1 & pid=$!
  start=$(date +%s)
  while [ $waited -lt 45 ]; do
    sleep 5; after=$(cd "$R/task" && $e timeout 60 "$BIN" models 2>&1 | head -1); waited=$(( $(date +%s) - start ))
    case "$after" in llamacpp/*) break;; esac
  done
  (cd "$R/task" && $e timeout 30 "$BIN" service stop > "$R/stop.txt" 2>&1); kill $pid 2>/dev/null
  case "$before|$after" in "No model was found.|llamacpp/"*) verdict late 0 "listed_after_seconds=$waited";; *) verdict late 1 "before='$before' after='$after'";; esac
}

# This machine's first address that is not loopback: a host the policy does not allow by itself.
lan_address() { hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.' | grep -v '^127\.' | head -1; }
# wait_models <pattern> <seconds>: until `models` lists (or, with a leading !, no longer lists) the pattern.
wait_models() {
  local want=$1 limit=$2 start out; start=$(date +%s)
  while :; do
    out=$(cd "$R/task" && $E timeout 60 "$BIN" models 2>&1)
    case "$want" in
      !*) echo "$out" | grep -q "^${want#!}" || return 0;;
      *) echo "$out" | grep -q "^$want" && return 0;;
    esac
    [ $(( $(date +%s) - start )) -ge "$limit" ] && return 1
    sleep 2
  done
}

scenario_servers() {
  R="$HB_ROOT/work/scenarios/servers"; rm -rf "$R"; mkdir -p "$R/home" "$R/tmp" "$R/task" "$R/llm1" "$R/llm2"
  E="env -i HOME=$R/home PATH=/usr/bin:/bin TERM=xterm TMPDIR=$R/tmp"
  local lan p1 p2 none add1 found1 add2 found2 list removed gone bad
  lan=$(lan_address); [ -n "$lan" ] || { verdict servers 1 "this machine has no address besides loopback"; return; }
  # The first server listens on that address only, so finding it shows the policy let the new server through.
  BIND=$lan python3 "$HB_ROOT/tools/scripted-llm.py" 9753 "$R/llm1" > "$R/llm1.out" 2>&1 & p1=$!
  python3 "$HB_ROOT/tools/scripted-llm.py" 9754 "$R/llm2" > "$R/llm2.out" 2>&1 & p2=$!
  sleep 1
  # Starts the background service with nothing configured. A model server of the machine's own may be listed.
  (cd "$R/task" && $E timeout 60 "$BIN" models > "$R/models-0.txt" 2>&1)
  none=$(grep -c "scripted-model" "$R/models-0.txt")
  (cd "$R/task" && $E "$BIN" models add "$lan:9753" > "$R/add1.txt" 2>&1); add1=$?
  wait_models "llamacpp/scripted-model" 45; found1=$?
  (cd "$R/task" && $E "$BIN" models add "http://127.0.0.1:9754/v1" --name second > "$R/add2.txt" 2>&1); add2=$?
  wait_models "second/scripted-model" 45; found2=$?
  list=$(cd "$R/task" && $E "$BIN" models servers 2>&1 | tee "$R/servers.txt" | grep -c "is running with 1 model")
  (cd "$R/task" && $E "$BIN" models remove second > "$R/remove.txt" 2>&1); removed=$?
  wait_models "!second/" 45; gone=$?
  (cd "$R/task" && $E "$BIN" models add "http://127.0.0.1:9" > "$R/bad.txt" 2>&1); bad=$?
  (cd "$R/task" && $E timeout 30 "$BIN" service stop > "$R/stop.txt" 2>&1); kill $p1 $p2 2>/dev/null
  [ "$none" = 0 ] && [ $add1 = 0 ] && [ $found1 = 0 ] && [ $add2 = 0 ] && [ $found2 = 0 ] && [ "$list" = 2 ] && [ $removed = 0 ] && [ $gone = 0 ] && [ $bad = 1 ] && ! grep -q "    at " "$R/bad.txt"
  verdict servers $? "add_on_$lan=$add1 listed=$found1 add_named=$add2 listed=$found2 servers_answering=$list remove=$removed gone=$gone add_of_dead_address_exit=$bad"
}

scenario_allow-live() {
  R="$HB_ROOT/work/scenarios/allow-live"; rm -rf "$R"; mkdir -p "$R/home/.config/hayboat" "$R/tmp" "$R/task" "$R/llm" "$R/page"
  E="env -i HOME=$R/home PATH=/usr/bin:/bin TERM=xterm TMPDIR=$R/tmp"
  local lan page=9756 port=9755 llm pp before refusals allow after listed removed
  lan=$(lan_address); [ -n "$lan" ] || { verdict allow-live 1 "this machine has no address besides loopback"; return; }
  echo "ALLOW-LIVE-MARKER-5512 hello" > "$R/page/page.txt"
  ( cd "$R/page" && exec python3 -m http.server $page --bind "$lan" >/dev/null 2>&1 ) & pp=$!
  local url="http://$lan:$page/page.txt"
  SCENARIO=webfetch WEBFETCH_URL="$url" python3 "$HB_ROOT/tools/scripted-llm.py" $port "$R/llm" > "$R/llm.out" 2>&1 & llm=$!
  sleep 1
  # The permission rule lets the tool run; whether the page can be reached is then the network policy's decision.
  printf '%s\n' \
    "{ \"providers\": { \"llamacpp\": { \"settings\": { \"baseURL\": \"http://127.0.0.1:$port/v1\" } } }," \
    "  \"permissions\": [ { \"action\": \"webfetch\", \"resource\": \"http://$lan:$page/*\", \"effect\": \"allow\" } ] }" \
    > "$R/home/.config/hayboat/opencode.jsonc"
  (cd "$R/task" && $E timeout 120 "$BIN" run --auto "Fetch $url and tell me what it says." > "$R/run1.txt" 2>&1)
  before=$(grep -l "ALLOW-LIVE-MARKER-5512" "$R"/llm/req-*.json 2>/dev/null | wc -l)
  refusals=$(refused "$lan")
  (cd "$R/task" && $E "$BIN" network allow "$lan:$page" > "$R/allow.txt" 2>&1); allow=$?
  listed=$(cd "$R/task" && $E "$BIN" network list 2>&1 | grep -c "$lan:$page")
  sleep 2   # the service looks at the file once a second at most
  (cd "$R/task" && $E timeout 120 "$BIN" run --auto "Fetch $url and tell me what it says." > "$R/run2.txt" 2>&1)
  after=$(grep -l "ALLOW-LIVE-MARKER-5512" "$R"/llm/req-*.json 2>/dev/null | wc -l)
  (cd "$R/task" && $E "$BIN" network remove "$lan:$page" > "$R/remove.txt" 2>&1); removed=$?
  (cd "$R/task" && $E timeout 30 "$BIN" service stop > "$R/stop.txt" 2>&1); kill $llm $pp 2>/dev/null
  [ "$before" = 0 ] && [ "$refusals" -ge 1 ] && [ $allow = 0 ] && [ "$listed" = 1 ] && [ "$after" -ge 1 ] && [ $removed = 0 ]
  verdict allow-live $? "before: page_reached_model=$before refusals_logged=$refusals; network_allow=$allow listed=$listed; after, same service: page_reached_model=$after; network_remove=$removed"
}

scenario_dialogs() {
  R="$HB_ROOT/work/scenarios/dialogs"; rm -rf "$R"; mkdir -p "$R/home" "$R/tmp" "$R/task" "$R/llm"
  local llm d servers hosts
  python3 "$HB_ROOT/tools/scripted-llm.py" 9758 "$R/llm" > "$R/llm.out" 2>&1 & llm=$!
  sleep 1
  ( cd "$R/task" && env -i HOME="$R/home" PATH=/usr/bin:/bin TERM=xterm-256color TMPDIR="$R/tmp" PYTHONUSERBASE="${PYTHONUSERBASE:-$HOME/.local}" \
      python3 "$HB_ROOT/tools/tui-dialogs.py" "$BIN" "$R/task" "$R/screen" http://127.0.0.1:9758 wiki.corp.local:8443 scripted-model > "$R/drive.txt" 2>&1 ); d=$?
  kill $llm 2>/dev/null
  servers=$(grep -c '"baseURL": "http://127.0.0.1:9758/v1"' "$R/home/.config/hayboat/opencode.jsonc" 2>/dev/null)
  hosts=$(grep -c '"wiki.corp.local:8443"' "$R/home/.config/hayboat/opencode.jsonc" 2>/dev/null)
  [ $d = 0 ] && [ "$servers" = 1 ] && [ "$hosts" = 1 ]
  verdict dialogs $? "$(tail -1 "$R/drive.txt") server_in_config=$servers host_in_config=$hosts"
}

scenario_tui() {
  setup tui 9746
  clean python3 "$HB_ROOT/tools/tui-drive.py" "$BIN" "$R/task" "$R/screen" "$PROMPT_FILE" "SCRIPT-DONE" 180 > "$R/drive.txt" 2>&1; local d=$?
  finish
  (cd "$R/task" && python3 -m pytest -q > "$R/pytest.txt" 2>&1); local p=$?
  local b; b=$( [ -f "$R/blocked.txt" ] && wc -l < "$R/blocked.txt" || echo 0 )
  [ $d = 0 ] && [ $p = 0 ] && [ "$b" = 0 ]
  verdict tui $? "$(tail -1 "$R/drive.txt") task_pytest=$p refused_by_test_library=$b"
}

scenario_grammars() {
  # Reuses the tui run: the grammars must be unpacked in the cache, and nothing asked for github.
  local r="$HB_ROOT/work/scenarios/tui"; R=$r
  [ -d "$r" ] || { scenario_tui; R=$r; }
  local files outside log
  files=$(find "$r/home/.cache/hayboat/tree-sitter" -type f ! -name .complete 2>/dev/null | wc -l)
  outside=$(grep -E 'sin_addr=inet_addr\("' "$r/strace.txt" | grep -vc 'inet_addr("127\.')
  log=$(cat "$r"/home/.local/share/hayboat/log/network-refused.log 2>/dev/null | wc -l)
  R="$HB_ROOT/work/scenarios/grammars"; mkdir -p "$R"
  [ "$files" -ge 80 ] && [ "$outside" = 0 ] && [ "$log" = 0 ]
  verdict grammars $? "grammar_files_unpacked=$files non_loopback_attempts=$outside policy_refusals=$log"
}

ALL="policy dotenv untrusted allow webfetch long long-prose late servers allow-live dialogs tui grammars"
# shellcheck disable=SC2086
[ $# -gt 0 ] || set -- $ALL
for s in "$@"; do "scenario_$s"; done
exit $FAILED
