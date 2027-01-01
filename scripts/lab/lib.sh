#!/bin/bash
# Shared helpers for the Conversation Lab scripts.
# Source this file: `source scripts/lab/lib.sh`
#
# Env:
#   LAB_SERVER   server base URL (default http://localhost:3000)
#   LAB_PSQL     psql connection string (default postgres://postgres:postgres@localhost:5432/default)
#   LAB_WORKSPACE  workspace id (default the local Arxena workspace)
#   LAB_SCHEMA   workspace schema (derived from LAB_WORKSPACE when unset)

LAB_SERVER="${LAB_SERVER:-http://localhost:3000}"
LAB_PSQL="${LAB_PSQL:-postgres://postgres:postgres@localhost:5432/default}"
LAB_WORKSPACE="${LAB_WORKSPACE:-91a39322-7e06-4547-89a0-dfd00c2dec21}"

# uuidToBase36, same as getWorkspaceSchemaName in twenty-server
lab_schema_for() {
  python3 - "$1" <<'PY'
import sys
u = sys.argv[1].replace('-', '')
n = int(u, 16)
digits = '0123456789abcdefghijklmnopqrstuvwxyz'
s = ''
while n:
    s = digits[n % 36] + s
    n //= 36
print('workspace_' + s)
PY
}

LAB_SCHEMA="${LAB_SCHEMA:-$(lab_schema_for "$LAB_WORKSPACE")}"

lab_psql() {
  psql "$LAB_PSQL" -v ON_ERROR_STOP=1 "$@"
}

# Send a text message as a phone number (recruiter, client or candidate).
#   lab_send <phone> <message>
lab_send() {
  local phone="${1//[^0-9]/}"
  local message="$2"
  curl -s -X POST "$LAB_SERVER/webhook/lab/inbound" \
    -H 'Content-Type: application/json' \
    -d "$(python3 -c 'import json,sys; print(json.dumps({"fromPhone": sys.argv[1], "message": sys.argv[2]}))' "$phone" "$message")" \
    > /dev/null
}

# Send a document as a phone number (e.g. a signed offer letter).
#   lab_send_document <phone> <filename> [caption] [mimeType]
lab_send_document() {
  local phone="${1//[^0-9]/}"
  local filename="$2"
  local caption="${3:-}"
  local mime="${4:-application/pdf}"
  curl -s -X POST "$LAB_SERVER/webhook/lab/inbound" \
    -H 'Content-Type: application/json' \
    -d "$(python3 -c 'import json,sys; print(json.dumps({"fromPhone": sys.argv[1], "document": {"filename": sys.argv[2], "mimeType": sys.argv[3], "caption": sys.argv[4]}}))' "$phone" "$filename" "$mime" "$caption")" \
    > /dev/null
}

# Export a candidate's chat and put them back to never contacted. Needs
# CHAT_SIMULATION=true. Then send /reset as the recruiter in the project's chat.
#   lab_reset_candidate <candidateId>
lab_reset_candidate() {
  curl -s -X POST "$LAB_SERVER/webhook/lab/reset-candidate" \
    -H 'Content-Type: application/json' \
    -d "{\"workspaceId\": \"$LAB_WORKSPACE\", \"candidateId\": \"$1\"}"
}

# Print the last N transcript rows for a phone number.
#   lab_transcript <phone> [count]
lab_transcript() {
  local phone="${1//[^0-9]/}"
  local count="${2:-5}"
  curl -s "$LAB_SERVER/webhook/lab/transcript?phone=$phone" | python3 -c "
import sys, json
d = json.load(sys.stdin)
for m in d['messages'][-int(sys.argv[1]):]:
    print(m['createdAt'], m['typeOfMessage'], '|', (m.get('message') or '')[:400].replace('\n', ' '))
" "$count"
}

