#!/bin/bash
# Walk the recruiting lifecycle in the Conversation Lab, one step at a time.
#
#   scripts/lab/run-flow.sh [--yes] [--from <step>]
#
# Each step sends a message as the recruiter/client/candidate and waits for the
# reply. If the agent asks a numbered question, the script answers "1" and waits
# again. With --yes it does not pause between steps.
#
# Env: see lib.sh. Set LAB_PROJECT_ID, LAB_CLIENT_CONTACT_ID, LAB_CLIENT_PHONE,
# LAB_RECRUITER_PHONE, LAB_CANDIDATE_PHONES (space-separated) from seed.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib.sh"

RECRUITER_PHONE="${LAB_RECRUITER_PHONE:-+918411937769}"
CLIENT_PHONE="${LAB_CLIENT_PHONE:-+919800000101}"
CANDIDATE_PHONES="${LAB_CANDIDATE_PHONES:-+919900000201 +919900000203}"
AUTO_YES=0
FROM_STEP=1

while [ $# -gt 0 ]; do
  case "$1" in
    --yes) AUTO_YES=1 ;;
    --from) FROM_STEP="${2:-1}"; shift ;;
    *) echo "unknown arg: $1" >&2; exit 1 ;;
  esac
  shift
done

# Send a message and wait for the reply; answer "1" if the agent asks a question.
#   step <role> <phone> <message>
step() {
  local role="$1" phone="$2" message="$3"
  local since
  since="$(lab_now)"
  lab_send "$phone" "$message"
  echo ">>> [$role] $message"
  if ! lab_wait_for_reply "$phone" "$since" "${LAB_REPLY_TIMEOUT:-240}"; then
    echo "!!! no reply within ${LAB_REPLY_TIMEOUT:-240}s" >&2
    return 1
  fi
  local reply
  reply="$(lab_transcript "$phone" 1)"
  echo "<<< $reply"
  if echo "$reply" | grep -qE '(^|[^0-9])1[.)]|reply with|choose|option'; then
    since="$(lab_now)"
    lab_send "$phone" "1"
    echo ">>> [$role] 1"
    if lab_wait_for_reply "$phone" "$since" "${LAB_REPLY_TIMEOUT:-240}"; then
      echo "<<< $(lab_transcript "$phone" 1)"
    fi
  fi
}

pause() {
  if [ "$AUTO_YES" = "1" ]; then return 0; fi
  read -r -p "--- press Enter for step $1 (Ctrl-C to stop) ---" _
}

run_step() {
  local n="$1"; shift
  if [ "$n" -lt "$FROM_STEP" ]; then return 0; fi
  pause "$n"
  echo
  echo "=== Step $n ==="
  "$@"
}

run_step 1 step client "$CLIENT_PHONE" \
  "We need a Senior Backend Engineer in Bengaluru, hybrid, 35-45 LPA. I will share the JD shortly."

run_step 2 step client "$CLIENT_PHONE" \
  "Here is the JD for the Senior Backend Engineer role."

run_step 3 step recruiter "$RECRUITER_PHONE" \
  "The client shared the JD for Senior Backend Engineer. Please start sourcing for this project."

run_step 4 step recruiter "$RECRUITER_PHONE" \
  "I have added the sourced candidates to the Senior Backend Engineer project. Please start the candidate chat stage for all of them."

run_step 5 step recruiter "$RECRUITER_PHONE" \
  "Shortlist 10 of the screening-complete candidates and share them with the client, with a shortlist document."

run_step 6 step client "$CLIENT_PHONE" \
  "I like the shortlisted candidates. Please schedule the next rounds."

run_step 7 step recruiter "$RECRUITER_PHONE" \
  "Yes, start the interview scheduling chat for all of them."

run_step 8 step recruiter "$RECRUITER_PHONE" \
  "Please send the client the interview reminders: one batch reminder now, one at the start of the interview day, and one before each interview. Share each candidate's CV with the client for the interview."

run_step 9 step client "$CLIENT_PHONE" \
  "Feedback for each candidate: strong on backend design, good communication. Move the top candidates to the next round."

run_step 10 step client "$CLIENT_PHONE" \
  "Move the top candidates to the next round with the panel member on the next available date."

run_step 11 step recruiter "$RECRUITER_PHONE" \
  "Both offers are verbally accepted. Please record the offer terms on both candidates, then prepare offer letters for both and share them with the candidates. Also share the offer terms with the client for her records."

run_step 12 step recruiter "$RECRUITER_PHONE" \
  "Please generate the offer letter PDFs for both candidates using code_interpreter, then share each with the candidate via share_document. Also send both offer letters to the client for her records."

for phone in $CANDIDATE_PHONES; do
  run_step 13 bash -c "source '$SCRIPT_DIR/lib.sh'; since=\$(lab_now); lab_send_document '$phone' 'Signed Offer Letter.pdf' 'Signed. I accept the offer.'; echo '>>> [candidate $phone] signed offer letter'; lab_wait_for_reply '$phone' \"\$since\" 240 && lab_transcript '$phone' 1"
done

run_step 14 step recruiter "$RECRUITER_PHONE" \
  "Both candidates have returned signed offer letters. Please record the signed offer and joining date for both candidates, and set up joining reminders."

run_step 15 step recruiter "$RECRUITER_PHONE" \
  "Both candidates have joined today. Please mark the position as closed, update their joining records, and let the client know the position is filled."

echo
echo "=== Done. Check state with: scripts/lab/flow.sh status ==="
