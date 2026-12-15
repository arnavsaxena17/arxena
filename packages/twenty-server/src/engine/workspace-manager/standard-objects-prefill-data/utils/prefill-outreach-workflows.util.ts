import { FieldActorSource } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import {
  AUTO_SELECT_SMART_MODEL_ID,
  PermissionFlagType,
  SystemPermissionFlag,
} from 'twenty-shared/constants';

import { type EntityManager } from 'typeorm';
import { v5 } from 'uuid';

import { LOCAL_PLACE_CLASSIFIER_MODEL_ID } from 'src/engine/core-modules/outreach-command/prompts/local-place-classifier.prompt';
import { OUTREACH_SEEDED_AGENT_SYSTEM_PROMPTS } from 'src/engine/core-modules/outreach-command/prompts/outreach.prompts';

import {
  OUTREACH_SEEDED_EXTRACT_SIGNALS_SCHEMA,
  OUTREACH_SEEDED_FALLBACK_EMAIL_SCHEMA,
  OUTREACH_SEEDED_LINKEDIN_MESSAGE_SCHEMA,
  OUTREACH_SEEDED_QUALIFY_PROSPECT_SCHEMA,
  OUTREACH_SEEDED_LOCAL_PLACE_CLASSIFIER_SCHEMA,
  OUTREACH_SEEDED_REPLY_SCHEMA,
} from 'src/engine/core-modules/outreach-command/prompts/outreach-seeded-agent-schemas';

import { getOutreachLogicFunctionIds } from 'src/engine/workspace-manager/standard-objects-prefill-data/utils/prefill-outreach-logic-functions.util';
import { retireDuplicateOutreachSequencerWorkflows } from 'src/engine/workspace-manager/standard-objects-prefill-data/utils/outreach-workflow-cleanup.util';
import {
  buildCandidateSequencerGraph,
  inferOutreachSequencerGraphOptionsFromSteps,
  OUTREACH_WORKFLOW_GRAPH_TEMPLATES,
} from 'src/engine/workspace-manager/standard-objects-prefill-data/data/outreach-workflow-graphs';

import {
  OUTREACH_WORKFLOW_NAMES_TO_DEACTIVATE,
  SEEDED_OUTREACH_WORKFLOW,
} from 'src/engine/workspace-manager/standard-objects-prefill-data/constants/seeded-outreach-workflow-names.const';

import {
  OUTREACH_WF_AGENT_EMAIL,
  OUTREACH_WF_AGENT_EXTRACT,
  OUTREACH_WF_AGENT_LINKEDIN,
  OUTREACH_WF_AGENT_QUALIFY,
  OUTREACH_WF_AGENT_LOCAL_PLACE,
  OUTREACH_WF_AGENT_REPLY,
  OUTREACH_WF_FIELD,
  OUTREACH_WF_HARVEST_PROJECT_ID,
} from 'src/engine/workspace-manager/standard-objects-prefill-data/data/outreach-workflow-graph-helpers';

const OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE =
  'c8e4d2b1-7a90-4f33-9e16-5b0c8a1d4e72';

// Structured extraction is copy-from-transcript + validated downstream; DeepSeek
// is cheaper/faster than the smart models and more reliable than Gemini Flash.
export const OUTREACH_EXTRACT_SIGNALS_MODEL_ID =
  'openrouter/deepseek/deepseek-v4.1-flash-1214';

export const OUTREACH_EXTRACT_SIGNALS_AGENT_NAME =
  'gtm-outreach-extract-signals';

const GRAPH_SLUGS: Record<string, string> = Object.fromEntries(
  Object.values(SEEDED_OUTREACH_WORKFLOW).map((entry) => [
    entry.name,
    entry.slug,
  ]),
);

const tableExists = async ({
  schemaName,
  tableName,
  entityManager,
}: {
  schemaName: string;
  tableName: string;
  entityManager: EntityManager;
}) => {
  const rows = (await entityManager.query(
    `
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = $1
        AND table_name = $2
      LIMIT 1
    `,
    [schemaName, tableName],
  )) as unknown[];

  return rows.length > 0;
};

const LF_TOKEN_TO_ID_KEY = {
  '__LF_search-people-for-company__': 'searchPeopleForCompanyId',
  '__LF_search-people__': 'searchPeopleId',
  '__LF_upload-profiles-to-crm__': 'uploadProfilesToCrmId',
  '__LF_search-companies__': 'searchCompaniesId',
  '__LF_upsert-companies__': 'upsertCompaniesId',
  '__LF_enrich-contact__': 'enrichContactId',
  '__LF_get-calendar-availability__': 'getCalendarAvailabilityId',
  '__LF_fetch-linkedin-messages__': 'fetchLinkedinMessagesId',
  '__LF_fetch-linkedin-profile__': 'fetchLinkedinProfileId',
  '__LF_validate-inbound-signals__': 'validateInboundSignalsId',
  '__LF_select-outreach-workspace-member__': 'selectWorkspaceMemberId',
  '__LF_get-project-attachments__': 'getProjectAttachmentsId',
  '__LF_notify-member-system-email__': 'notifyMemberSystemEmailId',
  '__LF_render-outreach-draft-template__': 'renderDraftTemplateId',
  '__LF_create-referral-candidate__': 'createReferralCandidateId',
  '__LF_plan-local-business-city-coverage__':
    'planLocalBusinessCityCoverageId',
  '__LF_fetch-and-upsert-local-businesses__':
    'fetchAndUpsertLocalBusinessesId',
  '__LF_classify-and-upsert-local-places__': 'classifyAndUpsertLocalPlacesId',
  '__LF_outreach-send-wave-admission__': 'sendWaveAdmissionId',
  '__LF_outreach-company-dedupe__': 'companyDedupeId',
} as const;

