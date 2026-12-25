#!/bin/bash
# Drive the recruiting flow in the Conversation Lab.
#
#   scripts/lab/flow.sh say recruiter "message"        # send as the recruiter, wait for the reply
#   scripts/lab/flow.sh say client "message"           # send as the default client contact
#   scripts/lab/flow.sh say client <client-id> "message"  # send as that client contact
#   scripts/lab/flow.sh say any <phone> "message"      # send from any number, report who answered
#   scripts/lab/flow.sh say candidate <phone> "message"
#   scripts/lab/flow.sh doc <phone> <filename> [caption]
#   scripts/lab/flow.sh transcript <phone> [count]
#   scripts/lab/flow.sh status                         # project + candidate state
#   scripts/lab/flow.sh wait <phone> <sinceIso> [timeout]
#
# Env (see lib.sh): LAB_SERVER, LAB_PSQL, LAB_WORKSPACE, LAB_SCHEMA,
# LAB_RECRUITER_PHONE, LAB_CLIENT_PHONE, LAB_PROJECT_ID.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib.sh"

RECRUITER_PHONE="${LAB_RECRUITER_PHONE:-+918411937769}"
CLIENT_PHONE="${LAB_CLIENT_PHONE:-+919800000101}"
PROJECT_ID="${LAB_PROJECT_ID:-}"
UUID_PATTERN="^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$"

usage() {
  sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

cmd="${1:-}"
shift || true

case "$cmd" in
  say)
    role="${1:-}"; shift || true
    # Which agent must answer. Every form goes through the same routing as a
    # real message; nothing here can force one.
    expected=""
    case "$role" in
      recruiter)
        phone="$RECRUITER_PHONE"
        expected="recruiter"
        ;;
      client)
        phone="$CLIENT_PHONE"
        expected="client"
        if [[ "${1:-}" =~ $UUID_PATTERN ]]; then
          client_id="$1"; shift
          phone="$(lab_client_phone "$client_id")"
          if [ -z "$phone" ]; then
            echo "client contact $client_id has no phone (or does not exist). Give them a test phone and login first:" >&2
            echo "  bash scripts/lab/seed.sh client $client_id" >&2
            exit 1
          fi
        fi
        ;;
      candidate|any)
        phone="${1:-}"; shift || true
        ;;
      *) usage ;;
    esac
    message="${1:-}"
    if [ -z "$phone" ] || [ -z "$message" ]; then usage; fi

    who="$(lab_who "$phone")"
    echo "from: $phone"
    if [ -n "$who" ]; then
      echo "$who" | awk -F'|' '{ print "  " $1 ": " $2 " (" $3 ")" }'
    else
      echo "  unknown number"
    fi
    if [ "$(echo "$who" | grep -c '^client contact|' || true)" -gt 1 ]; then
      echo "warning: more than one client contact has this phone; the server uses the first one listed" >&2
    fi

    since="$(lab_now)"
    if ! lab_send "$phone" "$message"; then
      echo "could not reach $LAB_SERVER; is the server running (or restarting)?" >&2
      exit 1
    fi
    echo "sent: $message"
    if ! lab_wait_for_reply "$phone" "$since" "${LAB_REPLY_TIMEOUT:-240}"; then
      echo "no reply within ${LAB_REPLY_TIMEOUT:-240}s; check the server/worker logs" >&2
      exit 1
    fi
    echo "answered by: $LAB_ANSWERED_BY"
    echo "--- reply ---"
    lab_transcript "$phone" 3
    if [ -n "$expected" ] && [ "$LAB_ANSWERED_BY" != "$expected" ]; then
      echo "WRONG AGENT: expected $expected, answered by $LAB_ANSWERED_BY" >&2
      exit 1
    fi
    ;;
  doc)
    phone="${1:-}"; filename="${2:-}"; caption="${3:-}"
    if [ -z "$phone" ] || [ -z "$filename" ]; then usage; fi
    since="$(lab_now)"
    lab_send_document "$phone" "$filename" "$caption"
    echo "sent document as $phone: $filename"
    if lab_wait_for_reply "$phone" "$since" "${LAB_REPLY_TIMEOUT:-240}"; then
      echo "--- reply ---"
      lab_transcript "$phone" 3
    else
      echo "no reply within ${LAB_REPLY_TIMEOUT:-240}s" >&2
      exit 1
    fi
    ;;
  transcript)
    lab_transcript "${1:-}" "${2:-5}"
    ;;
  wait)
    lab_wait_for_reply "${1:-}" "${2:-}" "${3:-240}" && echo "reply arrived" || { echo "timeout" >&2; exit 1; }
    ;;
  status)
    if [ -z "$PROJECT_ID" ]; then
      echo "set LAB_PROJECT_ID (see scripts/lab/seed.sh output)" >&2
      exit 1
    fi
    lab_psql -c "
      SELECT name, \"projectStatus\", \"isActive\", \"outreachStatus\"
      FROM \"$LAB_SCHEMA\".\"_project\" WHERE id = '$PROJECT_ID';"
    lab_psql -c "
      SELECT name, \"candConversationStatus\", \"clientDecision\",
             \"sharedAt\" IS NOT NULL AS shared,
             COALESCE(offer->>'acceptanceStatus', CASE WHEN offer->>'acceptedAt' IS NOT NULL THEN 'accepted' END) AS offer_status,
             joining->>'status' AS joining_status,
             joining->>'joiningDate' AS joining_date
      FROM \"$LAB_SCHEMA\".\"_candidate\"
      WHERE \"projectId\" = '$PROJECT_ID' AND \"deletedAt\" IS NULL
      ORDER BY name;"
    ;;
  *)
    usage
    ;;
esac
