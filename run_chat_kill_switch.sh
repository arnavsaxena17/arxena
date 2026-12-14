#!/usr/bin/env bash
#
# Flip the chat kill switch in packages/twenty-server/.env and restart the
# server + worker so the new value is picked up.

set -euo pipefail

ENV_REL_PATH="packages/twenty-server/.env"
DEFAULT_REMOTE_REPO="/home/ubuntu/twenty"
DEFAULT_SSH_KEY="$HOME/.ssh/arxmukti-key.pem"
HEALTH_PATH="/webhook/chat-kill-switch"
# Seconds to wait for the restarted server to report the new value.
VERIFY_TIMEOUT="${CHAT_KILL_SWITCH_VERIFY_TIMEOUT:-90}"

REMOTE_HOST=""
REMOTE_KEY=""
REMOTE_REPO="$DEFAULT_REMOTE_REPO"
DO_RESTART=1
DO_VERIFY=1
DRY_RUN=0
RESTART_CMD=""
VALUE_ARG=""

usage() {
  cat <<'USAGE_EOF'
Flip the chat kill switch in packages/twenty-server/.env and restart the
server + worker so the new value is picked up.

Usage:
  ./run_chat_kill_switch.sh all
  ./run_chat_kill_switch.sh outbound
  ./run_chat_kill_switch.sh inbound,agent
  ./run_chat_kill_switch.sh none          # unset -> normal operation
  ./run_chat_kill_switch.sh status        # show current value

Run it on the production box, or from your laptop with --host:
  ./run_chat_kill_switch.sh all --host ubuntu@1.2.3.4

Flags:
  --host <host>     Run over SSH on <host> (e.g. ubuntu@1.2.3.4 or an alias)
  --key <path>      SSH key for --host (default: ~/.ssh/arxmukti-key.pem)
  --repo <path>     Repo root on the remote host (default: /home/ubuntu/twenty)
  --no-restart      Only edit the env file
  --no-verify       Skip the post-restart health check
  --restart-cmd <c> Restart with <c> instead of pm2 (e.g. "npx nx start twenty-server")
  --dry-run         Show the resulting line without writing
  -h, --help        Show this help
USAGE_EOF
}

die() {
  echo "error: $*" >&2
  exit 1
}

need_value() {
  [[ $# -ge 2 && -n "$2" ]] || die "$1 requires a value"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) need_value "$@"; REMOTE_HOST="$2"; shift 2 ;;
    --key) need_value "$@"; REMOTE_KEY="$2"; shift 2 ;;
    --repo) need_value "$@"; REMOTE_REPO="$2"; shift 2 ;;
    --no-restart) DO_RESTART=0; shift ;;
    --no-verify) DO_VERIFY=0; shift ;;
    --restart-cmd) need_value "$@"; RESTART_CMD="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) die "unknown flag: $1 (try --help)" ;;
    *)
      [[ -z "$VALUE_ARG" ]] || die "unexpected extra argument: $1"
      VALUE_ARG="$1"
      shift
      ;;
  esac
done

[[ -n "$VALUE_ARG" ]] || { usage; exit 1; }

# Normalize the requested value into what the app understands.
normalize_value() {
  local raw
  raw="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"

  case "$raw" in
    ''|none|unset|off|false|0|no) echo ""; return ;;
    all|true|on|yes|1|'*') echo "all"; return ;;
  esac

  local scope
  local joined=""
  local IFS=','
  for scope in $raw; do
    case "$scope" in
      all|true|on|yes|1|'*') echo "all"; return ;;
      outbound|inbound|agent) ;;
      *) die "invalid value '$1' (use: all | outbound | inbound | agent | none, comma-separated)" ;;
    esac
    case ",$joined," in
      *",$scope,"*) ;;
      *) joined="${joined:+$joined,}$scope" ;;
    esac
  done

  [[ -n "$joined" ]] || die "invalid value '$1'"
  echo "$joined"
}

# Remote mode: re-run this same script over SSH on the production host.
if [[ -n "$REMOTE_HOST" ]]; then
  key="${REMOTE_KEY:-$DEFAULT_SSH_KEY}"
  ssh_opts=(-o StrictHostKeyChecking=no -o ConnectTimeout=15)
  if [[ -f "$key" ]]; then
    ssh_opts+=(-i "$key")
  fi

  remote_args=("$VALUE_ARG")
  if [[ "$DO_RESTART" -eq 0 ]]; then remote_args+=(--no-restart); fi
  if [[ "$DO_VERIFY" -eq 0 ]]; then remote_args+=(--no-verify); fi
  if [[ "$DRY_RUN" -eq 1 ]]; then remote_args+=(--dry-run); fi
  if [[ -n "$RESTART_CMD" ]]; then remote_args+=(--restart-cmd "$RESTART_CMD"); fi

  quoted_args=""
  for arg in "${remote_args[@]}"; do
    quoted_args+=" $(printf '%q' "$arg")"
  done

  echo ">>> Running on $REMOTE_HOST (repo: $REMOTE_REPO)"
  exec ssh "${ssh_opts[@]}" "$REMOTE_HOST" \
    "CHAT_KILL_SWITCH_REPO_ROOT=$(printf '%q' "$REMOTE_REPO") bash -s --$quoted_args" \
    < "${BASH_SOURCE[0]}"
fi

if [[ -n "${CHAT_KILL_SWITCH_REPO_ROOT:-}" ]]; then
  REPO_ROOT="$CHAT_KILL_SWITCH_REPO_ROOT"
else
  REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
fi

ENV_FILE="$REPO_ROOT/$ENV_REL_PATH"
[[ -f "$ENV_FILE" ]] || die "env file not found: $ENV_FILE"