export const getOutreachWorkflowPrefillIds = (workspaceId: string) => {
  const ids: Record<
    string,
    {
      workflowId: string;
      workflowVersionId: string;
      coreWorkflowId: string;
      coreWorkflowVersionId: string;
      workflowUniversalIdentifier: string;
      workflowVersionUniversalIdentifier: string;
    }
  > = {};

  for (const slug of Object.values(GRAPH_SLUGS)) {
    ids[slug] = {
      workflowId: v5(
        `gtmOutreachWorkflow:${slug}:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
      workflowVersionId: v5(
        `gtmOutreachWorkflowVersion:${slug}:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
      coreWorkflowId: v5(
        `gtmOutreachCoreWorkflow:${slug}:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
      coreWorkflowVersionId: v5(
        `gtmOutreachCoreWorkflowVersion:${slug}:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
      workflowUniversalIdentifier: v5(
        `gtmOutreachWorkflowUniversalIdentifier:${slug}:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
      workflowVersionUniversalIdentifier: v5(
        `gtmOutreachWorkflowVersionUniversalIdentifier:${slug}:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
    };
  }

  return ids;
};

export const getOutreachAgentIds = (workspaceId: string) => ({
  linkedinMessage: v5(
    `gtmOutreachAgent:linkedinMessage:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  fallbackEmail: v5(
    `gtmOutreachAgent:fallbackEmail:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  reply: v5(
    `gtmOutreachAgent:reply:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  extractSignals: v5(
    `gtmOutreachAgent:extractSignals:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  qualifyProspect: v5(
    `gtmOutreachAgent:qualifyProspect:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  localPlaceClassifier: v5(
    `gtmOutreachAgent:localPlaceClassifier:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
});

export const getOutreachReplyAgentRoleIds = (workspaceId: string) => ({
  roleId: v5(
    `gtmOutreachRole:replyCandidateCrud:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  roleUniversalIdentifier: v5(
    `gtmOutreachRoleUniversal:replyCandidateCrud:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  objectPermissionId: v5(
    `gtmOutreachObjectPermission:replyCandidate:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  objectPermissionUniversalIdentifier: v5(
    `gtmOutreachObjectPermissionUniversal:replyCandidate:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  roleTargetId: v5(
    `gtmOutreachRoleTarget:reply:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  roleTargetUniversalIdentifier: v5(
    `gtmOutreachRoleTargetUniversal:reply:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
});

export const getOutreachLinkedinMessageAgentRoleIds = (
  workspaceId: string,
) => ({
  roleId: v5(
    `gtmOutreachRole:linkedinSendFiles:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  roleUniversalIdentifier: v5(
    `gtmOutreachRoleUniversal:linkedinSendFiles:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  rolePermissionFlagId: v5(
    `gtmOutreachRolePermissionFlag:linkedinSendFiles:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  rolePermissionFlagUniversalIdentifier: v5(
    `gtmOutreachRolePermissionFlagUniversal:linkedinSendFiles:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  roleTargetId: v5(
    `gtmOutreachRoleTarget:linkedinMessage:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
  roleTargetUniversalIdentifier: v5(
    `gtmOutreachRoleTargetUniversal:linkedinMessage:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  ),
});

export const getOutreachHarvestProjectId = (workspaceId: string) =>
  v5(
    `gtmHarvestProject:${workspaceId}`,
    OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
  );

const loadFieldMetadataId = async ({
  entityManager,
  workspaceId,
  objectName,
  fieldNames,
}: {
  entityManager: EntityManager;
  workspaceId: string;
  objectName: string;
  fieldNames: string[];
}): Promise<string> => {
  const rows = (await entityManager.query(
    `
      SELECT fm.id, fm.name
      FROM core."fieldMetadata" fm
      INNER JOIN core."objectMetadata" om ON om.id = fm."objectMetadataId"
      WHERE om."workspaceId" = $1
        AND om."nameSingular" = $2
        AND fm.name = ANY($3)
    `,
    [workspaceId, objectName, fieldNames],
  )) as Array<{ id: string; name: string }>;

  const preferred = fieldNames
    .map((name) => rows.find((row) => row.name === name)?.id)
    .find((id): id is string => Boolean(id));

  if (!preferred) {
    throw new Error(
      `Missing field metadata for ${objectName}.${fieldNames.join('|')} in workspace ${workspaceId}`,
    );
  }

  return preferred;
};

const substituteTokens = (
  value: unknown,
  replacements: Record<string, string>,
): unknown => {
  let serialized = JSON.stringify(value);

  for (const [token, replacement] of Object.entries(replacements)) {
    serialized = serialized.split(token).join(replacement);
  }

  if (
    serialized.includes('__LF_') ||
    serialized.includes('__AGENT_') ||
    serialized.includes('__PROJECT_') ||
    serialized.includes('__FIELD_')
  ) {
    throw new Error('Unresolved GTM outreach workflow token in prefill');
  }

  return JSON.parse(serialized);
};

const upsertAgents = async ({
  entityManager,
  workspaceId,
  applicationId,
}: {
  entityManager: EntityManager;
  workspaceId: string;
  applicationId: string;
}) => {
  const agentIds = getOutreachAgentIds(workspaceId);
  const agents = [
    {
      key: 'linkedinMessage' as const,
      id: agentIds.linkedinMessage,
      name: 'gtm-outreach-linkedin-message',
      label: 'GTM LinkedIn message',
      modelId: AUTO_SELECT_SMART_MODEL_ID,
      prompt: OUTREACH_SEEDED_AGENT_SYSTEM_PROMPTS.linkedinMessage,
      responseFormat: {
        type: 'json',
        schema: OUTREACH_SEEDED_LINKEDIN_MESSAGE_SCHEMA,
      },
      universalIdentifier: v5(
        `gtmOutreachAgentUniversal:linkedinMessage:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
    },
    {
      key: 'fallbackEmail' as const,
      id: agentIds.fallbackEmail,
      name: 'gtm-outreach-fallback-email',
      label: 'GTM fallback email',
      modelId: AUTO_SELECT_SMART_MODEL_ID,
      prompt: OUTREACH_SEEDED_AGENT_SYSTEM_PROMPTS.fallbackEmail,
      responseFormat: {
        type: 'json',
        schema: OUTREACH_SEEDED_FALLBACK_EMAIL_SCHEMA,
      },
      universalIdentifier: v5(
        `gtmOutreachAgentUniversal:fallbackEmail:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
    },
    {
      key: 'reply' as const,
      id: agentIds.reply,
      name: 'gtm-outreach-reply',
      label: 'GTM inbound reply',
      modelId: AUTO_SELECT_SMART_MODEL_ID,
      prompt: OUTREACH_SEEDED_AGENT_SYSTEM_PROMPTS.reply,
      responseFormat: { type: 'json', schema: OUTREACH_SEEDED_REPLY_SCHEMA },
      universalIdentifier: v5(
        `gtmOutreachAgentUniversal:reply:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
    },
    {
      key: 'extractSignals' as const,
      id: agentIds.extractSignals,
      name: OUTREACH_EXTRACT_SIGNALS_AGENT_NAME,
      label: 'GTM inbound signal extraction',
      modelId: OUTREACH_EXTRACT_SIGNALS_MODEL_ID,
      prompt: OUTREACH_SEEDED_AGENT_SYSTEM_PROMPTS.extractSignals,
      responseFormat: {
        type: 'json',
        schema: OUTREACH_SEEDED_EXTRACT_SIGNALS_SCHEMA,
      },
      universalIdentifier: v5(
        `gtmOutreachAgentUniversal:extractSignals:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
    },
    {
      key: 'qualifyProspect' as const,
      id: agentIds.qualifyProspect,
      name: 'gtm-outreach-qualify-prospect',
      label: 'GTM qualify prospect',
      modelId: AUTO_SELECT_SMART_MODEL_ID,
      prompt: OUTREACH_SEEDED_AGENT_SYSTEM_PROMPTS.qualifyProspect,
      responseFormat: {
        type: 'json',
        schema: OUTREACH_SEEDED_QUALIFY_PROSPECT_SCHEMA,
      },
      universalIdentifier: v5(
        `gtmOutreachAgentUniversal:qualifyProspect:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
    },
    {
      key: 'localPlaceClassifier' as const,
      id: agentIds.localPlaceClassifier,
      name: 'gtm-local-place-classifier',
      label: 'Local place classifier',
      modelId: LOCAL_PLACE_CLASSIFIER_MODEL_ID,
      prompt: OUTREACH_SEEDED_AGENT_SYSTEM_PROMPTS.localPlaceClassifier,
      responseFormat: {
        type: 'json',
        schema: OUTREACH_SEEDED_LOCAL_PLACE_CLASSIFIER_SCHEMA,
      },
      universalIdentifier: v5(
        `gtmOutreachAgentUniversal:localPlaceClassifier:${workspaceId}`,
        OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
      ),
    },
  ];

  const resolved = { ...agentIds };

  for (const agent of agents) {
    const existing = (await entityManager.query(
      `
        SELECT id FROM core.agent
        WHERE name = $1 AND "workspaceId" = $2 AND "deletedAt" IS NULL
        LIMIT 1
      `,
      [agent.name, workspaceId],
    )) as Array<{ id: string }>;

    if (existing[0]?.id) {
      resolved[agent.key] = existing[0].id;

      await entityManager.query(
        `
          UPDATE core.agent
          SET prompt = $2,
              "responseFormat" = $3::jsonb,
              label = $4,
              "modelId" = $5,
              "toolConfigs" = COALESCE("toolConfigs", '{}'::jsonb) || $6::jsonb
          WHERE id = $1
        `,
        [
          existing[0].id,
          agent.prompt,
          JSON.stringify(agent.responseFormat),
          agent.label,
          agent.modelId,
          JSON.stringify(
            agent.key === 'linkedinMessage'
              ? {
                  send_files: {
                    fileSource: 'sender_collateral',
                    fileIds: [],
                  },
                }
              : {},
          ),
        ],
      );

      continue;
    }

    await entityManager.query(
      `
        INSERT INTO core.agent (
          id, name, label, icon, description, prompt, "modelId",
          "responseFormat", "isCustom", "workspaceId", "universalIdentifier",
          "applicationId", "evaluationInputs", "toolConfigs"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, true, $9, $10, $11, '{}', $12::jsonb)
      `,
      [
        agent.id,
        agent.name,
        agent.label,
        'IconRobot',
        agent.label,
        agent.prompt,
        agent.modelId,
        JSON.stringify(agent.responseFormat),
        workspaceId,
        agent.universalIdentifier,
        applicationId,
        JSON.stringify(
          agent.key === 'linkedinMessage'
            ? {
                send_files: {
                  fileSource: 'sender_collateral',
                  fileIds: [],
                },
              }
            : {},
        ),
      ],
    );
  }

  return resolved;
};

// Explicit candidate read+update so DATABASE_CRUD tools advertise for the reply
// agent (create is gated by canUpdateObjectRecords).
const upsertReplyAgentCandidateRole = async ({
  entityManager,
  workspaceId,
  applicationId,
  replyAgentId,
}: {
  entityManager: EntityManager;
  workspaceId: string;
  applicationId: string;
  replyAgentId: string;
}) => {
  const roleIds = getOutreachReplyAgentRoleIds(workspaceId);
  const roleLabel = 'GTM Outreach Reply Candidate CRUD';

  const existingRoles = (await entityManager.query(
    `
      SELECT id FROM core.role
      WHERE "workspaceId" = $1
        AND (
          "universalIdentifier" = $2
          OR label = $3
        )
      LIMIT 1
    `,
    [workspaceId, roleIds.roleUniversalIdentifier, roleLabel],
  )) as Array<{ id: string }>;

  const roleId = existingRoles[0]?.id ?? roleIds.roleId;

  if (existingRoles[0]?.id) {
    await entityManager.query(
      `
        UPDATE core.role
        SET label = $2,
            description = $3,
            "canBeAssignedToAgents" = true,
            "canBeAssignedToUsers" = false,
            "canBeAssignedToApiKeys" = false,
            "canReadAllObjectRecords" = false,
            "canUpdateAllObjectRecords" = false,
            "canSoftDeleteAllObjectRecords" = false,
            "canDestroyAllObjectRecords" = false,
            "canAccessAllTools" = false,
            "canUpdateAllSettings" = false
        WHERE id = $1
      `,
      [
        roleId,
        roleLabel,
        'Candidate CRUD for gtm-outreach-reply workflow agent tool calls',
      ],
    );
  } else {
    await entityManager.query(
      `
        INSERT INTO core.role (
          id, label, description, icon,
          "canUpdateAllSettings", "canAccessAllTools",
          "canReadAllObjectRecords", "canUpdateAllObjectRecords",
          "canSoftDeleteAllObjectRecords", "canDestroyAllObjectRecords",
          "isEditable", "canBeAssignedToUsers", "canBeAssignedToAgents",
          "canBeAssignedToApiKeys", "workspaceId", "universalIdentifier",
          "applicationId"
        )
        VALUES (
          $1, $2, $3, $4,
          false, false,
          false, false,
          false, false,
          true, false, true,
          false, $5, $6,
          $7
        )
      `,
      [
        roleId,
        roleLabel,
        'Candidate CRUD for gtm-outreach-reply workflow agent tool calls',
        'IconRobot',
        workspaceId,
        roleIds.roleUniversalIdentifier,
        applicationId,
      ],
    );
  }

  const candidateObjects = (await entityManager.query(
    `
      SELECT id FROM core."objectMetadata"
      WHERE "workspaceId" = $1
        AND "nameSingular" = 'candidate'
        AND "isActive" = true
      LIMIT 1
    `,
    [workspaceId],
  )) as Array<{ id: string }>;

  const candidateObjectMetadataId = candidateObjects[0]?.id;

  if (!isDefined(candidateObjectMetadataId)) {
    throw new Error(
      `Missing candidate object metadata for reply agent role in workspace ${workspaceId}`,
    );
  }

  const existingObjectPermissions = (await entityManager.query(
    `
      SELECT id FROM core."objectPermission"
      WHERE "roleId" = $1 AND "objectMetadataId" = $2
      LIMIT 1
    `,
    [roleId, candidateObjectMetadataId],
  )) as Array<{ id: string }>;

  if (existingObjectPermissions[0]?.id) {
    await entityManager.query(
      `
        UPDATE core."objectPermission"
        SET "canReadObjectRecords" = true,
            "canUpdateObjectRecords" = true,
            "canSoftDeleteObjectRecords" = false,
            "canDestroyObjectRecords" = false
        WHERE id = $1
      `,
      [existingObjectPermissions[0].id],
    );
  } else {
    await entityManager.query(
      `
        INSERT INTO core."objectPermission" (
          id, "roleId", "objectMetadataId",
          "canReadObjectRecords", "canUpdateObjectRecords",
          "canSoftDeleteObjectRecords", "canDestroyObjectRecords",
          "workspaceId", "universalIdentifier", "applicationId"
        )
        VALUES (
          $1, $2, $3,
          true, true,
          false, false,
          $4, $5, $6
        )
      `,
      [
        roleIds.objectPermissionId,
        roleId,
        candidateObjectMetadataId,
        workspaceId,
        roleIds.objectPermissionUniversalIdentifier,
        applicationId,
      ],
    );
  }

  const existingRoleTargets = (await entityManager.query(
    `
      SELECT id FROM core."roleTarget"
      WHERE "workspaceId" = $1 AND "agentId" = $2
      LIMIT 1
    `,
    [workspaceId, replyAgentId],
  )) as Array<{ id: string }>;

  if (existingRoleTargets[0]?.id) {
    await entityManager.query(
      `
        UPDATE core."roleTarget"
        SET "roleId" = $2
        WHERE id = $1
      `,
      [existingRoleTargets[0].id, roleId],
    );
  } else {
    await entityManager.query(
      `
        INSERT INTO core."roleTarget" (
          id, "roleId", "agentId", "userWorkspaceId", "apiKeyId",
          "workspaceId", "universalIdentifier", "applicationId"
        )
        VALUES (
          $1, $2, $3, NULL, NULL,
          $4, $5, $6
        )
      `,
      [
        roleIds.roleTargetId,
        roleId,
        replyAgentId,
        workspaceId,
        roleIds.roleTargetUniversalIdentifier,
        applicationId,
      ],
    );
  }
};

// Workflow agents only get ACTION tools when a role is assigned. Grant SEND_FILES
// so the LinkedIn message agent can call send_files with sender collateral.
const upsertLinkedinMessageAgentSendFilesRole = async ({
  entityManager,
  workspaceId,
  applicationId,
  linkedinMessageAgentId,
}: {
  entityManager: EntityManager;
  workspaceId: string;
  applicationId: string;
  linkedinMessageAgentId: string;
}) => {
  const roleIds = getOutreachLinkedinMessageAgentRoleIds(workspaceId);
  const roleLabel = 'GTM LinkedIn Send Files';

  const existingRoles = (await entityManager.query(
    `
      SELECT id FROM core.role
      WHERE "workspaceId" = $1
        AND (
          "universalIdentifier" = $2
          OR label = $3
        )
      LIMIT 1
    `,
    [workspaceId, roleIds.roleUniversalIdentifier, roleLabel],
  )) as Array<{ id: string }>;

  const roleId = existingRoles[0]?.id ?? roleIds.roleId;

  if (existingRoles[0]?.id) {
    await entityManager.query(
      `
        UPDATE core.role
        SET label = $2,
            description = $3,
            "canBeAssignedToAgents" = true,
            "canBeAssignedToUsers" = false,
            "canBeAssignedToApiKeys" = false,
            "canReadAllObjectRecords" = false,
            "canUpdateAllObjectRecords" = false,
            "canSoftDeleteAllObjectRecords" = false,
            "canDestroyAllObjectRecords" = false,
            "canAccessAllTools" = false,
            "canUpdateAllSettings" = false
        WHERE id = $1
      `,
      [
        roleId,
        roleLabel,
        'Send Files for gtm-outreach-linkedin-message workflow agent',
      ],
    );
  } else {
    await entityManager.query(
      `
        INSERT INTO core.role (
          id, label, description, icon,
          "canUpdateAllSettings", "canAccessAllTools",
          "canReadAllObjectRecords", "canUpdateAllObjectRecords",
          "canSoftDeleteAllObjectRecords", "canDestroyAllObjectRecords",
          "isEditable", "canBeAssignedToUsers", "canBeAssignedToAgents",
          "canBeAssignedToApiKeys", "workspaceId", "universalIdentifier",
          "applicationId"
        )
        VALUES (
          $1, $2, $3, $4,
          false, false,
          false, false,
          false, false,
          true, false, true,
          false, $5, $6,
          $7
        )
      `,
      [
        roleId,
        roleLabel,
        'Send Files for gtm-outreach-linkedin-message workflow agent',
        'IconFileUpload',
        workspaceId,
        roleIds.roleUniversalIdentifier,
        applicationId,
      ],
    );
  }

  const permissionFlags = (await entityManager.query(
    `
      SELECT id FROM core."permissionFlag"
      WHERE "workspaceId" = $1 AND key = $2
      LIMIT 1
    `,
    [workspaceId, PermissionFlagType.SEND_FILES_TOOL],
  )) as Array<{ id: string }>;

  let permissionFlagId = permissionFlags[0]?.id;

  if (!isDefined(permissionFlagId)) {
    const inserted = (await entityManager.query(
      `
        INSERT INTO core."permissionFlag" (
          id, key, label, description, icon, "permissionType",
          "workspaceId", "universalIdentifier", "applicationId"
        )
        VALUES (
          gen_random_uuid(), $1, $2, $3, $4, 'tool',
          $5, $6, $7
        )
        ON CONFLICT DO NOTHING
        RETURNING id
      `,
      [
        PermissionFlagType.SEND_FILES_TOOL,
        'Send Files',
        'Send uploaded files via LinkedIn, email, or WhatsApp',
        'IconFileUpload',
        workspaceId,
        SystemPermissionFlag.SEND_FILES_TOOL,
        applicationId,
      ],
    )) as Array<{ id: string }>;

    permissionFlagId = inserted[0]?.id;

    if (!isDefined(permissionFlagId)) {
      const retry = (await entityManager.query(
        `
          SELECT id FROM core."permissionFlag"
          WHERE "workspaceId" = $1 AND key = $2
          LIMIT 1
        `,
        [workspaceId, PermissionFlagType.SEND_FILES_TOOL],
      )) as Array<{ id: string }>;

      permissionFlagId = retry[0]?.id;
    }
  }

  if (isDefined(permissionFlagId)) {
    const existingRolePermissionFlags = (await entityManager.query(
      `
        SELECT id FROM core."rolePermissionFlag"
        WHERE "roleId" = $1 AND "permissionFlagId" = $2
        LIMIT 1
      `,
      [roleId, permissionFlagId],
    )) as Array<{ id: string }>;

    if (!existingRolePermissionFlags[0]?.id) {
      await entityManager.query(
        `
          INSERT INTO core."rolePermissionFlag" (
            id, "roleId", "permissionFlagId",
            "workspaceId", "universalIdentifier", "applicationId"
          )
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT DO NOTHING
        `,
        [
          roleIds.rolePermissionFlagId,
          roleId,
          permissionFlagId,
          workspaceId,
          roleIds.rolePermissionFlagUniversalIdentifier,
          applicationId,
        ],
      );
    }
  }

  const existingRoleTargets = (await entityManager.query(
    `
      SELECT id FROM core."roleTarget"
      WHERE "workspaceId" = $1 AND "agentId" = $2
      LIMIT 1
    `,
    [workspaceId, linkedinMessageAgentId],
  )) as Array<{ id: string }>;

  if (existingRoleTargets[0]?.id) {
    await entityManager.query(
      `
        UPDATE core."roleTarget"
        SET "roleId" = $2
        WHERE id = $1
      `,
      [existingRoleTargets[0].id, roleId],
    );
  } else {
    await entityManager.query(
      `
        INSERT INTO core."roleTarget" (
          id, "roleId", "agentId", "userWorkspaceId", "apiKeyId",
          "workspaceId", "universalIdentifier", "applicationId"
        )
        VALUES (
          $1, $2, $3, NULL, NULL,
          $4, $5, $6
        )
      `,
      [
        roleIds.roleTargetId,
        roleId,
        linkedinMessageAgentId,
        workspaceId,
        roleIds.roleTargetUniversalIdentifier,
        applicationId,
      ],
    );
  }
};

const resolveWorkspaceTableName = async ({
  entityManager,
  schemaName,
  nameSingular,
}: {
  entityManager: EntityManager;
  schemaName: string;
  nameSingular: string;
}): Promise<string> => {
  const rows = (await entityManager.query(
    `
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = $1
        AND tablename IN ($2, $3)
      LIMIT 1
    `,
    [schemaName, nameSingular, `_${nameSingular}`],
  )) as Array<{ tablename: string }>;

  if (!rows[0]?.tablename) {
    throw new Error(
      `Workspace table for ${nameSingular} not found in ${schemaName}`,
    );
  }

  return rows[0].tablename;
};

const tableHasColumn = async ({
  entityManager,
  schemaName,
  tableName,
  columnName,
}: {
  entityManager: EntityManager;
  schemaName: string;
  tableName: string;
  columnName: string;
}): Promise<boolean> => {
  const rows = (await entityManager.query(
    `
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = $1
        AND table_name = $2
        AND column_name = $3
      LIMIT 1
    `,
    [schemaName, tableName, columnName],
  )) as Array<{ '?column?': number }>;

  return rows.length > 0;
};

const upsertHarvestProject = async ({
  entityManager,
  schemaName,
  workspaceId,
  outreachWorkflowId,
}: {
  entityManager: EntityManager;
  schemaName: string;
  workspaceId: string;
  outreachWorkflowId: string;
}) => {
  const projectId = getOutreachHarvestProjectId(workspaceId);
  const tableName = await resolveWorkspaceTableName({
    entityManager,
    schemaName,
    nameSingular: 'project',
  });
  const quotedTable = `${schemaName}."${tableName}"`;
  const hasOutreachRunKey = await tableHasColumn({
    entityManager,
    schemaName,
    tableName,
    columnName: 'projectIds',
  });
  const hasOutreachWorkflowId = await tableHasColumn({
    entityManager,
    schemaName,
    tableName,
    columnName: 'outreachWorkflowId',
  });
  const hasIsActive = await tableHasColumn({
    entityManager,
    schemaName,
    tableName,
    columnName: 'isActive',
  });

  const columns = [
    'id',
    'name',
    'createdBySource',
    'createdByWorkspaceMemberId',
    'createdByName',
    'updatedBySource',
    'updatedByWorkspaceMemberId',
    'updatedByName',
  ];
  const values: unknown[] = [
    projectId,
    'Harvest',
    FieldActorSource.SYSTEM,
    null,
    'System',
    FieldActorSource.SYSTEM,
    null,
    'System',
  ];

  if (hasOutreachRunKey) {
    columns.splice(2, 0, 'projectIds');
    values.splice(2, 0, projectId);
  }

  if (hasOutreachWorkflowId) {
    const insertAt = hasOutreachRunKey ? 3 : 2;
    columns.splice(insertAt, 0, 'outreachWorkflowId');
    values.splice(insertAt, 0, outreachWorkflowId);
  }

  if (hasIsActive) {
    columns.push('isActive');
    values.push(true);
  }

  const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');
  const quotedColumns = columns.map((column) =>
    column === 'id' || column === 'name' ? column : `"${column}"`,
  );
  const updateSet = [
    hasOutreachWorkflowId
      ? `"outreachWorkflowId" = EXCLUDED."outreachWorkflowId"`
      : null,
    hasOutreachRunKey ? `"projectIds" = EXCLUDED."projectIds"` : null,
    hasIsActive ? `"isActive" = EXCLUDED."isActive"` : null,
    `name = EXCLUDED.name`,
  ]
    .filter(Boolean)
    .join(', ');

  await entityManager.query(
    `
      INSERT INTO ${quotedTable} (${quotedColumns.join(', ')})
      VALUES (${placeholders})
      ON CONFLICT (id) DO UPDATE SET ${updateSet}
    `,
    values,
  );

  return projectId;
};

export const prefillOutreachWorkflows = async ({
  entityManager,
  workspaceId,
  schemaName,
  applicationId,
  replaceExistingDrafts = false,
  onlyGraphNames,
  preserveSequencerGraphOptions = false,
}: {
  entityManager: EntityManager;
  workspaceId: string;
  schemaName: string;
  applicationId: string;
  replaceExistingDrafts?: boolean;
  // Re-seeding one reshaped graph must not rewrite the other seeded templates.
  onlyGraphNames?: readonly string[];
  // Rebuild each Candidate Sequencer version with the Edit Workflow options
  // inferred from its own steps (manual templates, HITL, channels…) instead
  // of the defaults.
  preserveSequencerGraphOptions?: boolean;
}) => {
  const prefillIds = getOutreachWorkflowPrefillIds(workspaceId);
  const lfIds = getOutreachLogicFunctionIds(workspaceId);
  const agentIds = await upsertAgents({
    entityManager,
    workspaceId,
    applicationId,
  });

  await upsertReplyAgentCandidateRole({
    entityManager,
    workspaceId,
    applicationId,
    replyAgentId: agentIds.reply,
  });

  await upsertLinkedinMessageAgentSendFilesRole({
    entityManager,
    workspaceId,
    applicationId,
    linkedinMessageAgentId: agentIds.linkedinMessage,
  });

  const candidateIdFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'candidate',
    fieldNames: ['id'],
  });
  const personIdFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'person',
    fieldNames: ['id'],
  });
  const outreachSequenceStageFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'candidate',
    fieldNames: ['outreachSequenceStage'],
  });
  const candidateFlagsFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'candidate',
    fieldNames: ['candidateFlags'],
  });
  const jobCompanyNameFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'person',
    fieldNames: ['jobCompanyName'],
  });
  const projectIdFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'candidate',
    fieldNames: ['projectId', 'project'],
  });
  const createdAtFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'candidate',
    fieldNames: ['createdAt'],
  });
  const chatCandidateFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'chatMessage',
    fieldNames: ['candidateId', 'candidate'],
  });
  const chatCreatedAtFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'chatMessage',
    fieldNames: ['createdAt'],
  });

  const projectRecordIdFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'project',
    fieldNames: ['id'],
  });

  const workspaceMemberIdFieldId = await loadFieldMetadataId({
    entityManager,
    workspaceId,
    objectName: 'workspaceMember',
    fieldNames: ['id'],
  });

  const harvestProjectId = await upsertHarvestProject({
    entityManager,
    schemaName,
    workspaceId,
    outreachWorkflowId: prefillIds.candidateSequencer.workflowId,
  });

  const replacements: Record<string, string> = {
    [OUTREACH_WF_AGENT_LINKEDIN]: agentIds.linkedinMessage,
    [OUTREACH_WF_AGENT_EMAIL]: agentIds.fallbackEmail,
    [OUTREACH_WF_AGENT_REPLY]: agentIds.reply,
    [OUTREACH_WF_AGENT_EXTRACT]: agentIds.extractSignals,
    [OUTREACH_WF_AGENT_QUALIFY]: agentIds.qualifyProspect,
    [OUTREACH_WF_AGENT_LOCAL_PLACE]: agentIds.localPlaceClassifier,
    [OUTREACH_WF_HARVEST_PROJECT_ID]: harvestProjectId,
    [OUTREACH_WF_FIELD.candidateId]: candidateIdFieldId,
    [OUTREACH_WF_FIELD.personId]: personIdFieldId,
    [OUTREACH_WF_FIELD.outreachSequenceStage]: outreachSequenceStageFieldId,
    [OUTREACH_WF_FIELD.candidateFlags]: candidateFlagsFieldId,
    [OUTREACH_WF_FIELD.jobCompanyName]: jobCompanyNameFieldId,
    [OUTREACH_WF_FIELD.projectId]: projectIdFieldId,
    [OUTREACH_WF_FIELD.createdAt]: createdAtFieldId,
    [OUTREACH_WF_FIELD.chatCandidateId]: chatCandidateFieldId,
    [OUTREACH_WF_FIELD.chatCreatedAt]: chatCreatedAtFieldId,
    [OUTREACH_WF_FIELD.projectRecordId]: projectRecordIdFieldId,
    // The sequencer's sender selector feeds a member FIND filtered on id.
    [OUTREACH_WF_FIELD.workspaceMemberId]: workspaceMemberIdFieldId,
  };

  for (const [token, idKey] of Object.entries(LF_TOKEN_TO_ID_KEY)) {
    replacements[token] = lfIds[idKey as keyof typeof lfIds];
  }

  // Every seed/resync funnels through here, so collapsing same-name copies
  // first keeps the name-based lookups below on the one seeded Sequencer.
  await retireDuplicateOutreachSequencerWorkflows({
    schemaName,
    entityManager,
    seededSequencerWorkflowId: prefillIds.candidateSequencer.workflowId,
  });

  const deactivatedNames = new Set<string>(
    OUTREACH_WORKFLOW_NAMES_TO_DEACTIVATE,
  );
  const activeGraphTemplates = OUTREACH_WORKFLOW_GRAPH_TEMPLATES.filter(
    (graph) => !deactivatedNames.has(graph.name),
  );
  const seededNames = activeGraphTemplates.map((graph) => graph.name);

  const existingRows = (await entityManager.query(
    `
      SELECT w.name, w.id as "workflowId", wv.id as "workflowVersionId",
             w."coreWorkflowId", wv."coreWorkflowVersionId", wv.status,
             wv.steps
      FROM ${schemaName}.workflow w
      INNER JOIN ${schemaName}."workflowVersion" wv ON wv."workflowId" = w.id
      WHERE w."deletedAt" IS NULL
        AND wv."deletedAt" IS NULL
        AND w.name = ANY($1)
      ORDER BY wv."createdAt" DESC
    `,
    [seededNames],
  )) as Array<{
    name: string;
    workflowId: string;
    workflowVersionId: string;
    coreWorkflowId: string;
    coreWorkflowVersionId: string;
    status: string;
    steps: unknown;
  }>;

  const existingByName = new Map<
    string,
    Array<(typeof existingRows)[number]>
  >();

  for (const row of existingRows) {
    const rows = existingByName.get(row.name) ?? [];
    rows.push(row);
    existingByName.set(row.name, rows);
  }

  const workflowRows: Array<Record<string, unknown>> = [];
  const coreWorkflowRows: Array<Record<string, unknown>> = [];
  const versionRows: Array<Record<string, unknown>> = [];
  const coreVersionRows: Array<Record<string, unknown>> = [];

  activeGraphTemplates.forEach((graph, index) => {
    const slug = GRAPH_SLUGS[graph.name];

    if (!slug) {
      throw new Error(`Unknown GTM outreach prefill workflow: ${graph.name}`);
    }

    if (isDefined(onlyGraphNames) && !onlyGraphNames.includes(graph.name)) {
      return;
    }

    const existingVersions = existingByName.get(graph.name) ?? [];
    const existing = existingVersions[0];

    if (existing && !replaceExistingDrafts) {
      return;
    }

    const ids = prefillIds[slug];
    const trigger = substituteTokens(graph.trigger, replacements);
    const steps = substituteTokens(graph.steps, replacements);
    const position = index + 3;

    const graphForVersion = (
      version: (typeof existingVersions)[number] | undefined,
    ): { trigger: unknown; steps: unknown } => {
      if (
        !preserveSequencerGraphOptions ||
        graph.name !== SEEDED_OUTREACH_WORKFLOW.candidateSequencer.name ||
        !isDefined(version)
      ) {
        return { trigger, steps };
      }

      const versionSteps =
        typeof version.steps === 'string'
          ? JSON.parse(version.steps)
          : version.steps;
      const rebuilt = buildCandidateSequencerGraph(
        inferOutreachSequencerGraphOptionsFromSteps(
          Array.isArray(versionSteps) ? versionSteps : [],
        ),
      );

      return {
        trigger: substituteTokens(rebuilt.trigger, replacements),
        steps: substituteTokens(rebuilt.steps, replacements),
      };
    };

    // replaceExistingDrafts rewrites live DRAFT + ACTIVE graphs. ARCHIVED stays
    // put. If every DRAFT is soft-deleted, revive the stable draft id (insert
    // orIgnore used to no-op on that collision and leave ACTIVE stale).
    if (existingVersions.length > 0 && replaceExistingDrafts) {
      const draftVersions = existingVersions.filter(
        (version) => version.status === 'DRAFT',
      );
      const activeVersions = existingVersions.filter(
        (version) => version.status === 'ACTIVE',
      );
      const existingWorkflow = existingVersions[0];

      for (const version of [...draftVersions, ...activeVersions]) {
        const versionGraph = graphForVersion(version);

        versionRows.push({
          _update: true,
          id: version.workflowVersionId,
          trigger: JSON.stringify(versionGraph.trigger),
          steps: JSON.stringify(versionGraph.steps),
          coreWorkflowVersionId: version.coreWorkflowVersionId,
          workflowId: version.workflowId,
          coreWorkflowId: version.coreWorkflowId,
          name: graph.name,
        });

        if (isDefined(version.coreWorkflowVersionId)) {
          coreVersionRows.push({
            _update: true,
            id: version.coreWorkflowVersionId,
            triggers: [versionGraph.trigger],
            steps: versionGraph.steps,
          });
        }
      }

      if (draftVersions.length === 0) {
        // The revived draft starts from the live version's options.
        const revivedGraph = graphForVersion(activeVersions[0]);
        const draftWorkflowVersionId = v5(
          `gtmOutreachWorkflowVersionDraft:${slug}:${workspaceId}`,
          OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
        );
        const draftCoreWorkflowVersionId = v5(
          `gtmOutreachCoreWorkflowVersionDraft:${slug}:${workspaceId}`,
          OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
        );

        versionRows.push({
          _revive: true,
          id: draftWorkflowVersionId,
          name: 'v1',
          graphName: graph.name,
          trigger: JSON.stringify(revivedGraph.trigger),
          steps: JSON.stringify(revivedGraph.steps),
          status: 'DRAFT',
          position,
          workflowId: existingWorkflow.workflowId,
          coreWorkflowId: existingWorkflow.coreWorkflowId,
          coreWorkflowVersionId: draftCoreWorkflowVersionId,
        });

        coreVersionRows.push({
          _revive: true,
          id: draftCoreWorkflowVersionId,
          workspaceId,
          universalIdentifier: v5(
            `gtmOutreachWorkflowVersionDraftUniversal:${slug}:${workspaceId}`,
            OUTREACH_WORKFLOW_PREFILL_ID_NAMESPACE,
          ),
          applicationId,
          triggers: [revivedGraph.trigger],
          steps: revivedGraph.steps,
          status: 'DRAFT',
          workflowId: existingWorkflow.coreWorkflowId,
        });
      }

      return;
    }

    const workflowId = existing?.workflowId ?? ids.workflowId;
    const workflowVersionId =
      existing?.workflowVersionId ?? ids.workflowVersionId;
    const coreWorkflowId = existing?.coreWorkflowId ?? ids.coreWorkflowId;
    const coreWorkflowVersionId =
      existing?.coreWorkflowVersionId ?? ids.coreWorkflowVersionId;

    workflowRows.push({
      id: workflowId,
      name: graph.name,
      lastPublishedVersionId: null,
      statuses: ['DRAFT'],
      position,
      createdBySource: FieldActorSource.SYSTEM,
      createdByWorkspaceMemberId: null,
      createdByName: 'System',
      createdByContext: {},
      updatedBySource: FieldActorSource.SYSTEM,
      updatedByWorkspaceMemberId: null,
      updatedByName: 'System',
      coreWorkflowId,
    });

    coreWorkflowRows.push({
      id: coreWorkflowId,
      workspaceId,
      universalIdentifier: ids.workflowUniversalIdentifier,
      applicationId,
      lastPublishedVersionId: null,
      name: graph.name,
    });

    versionRows.push({
      id: workflowVersionId,
      name: 'v1',
      trigger: JSON.stringify(trigger),
      steps: JSON.stringify(steps),
      status: 'DRAFT',
      position,
      workflowId,
      coreWorkflowVersionId,
    });

    coreVersionRows.push({
      id: coreWorkflowVersionId,
      workspaceId,
      universalIdentifier: ids.workflowVersionUniversalIdentifier,
      applicationId,
      triggers: [trigger],
      steps,
      status: 'DRAFT',
      workflowId,
    });
  });

  for (const row of versionRows.filter((item) => item._update)) {
    await entityManager.query(
      `
        UPDATE ${schemaName}."workflowVersion"
        SET trigger = $2::jsonb, steps = $3::jsonb, "updatedAt" = NOW()
        WHERE id = $1
      `,
      [row.id, row.trigger, row.steps],
    );
  }

  for (const row of coreVersionRows.filter((item) => item._update)) {
    await entityManager.query(
      `
        UPDATE core."workflowVersion"
        SET triggers = $2::jsonb, steps = $3::jsonb
        WHERE id = $1
      `,
      [row.id, JSON.stringify(row.triggers), JSON.stringify(row.steps)],
    );
  }

  // Soft-deleted stable draft ids: undelete + rewrite. Insert only if missing.
  for (const row of versionRows.filter((item) => item._revive)) {
    const updated = (await entityManager.query(
      `
        UPDATE ${schemaName}."workflowVersion"
        SET trigger = $2::jsonb,
            steps = $3::jsonb,
            status = 'DRAFT',
            "deletedAt" = NULL,
            "updatedAt" = NOW(),
            "coreWorkflowVersionId" = $4
        WHERE id = $1
        RETURNING id
      `,
      [row.id, row.trigger, row.steps, row.coreWorkflowVersionId],
    )) as Array<{ id: string }>;

    if (updated.length === 0) {
      versionRows.push({
        id: row.id,
        name: row.name,
        trigger: row.trigger,
        steps: row.steps,
        status: 'DRAFT',
        position: row.position,
        workflowId: row.workflowId,
        coreWorkflowVersionId: row.coreWorkflowVersionId,
      });
    } else if (typeof row.workflowId === 'string') {
      await entityManager.query(
        `
          UPDATE ${schemaName}.workflow
          SET statuses = (
            SELECT ARRAY(
              SELECT DISTINCT status::text
              FROM unnest(
                COALESCE(statuses, '{}'::${schemaName}.workflow_statuses_enum[])
                  || ARRAY['DRAFT']::${schemaName}.workflow_statuses_enum[]
              ) AS status
            )
          )::${schemaName}.workflow_statuses_enum[],
          "updatedAt" = NOW()
          WHERE id = $1
        `,
        [row.workflowId],
      );
    }
  }

  for (const row of coreVersionRows.filter((item) => item._revive)) {
    const updated = (await entityManager.query(
      `
        UPDATE core."workflowVersion"
        SET triggers = $2::jsonb,
            steps = $3::jsonb,
            status = 'DRAFT'
        WHERE id = $1
        RETURNING id
      `,
      [row.id, JSON.stringify(row.triggers), JSON.stringify(row.steps)],
    )) as Array<{ id: string }>;

    if (updated.length === 0) {
      coreVersionRows.push({
        id: row.id,
        workspaceId: row.workspaceId,
        universalIdentifier: row.universalIdentifier,
        applicationId: row.applicationId,
        triggers: row.triggers,
        steps: row.steps,
        status: 'DRAFT',
        workflowId: row.workflowId,
      });
    }
  }

  const insertVersions = versionRows.filter(
    (item) => !item._update && !item._revive,
  );
  const insertCoreVersions = coreVersionRows.filter(
    (item) => !item._update && !item._revive,
  );

  for (const row of versionRows.filter(
    (item) => item._update === true || item._revive === true,
  )) {
    // _update rows store graph.name in `name`; _revive stores version label
    // 'v1' in `name` and graph.name in `graphName`.
    const workflowName =
      typeof row.graphName === 'string'
        ? row.graphName
        : row._update === true && typeof row.name === 'string'
          ? row.name
          : null;

    if (workflowName === null || typeof row.workflowId !== 'string') {
      continue;
    }

    await entityManager.query(
      `
        UPDATE ${schemaName}.workflow
        SET name = $2, "updatedAt" = NOW()
        WHERE id = $1
      `,
      [row.workflowId, workflowName],
    );

    if (typeof row.coreWorkflowId === 'string') {
      await entityManager.query(
        `
          UPDATE core.workflow
          SET name = $2
          WHERE id = $1
        `,
        [row.coreWorkflowId, workflowName],
      );
    }
  }

  await entityManager.query(
    `
      UPDATE ${schemaName}."workflowAutomatedTrigger"
      SET settings = jsonb_set(
        COALESCE(settings, '{}'::jsonb),
        '{fields}',
        '["outreachSequenceStage"]'::jsonb
      )
      WHERE type = 'DATABASE_EVENT'
        AND settings->>'eventName' = 'candidate.updated'
        AND "workflowId" IN (
          SELECT id
          FROM ${schemaName}.workflow
          WHERE name = ANY($1)
            AND "deletedAt" IS NULL
        )
    `,
    [[SEEDED_OUTREACH_WORKFLOW.candidateUpdated.name]],
  );

  if (workflowRows.length === 0 && insertVersions.length === 0) {
    return;
  }

  if (workflowRows.length > 0) {
    await entityManager
      .createQueryBuilder()
      .insert()
      .into(`${schemaName}.workflow`, [
        'id',
        'name',
        'lastPublishedVersionId',
        'statuses',
        'position',
        'createdBySource',
        'createdByWorkspaceMemberId',
        'createdByName',
        'createdByContext',
        'updatedBySource',
        'updatedByWorkspaceMemberId',
        'updatedByName',
        'coreWorkflowId',
      ])
      .orIgnore()
      .values(workflowRows)
      .execute();

    await entityManager
      .createQueryBuilder()
      .insert()
      .into('core.workflow', [
        'id',
        'workspaceId',
        'universalIdentifier',
        'applicationId',
        'lastPublishedVersionId',
        'name',
      ])
      .orIgnore()
      .values(coreWorkflowRows)
      .execute();
  }

  if (insertVersions.length > 0) {
    await entityManager
      .createQueryBuilder()
      .insert()
      .into(`${schemaName}.workflowVersion`, [
        'id',
        'name',
        'trigger',
        'steps',
        'status',
        'position',
        'workflowId',
        'coreWorkflowVersionId',
      ])
      .orIgnore()
      .values(insertVersions)
      .execute();

    await entityManager
      .createQueryBuilder()
      .insert()
      .into('core.workflowVersion', [
        'id',
        'workspaceId',
        'universalIdentifier',
        'applicationId',
        'triggers',
        'steps',
        'status',
        'workflowId',
      ])
      .orIgnore()
      // core.workflowVersion is a registered entity, so TypeORM serializes the
      // jsonb columns itself. Pre-stringifying here double-encodes them into a
      // json string instead of an array/object.
      .values(insertCoreVersions)
      .execute();
  }
};
