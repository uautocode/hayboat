#!/bin/bash
# accept.sh <label> [scripted|real] -- run the fixture task with a built binary in a clean environment.
#   scripted (default): tools/scripted-llm.py plays the model, so the result does not depend on a real server.
#   real: uses the model server in LLM, which must be set: LLM=http://HOST:PORT tools/accept.sh <label> real
# Clean environment: empty variables, fresh HOME, PATH without Bun or Node, started from the task folder.
# Network: netblock.so refuses every connection except the model server and loopback, and strace records every
# connection attempt. This is the weaker test; the stronger one is a real firewall on the target network.
# Passes when: exit code 0, pytest passes in the task folder, and nothing was refused or attempted elsewhere.
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
LABEL=${1:?label}; MODE=${2:-scripted}; T=${TIMEOUT:-900}
BIN=${BIN:-$HB_ROOT/dist/linux-x64/cli-linux-x64/bin/hayboat}
R="$HB_ROOT/work/accept/$LABEL"; chmod -R u+w "$R" 2>/dev/null; rm -rf "$R"; mkdir -p "$R/home/.config/hayboat" "$R/tmp" "$R/task"
[ -f "$HB_ROOT/.tools/netblock.so" ] || gcc -shared -fPIC -O2 -o "$HB_ROOT/.tools/netblock.so" "$HB_ROOT/tools/netblock.c" -ldl
cp -r "$HB_ROOT/tools/fixtures/task/." "$R/task/"; git -C "$R/task" init -q; git -C "$R/task" add -A
git -C "$R/task" -c user.name=t -c user.email=t@t commit -qm initial
if [ "$MODE" = scripted ]; then
  PORT=${PORT:-9731}; python3 "$HB_ROOT/tools/scripted-llm.py" $PORT "$R/llm" & LP=$!; trap 'kill $LP 2>/dev/null' EXIT
  URL="http://127.0.0.1:$PORT"; ALLOW="127.0.0.1:$PORT"; sleep 1
else
  URL=${LLM:?set LLM=http://HOST:PORT to the real model server}; ALLOW=${URL#http://}
fi
echo "{ \"providers\": { \"llamacpp\": { \"settings\": { \"baseURL\": \"$URL/v1\" } } } }" > "$R/home/.config/hayboat/opencode.jsonc"
[ -n "$CONFIG" ] && cp "$CONFIG" "$R/home/.config/hayboat/opencode.jsonc"
cd "$R/task" || exit 1; S=$(date +%s)
env -i HOME="$R/home" PATH=/usr/bin:/bin TERM=xterm TMPDIR="$R/tmp" PYTHONUSERBASE="${PYTHONUSERBASE:-$HOME/.local}" \
  NETBLOCK_LOG="$R/blocked.txt" NETBLOCK_ALLOW="$ALLOW" LD_PRELOAD="$HB_ROOT/.tools/netblock.so" \
  strace -f -qq -e trace=connect -o "$R/strace.txt" \
  timeout $T "$BIN" run --standalone --auto "$(cat "$HB_ROOT/tools/fixtures/task-prompt.txt")" > "$R/run-stdout.txt" 2> "$R/run-stderr.txt"
E=$?; D=$(( $(date +%s) - S ))
python3 -m pytest -q > "$R/pytest.txt" 2>&1; PT=$?
# Every inet destination tried, other than loopback and the model server.
python3 - "$R/strace.txt" > "$R/destinations.txt" <<'PY'
import re, sys, collections
c = collections.Counter()
for line in open(sys.argv[1]):
    m = re.search(r'sin_port=htons\((\d+)\), sin_addr=inet_addr\("([^"]+)"\)', line) or \
        re.search(r'sin6_port=htons\((\d+)\).*inet_pton\(AF_INET6, "([^"]+)"', line)
    if m: c[f"{m.group(2)}:{m.group(1)}"] += 1
for k in sorted(c): print(c[k], k)
PY
OUTSIDE=$(grep -vE " (127\.[0-9.]+|::1|::ffff:127\.[0-9.]+):[0-9]+$| ${ALLOW//./\\.}$" "$R/destinations.txt" | wc -l)
BLOCKED=$( [ -f "$R/blocked.txt" ] && wc -l < "$R/blocked.txt" || echo 0 )
RESULT=FAIL; [ $E = 0 ] && [ $PT = 0 ] && [ "$OUTSIDE" = 0 ] && [ "$BLOCKED" = 0 ] && RESULT=PASS
echo "$RESULT mode=$MODE exit=$E seconds=$D pytest=$PT outside_destinations=$OUTSIDE refused=$BLOCKED" | tee "$R/result.txt"
[ $RESULT = PASS ]