current_value() {
  awk '
    /^[[:space:]]*(export[[:space:]]+)?CHAT_KILL_SWITCH[[:space:]]*=/ {
      sub(/^[^=]*=[[:space:]]*/, "")
      sub(/[[:space:]]*$/, "")
      print
      exit
    }
  ' "$ENV_FILE"
}

server_port() {
  local port
  port="$(awk -F= '/^[[:space:]]*PORT[[:space:]]*=/{print $2; exit}' "$ENV_FILE" | tr -d '[:space:]')"
  echo "${port:-3000}"
}

# Restart so the process re-reads .env (dotenv only loads at boot).
restart_server() {
  if [[ -n "$RESTART_CMD" ]]; then
    echo ">>> Restarting with: $RESTART_CMD"
    bash -c "$RESTART_CMD"
    return 0
  fi

  if command -v pm2 >/dev/null 2>&1; then
    echo ">>> Restarting twenty-server and twenty-worker via pm2"
    pm2 restart twenty-server twenty-worker \
      || pm2 restart twenty-server \
      || die "pm2 restart failed"
    return 0
  fi

  # Local dev: `nest start --watch` respawns its child on file changes, and the
  # child re-reads .env at boot. Touching a source file is enough.
  if pgrep -f 'nest start --watch' >/dev/null 2>&1; then
    local trigger="$REPO_ROOT/packages/twenty-server/src/main.ts"
    if [[ -f "$trigger" ]]; then
      echo ">>> pm2 not found; triggering the watch server to reload"
      touch "$trigger"
      return 0
    fi
  fi

  echo "pm2 not found and no watch server running."
  echo "Restart twenty-server manually, or pass --restart-cmd '<command>'."
  return 1
}

# Poll the readout endpoint until it reports the value we just wrote.
verify_live_value() {
  if [[ "$DO_VERIFY" -eq 0 ]] || ! command -v curl >/dev/null 2>&1; then
    return 0
  fi

  local port url expected body last_body attempts
  port="$(server_port)"
  url="http://127.0.0.1:${port}${HEALTH_PATH}"
  expected="\"raw\":\"${NEW_VALUE}\""
  last_body=""
  attempts=$(( VERIFY_TIMEOUT / 2 ))

  echo ">>> Waiting for the server to report CHAT_KILL_SWITCH=${NEW_VALUE:-<unset>}"
  for _ in $(seq 1 "$attempts"); do
    if body="$(curl -fsS --max-time 2 "$url" 2>/dev/null)"; then
      last_body="$body"
      # Tolerate whitespace differences in the JSON readout.
      if [[ "${body// /}" == *"$expected"* ]]; then
        echo "live: $body"
        return 0
      fi
    fi
    sleep 2
  done

  if [[ -n "$last_body" ]]; then
    echo "warning: server still reports the old value after ${VERIFY_TIMEOUT}s: $last_body" >&2
    echo "warning: it may not have restarted; check the server logs" >&2
  else
    echo "warning: server did not answer $url within ${VERIFY_TIMEOUT}s; check the server logs" >&2
  fi
  return 1
}

if [[ "$VALUE_ARG" == "status" ]]; then
  echo "env file: $ENV_FILE"
  echo "CHAT_KILL_SWITCH=$(current_value)"
  if [[ "$DO_VERIFY" -eq 1 ]] && command -v curl >/dev/null 2>&1; then
    if body="$(curl -fsS --max-time 3 "http://127.0.0.1:$(server_port)${HEALTH_PATH}" 2>/dev/null)"; then
      echo "live: $body"
    else
      echo "live: server not reachable on port $(server_port)"
    fi
  fi
  exit 0
fi

NEW_VALUE="$(normalize_value "$VALUE_ARG")"

if [[ "$NEW_VALUE" == "$(current_value)" ]]; then
  echo "CHAT_KILL_SWITCH is already '${NEW_VALUE}' in $ENV_FILE"
  if [[ "$DO_RESTART" -eq 0 ]]; then
    exit 0
  fi
  # The file can be right while the running process is stale, so restart anyway.
  echo ">>> Restarting anyway so the running server picks it up"
  restart_server || exit 1
  verify_live_value
  exit $?
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "would set CHAT_KILL_SWITCH=${NEW_VALUE} in $ENV_FILE"
  exit 0
fi

cp -p "$ENV_FILE" "$ENV_FILE.bak"
tmp_file="$(mktemp "$ENV_FILE.XXXXXX")"
trap 'rm -f "$tmp_file"' EXIT

# Keep CRLF files CRLF so the diff stays clean.
line_ending=""
if grep -q $'\r' "$ENV_FILE" 2>/dev/null; then
  line_ending=$'\r'
fi

awk -v new_value="$NEW_VALUE" -v eol="$line_ending" '
  BEGIN { done = 0 }
  /^[[:space:]]*(export[[:space:]]+)?CHAT_KILL_SWITCH[[:space:]]*=/ {
    if (!done) {
      print "CHAT_KILL_SWITCH=" new_value eol
      done = 1
    }
    next
  }
  { print }
  END {
    if (!done) {
      print ""
      print "# Single kill switch for all chat traffic. Leave unset/false for normal operation."
      print "# Values: true | all | outbound | inbound | agent | comma-separated combination"
      print "CHAT_KILL_SWITCH=" new_value eol
    }
  }
' "$ENV_FILE" > "$tmp_file"

# Write in place so the file keeps its owner and permissions.
cat "$tmp_file" > "$ENV_FILE"

echo "CHAT_KILL_SWITCH=${NEW_VALUE:-<unset>} written to $ENV_FILE"
echo "backup: $ENV_FILE.bak"

if [[ "$DO_RESTART" -eq 0 ]]; then
  echo "skipping restart (--no-restart); the change takes effect on next boot"
  exit 0
fi

restart_server || exit 1
verify_live_value
exit $?
