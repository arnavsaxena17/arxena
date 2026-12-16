#!/bin/bash
# Seed a lab workspace with a recruiter, a client contact and N demo candidates.
#
#   scripts/lab/seed.sh [--workspace <id>] [--recruiter-phone <e164>] [--client-phone <e164>] [--candidates <n>]
#
# Idempotent: existing rows are reused by phone/email. Prints the ids the other
# lab scripts need (project, client contact, candidate ids).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib.sh"

RECRUITER_PHONE="${LAB_RECRUITER_PHONE:-+918411937769}"
CLIENT_PHONE="${LAB_CLIENT_PHONE:-+919800000101}"
CLIENT_NAME="${LAB_CLIENT_NAME:-Meera Iyer}"
CLIENT_EMAIL="${LAB_CLIENT_EMAIL:-meera.iyer@acmehealth.example}"
CANDIDATE_COUNT="${LAB_CANDIDATE_COUNT:-20}"
PROJECT_NAME="${LAB_PROJECT_NAME:-Senior Backend Engineer}"

while [ $# -gt 0 ]; do
  case "$1" in
    --workspace) LAB_WORKSPACE="$2"; shift 2 ;;
    --recruiter-phone) RECRUITER_PHONE="$2"; shift 2 ;;
    --client-phone) CLIENT_PHONE="$2"; shift 2 ;;
    --candidates) CANDIDATE_COUNT="$2"; shift 2 ;;
    --project) PROJECT_NAME="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
done

LAB_SCHEMA="$(lab_schema_for "$LAB_WORKSPACE")"

echo "workspace: $LAB_WORKSPACE"
echo "schema:    $LAB_SCHEMA"

