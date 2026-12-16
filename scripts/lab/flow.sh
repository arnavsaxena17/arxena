#!/bin/bash
# Drive the recruiting flow in the Conversation Lab.
#
#   scripts/lab/flow.sh say recruiter "message"        # send as the recruiter, wait for the reply
#   scripts/lab/flow.sh say client "message"           # send as the client contact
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

usage() {
  sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

cmd="${1:-}"
shift || true

case "$cmd" in
  say)
    role="${1:-}"; shift || true
    case "$role" in
      recruiter)
        phone="$RECRUITER_PHONE"
        message="${1:-}"
        ;;
      client)
        phone="$CLIENT_PHONE"
        message="${1:-}"
        ;;
      candidate)
        phone="${1:-}"; shift || true
        message="${1:-}"
        ;;
      *) usage ;;
    esac
    if [ -z "$message" ]; then usage; fi
    since="$(lab_now)"
    lab_send "$phone" "$message"
    echo "sent as $role ($phone): $message"
    if lab_wait_for_reply "$phone" "$since" "${LAB_REPLY_TIMEOUT:-240}"; then
      echo "--- reply ---"
      lab_transcript "$phone" 3
    else
      echo "no reply within ${LAB_REPLY_TIMEOUT:-240}s; check the server/worker logs" >&2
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
      SELECT name, status, \"candConversationStatus\", \"clientDecision\",
             \"sharedAt\" IS NOT NULL AS shared,
             offer->>'acceptanceStatus' AS offer_status,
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