# Wait for a reply to a phone after a timestamp. The message we sent does not
# count. Sets LAB_ANSWERED_BY to recruiter, client, candidate, "lead intake" or
# unknown.
#   lab_wait_for_reply <phone> <sinceIso> [timeoutSeconds]
LAB_ANSWERED_BY=""
lab_wait_for_reply() {
  local phone="${1//[^0-9]/}"
  local since="$2"
  local timeout="${3:-180}"
  local deadline=$(( $(date +%s) + timeout ))
  LAB_ANSWERED_BY=""
  while [ "$(date +%s)" -lt "$deadline" ]; do
    LAB_ANSWERED_BY=$(curl -s "$LAB_SERVER/webhook/lab/transcript?phone=$phone" | python3 -c "
import sys, json
agents = {'agent_out': 'recruiter', 'client_out': 'client', 'lead_out': 'lead intake'}
inbound = {'agent_in', 'client_in', 'lead_in', 'email_out', 'calendar_out'}
for m in json.load(sys.stdin)['messages']:
    kind = m.get('typeOfMessage') or ''
    if (m.get('createdAt') or '') <= sys.argv[1] or kind in inbound or m.get('name') == 'candidateMessage':
        continue
    print(agents.get(kind) or ('candidate' if m.get('name') == 'botMessage' else 'unknown'))
    break
" "$since" || true)
    if [ -n "$LAB_ANSWERED_BY" ]; then
      return 0
    fi
    sleep 3
  done
  return 1
}

# SQL for a person's full number, joined from the calling code and the national
# number the way the app stores them. Older lab rows hold the full number alone.
#   lab_full_phone_sql <person alias>
lab_full_phone_sql() {
  echo "(CASE WHEN $1.\"phonesPrimaryPhoneNumber\" LIKE '+%' THEN '' ELSE COALESCE($1.\"phonesPrimaryPhoneCallingCode\", '') END || $1.\"phonesPrimaryPhoneNumber\")"
}

# SQL values for number, calling code and country, from an Indian +91 number.
# The lab only makes up Indian people.
lab_phone_values_sql() {
  if ! [[ "$1" =~ ^\+91[0-9]{10}$ ]]; then
    echo "$1 is not a +91 number with 10 digits; the lab only seeds Indian numbers" >&2
    return 1
  fi
  echo "'${1#+91}', '+91', 'IN'"
}

# Everyone a phone number belongs to, one per line: role|name|id
#   lab_who <phone>
lab_who() {
  local digits="${1//[^0-9]/}"
  local last10="${digits: -10}"
  lab_psql -tA -v phone="+$digits" -v needle="%$last10%" -v workspace="$LAB_WORKSPACE" <<SQL
SELECT 'client contact|' || COALESCE(cc.name, '?') || '|' || cc.id
FROM "$LAB_SCHEMA"."_clientContact" cc
JOIN "$LAB_SCHEMA".person p ON p.id = cc."personId"
WHERE cc."deletedAt" IS NULL
  AND (p."phonesPrimaryPhoneNumber" ILIKE :'needle' OR p."phonesAdditionalPhones"::text ILIKE :'needle')
ORDER BY cc."createdAt";
SELECT 'candidate|' || COALESCE(c.name, '?') || '|' || c.id
FROM "$LAB_SCHEMA"."_candidate" c
JOIN "$LAB_SCHEMA".person p ON p.id = c."peopleId"
WHERE c."deletedAt" IS NULL
  AND (p."phonesPrimaryPhoneNumber" ILIKE :'needle' OR p."phonesAdditionalPhones"::text ILIKE :'needle')
ORDER BY c."updatedAt" DESC;
SELECT 'login (' || COALESCE(r.label, 'no role') || ')|' || u.email || '|' || uw.id
FROM core."userWorkspace" uw
JOIN core."user" u ON u.id = uw."userId"
LEFT JOIN core."roleTarget" rt ON rt."userWorkspaceId" = uw.id
LEFT JOIN core."role" r ON r.id = rt."roleId"
WHERE uw."workspaceId" = :'workspace' AND uw."deletedAt" IS NULL AND uw."whatsappPhoneE164" = :'phone';
SQL
}

# The phone of a client contact, or nothing.
#   lab_client_phone <clientContactId>
lab_client_phone() {
  lab_psql -tA -v id="$1" <<SQL
SELECT $(lab_full_phone_sql p) FROM "$LAB_SCHEMA"."_clientContact" cc
JOIN "$LAB_SCHEMA".person p ON p.id = cc."personId"
WHERE cc.id = :'id' AND cc."deletedAt" IS NULL;
SQL
}

# Wait for the server to answer /healthz.
lab_wait_for_server() {
  local timeout="${1:-120}"
  local deadline=$(( $(date +%s) + timeout ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' "$LAB_SERVER/healthz")" = "200" ]; then
      return 0
    fi
    sleep 3
  done
  return 1
}

# Print the current UTC ISO timestamp (for lab_wait_for_reply).
lab_now() {
  date -u +%Y-%m-%dT%H:%M:%S.000Z
}