# 1. Recruiter: an existing workspace member with a phone number.
RECRUITER_ID=$(lab_psql -tA -c "
  SELECT id FROM \"$LAB_SCHEMA\".\"workspaceMember\"
  WHERE \"deletedAt\" IS NULL
    AND COALESCE(\"typeWorkspaceMember\"::text, '') <> 'CLIENT_TYPE'
    AND \"phoneNumber\" = '$RECRUITER_PHONE'
  LIMIT 1;")

if [ -z "$RECRUITER_ID" ]; then
  echo "No workspace member with phone $RECRUITER_PHONE. Set --recruiter-phone to an existing member's number." >&2
  exit 1
fi

echo "recruiter: $RECRUITER_ID ($RECRUITER_PHONE)"

# 2. Client contact: a CLIENT_TYPE workspace member + core user + userWorkspace
#    phone binding + clientContact row + person. Reused when the phone exists.
CLIENT_PHONE_DIGITS="${CLIENT_PHONE//[^0-9]/}"
CLIENT_LAST10="${CLIENT_PHONE_DIGITS: -10}"

CLIENT_CONTACT_ID=$(lab_psql -tA -c "
  SELECT cc.id
  FROM \"$LAB_SCHEMA\".\"_clientContact\" cc
  JOIN \"$LAB_SCHEMA\".person p ON p.id = cc.\"personId\"
  WHERE cc.\"deletedAt\" IS NULL
    AND p.\"phonesPrimaryPhoneNumber\" ILIKE '%$CLIENT_LAST10%'
  LIMIT 1;")

if [ -z "$CLIENT_CONTACT_ID" ]; then
  CLIENT_FIRST="${CLIENT_NAME%% *}"
  CLIENT_LAST="${CLIENT_NAME#* }"

  CLIENT_USER_ID=$(lab_psql -tA -c "
    INSERT INTO core.\"user\" (email, \"firstName\", \"lastName\", \"isEmailVerified\")
    VALUES ('$CLIENT_EMAIL', '$CLIENT_FIRST', '$CLIENT_LAST', true)
    ON CONFLICT (email) DO UPDATE SET \"firstName\" = EXCLUDED.\"firstName\"
    RETURNING id;")

  lab_psql -q -c "
    INSERT INTO core.\"userWorkspace\" (\"userId\", \"workspaceId\", \"whatsappPhoneE164\", \"whatsappStatus\", \"whatsappConnectedAt\")
    VALUES ('$CLIENT_USER_ID', '$LAB_WORKSPACE', '$CLIENT_PHONE', 'ACTIVE', NOW())
    ON CONFLICT (\"userId\", \"workspaceId\") DO UPDATE
      SET \"whatsappPhoneE164\" = EXCLUDED.\"whatsappPhoneE164\",
          \"whatsappStatus\" = 'ACTIVE',
          \"whatsappConnectedAt\" = COALESCE(core.\"userWorkspace\".\"whatsappConnectedAt\", NOW());"

  CLIENT_MEMBER_ID=$(lab_psql -tA -c "
    INSERT INTO \"$LAB_SCHEMA\".\"workspaceMember\"
      (\"nameFirstName\", \"nameLastName\", \"userEmail\", \"userId\", \"typeWorkspaceMember\", \"colorScheme\")
    VALUES ('$CLIENT_FIRST', '$CLIENT_LAST', '$CLIENT_EMAIL', '$CLIENT_USER_ID', 'CLIENT_TYPE', 'System')
    RETURNING id;")

  CLIENT_PERSON_ID=$(lab_psql -tA -c "
    INSERT INTO \"$LAB_SCHEMA\".person
      (\"nameFirstName\", \"nameLastName\", \"phonesPrimaryPhoneNumber\", \"emailsPrimaryEmail\", \"jobTitle\")
    VALUES ('$CLIENT_FIRST', '$CLIENT_LAST', '$CLIENT_PHONE', '$CLIENT_EMAIL', 'Head of Talent')
    RETURNING id;")

  CLIENT_CONTACT_ID=$(lab_psql -tA -c "
    INSERT INTO \"$LAB_SCHEMA\".\"_clientContact\"
      (name, \"clientRole\", \"userId\", \"workspaceMemberId\", \"personId\", \"createdByName\", \"updatedByName\")
    VALUES ('$CLIENT_NAME', 'HIRING_MANAGER', '$CLIENT_USER_ID', '$CLIENT_MEMBER_ID', '$CLIENT_PERSON_ID', 'Lab Seed', 'Lab Seed')
    RETURNING id;")
fi

echo "clientContact: $CLIENT_CONTACT_ID ($CLIENT_PHONE)"

# 3. Project: reuse the named project for the recruiter, or create one.
PROJECT_ID=$(lab_psql -tA -c "
  SELECT id FROM \"$LAB_SCHEMA\".\"_project\"
  WHERE \"deletedAt\" IS NULL AND name = '$PROJECT_NAME' AND \"recruiterId\" = '$RECRUITER_ID'
  ORDER BY \"createdAt\" ASC LIMIT 1;")

if [ -z "$PROJECT_ID" ]; then
  PROJECT_ID=$(lab_psql -tA -c "
    INSERT INTO \"$LAB_SCHEMA\".\"_project\"
      (name, \"searchName\", \"recruiterId\", \"primaryClientContactId\", \"isActive\", \"projectStatus\", \"createdByName\", \"updatedByName\")
    VALUES ('$PROJECT_NAME', '$PROJECT_NAME', '$RECRUITER_ID', '$CLIENT_CONTACT_ID', true, 'OPEN', 'Lab Seed', 'Lab Seed')
    RETURNING id;")
fi

echo "project: $PROJECT_ID ($PROJECT_NAME)"

# 4. Candidates: N demo candidates on the project, each with a Person.
lab_psql -q -c "
DO \$\$
DECLARE
  names text[] := ARRAY[
    'Aarav Mehta','Diya Sharma','Rohan Iyer','Ananya Nair','Kabir Singh',
    'Ishita Rao','Vikram Desai','Sneha Kulkarni','Arjun Menon','Priya Reddy',
    'Nikhil Joshi','Meghna Pillai','Siddharth Verma','Tanvi Bhatt','Rahul Kapoor',
    'Neha Agarwal','Karan Malhotra','Pooja Shetty','Aditya Ghosh','Riya Chatterjee'
  ];
  i int;
  p_id uuid;
  c_id uuid;
  phone text;
  email text;
  first text;
  last text;
BEGIN
  FOR i IN 1..$CANDIDATE_COUNT LOOP
    first := split_part(names[i], ' ', 1);
    last := split_part(names[i], ' ', 2);
    phone := '+9199000002' || lpad(i::text, 2, '0');
    email := lower(first) || '.' || lower(last) || '@example.com';

    SELECT id INTO p_id FROM \"$LAB_SCHEMA\".person
      WHERE \"phonesPrimaryPhoneNumber\" = phone AND \"deletedAt\" IS NULL LIMIT 1;

    IF p_id IS NULL THEN
      INSERT INTO \"$LAB_SCHEMA\".person
        (\"nameFirstName\", \"nameLastName\", \"phonesPrimaryPhoneNumber\", \"emailsPrimaryEmail\", \"jobTitle\", \"jobCompanyName\")
      VALUES (first, last, phone, email, 'Senior Backend Engineer', 'Demo Tech ' || i)
      RETURNING id INTO p_id;
    END IF;

    SELECT id INTO c_id FROM \"$LAB_SCHEMA\".\"_candidate\"
      WHERE \"peopleId\" = p_id AND \"projectId\" = '$PROJECT_ID' AND \"deletedAt\" IS NULL LIMIT 1;

    IF c_id IS NULL THEN
      INSERT INTO \"$LAB_SCHEMA\".\"_candidate\"
        (name, \"peopleId\", \"projectId\", status, \"messagingChannel\", \"candConversationStatus\",
         \"candidateFlags\", source, campaign)
      VALUES (names[i], p_id, '$PROJECT_ID', 'SOURCED', 'WHATSAPP_OFFICIAL', NULL,
        '{\"startChat\": false, \"stopChat\": false, \"startOutreach\": false, \"stopOutreach\": false, \"wakeUps\": [], \"laneTurns\": []}'::jsonb,
        'lab_seed', 'lab_seed');
    END IF;
  END LOOP;
END \$\$;"

echo "candidates: $CANDIDATE_COUNT on $PROJECT_ID"
echo
echo "export LAB_WORKSPACE=$LAB_WORKSPACE"
echo "export LAB_SCHEMA=$LAB_SCHEMA"
echo "export LAB_RECRUITER_PHONE=$RECRUITER_PHONE"
echo "export LAB_CLIENT_PHONE=$CLIENT_PHONE"
echo "export LAB_CLIENT_CONTACT_ID=$CLIENT_CONTACT_ID"
echo "export LAB_PROJECT_ID=$PROJECT_ID"
