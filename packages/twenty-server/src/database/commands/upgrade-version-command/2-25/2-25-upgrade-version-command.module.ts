import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { WorkspaceIteratorModule } from 'src/database/commands/command-runners/workspace-iterator.module';
import { BackfillMessageListMembersJunctionTargetCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1784567000000-backfill-message-list-members-junction-target.command';
import { EnsureArxWorkspaceIndexesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000006-ensure-arx-workspace-indexes.command';
import { AddArxenaRecordActionCommandMenuItemsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000007-add-arxena-record-action-command-menu-items.command';
import { BackfillLinkedinSearchSkillCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000008-backfill-linkedin-search-skill.command';
import { BackfillIcpOnboardingSkillCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000012-backfill-gtm-icp-onboarding-skill.command';
import { SyncOutreachCompanySkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000013-sync-gtm-company-skill-content.command';
import { SyncOutreachPeopleSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000014-sync-gtm-people-skill-content.command';
import { SyncOutreachWorkflowSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000015-sync-gtm-outreach-workflow-skill-content.command';
import { SyncOutreachWorkspaceProfileSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000016-sync-gtm-workspace-profile-skill-content.command';
import { SyncIcpScopedRegenerateSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000017-sync-gtm-icp-scoped-regenerate-skill-content.command';
import { RenameOutreachWorkspaceProfileToWorkspaceProfileCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000018-rename-gtm-workspace-profile-to-workspace-profile.command';
import { SyncWebsiteTrackerStandardObjectsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000021-sync-website-tracker-standard-objects.command';
import { SyncWorkflowBuildingFormHitlSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000022-sync-workflow-building-form-hitl-skill-content.command';
import { SyncWorkflowBuildingCreateCompleteSchemaSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000023-sync-workflow-building-create-complete-schema-skill-content.command';
import { BackfillOutreachWorkflowsSkillCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000024-backfill-gtm-outreach-workflows-skill.command';
import { EnsureOutreachSearchLogicFunctionsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000025-ensure-gtm-search-logic-functions.command';
import { EnsureOutreachFetchLogicFunctionsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000026-ensure-gtm-fetch-logic-functions.command';
import { SyncOutreachLogicFunctionSampleOutputCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000027-sync-gtm-logic-function-sample-output.command';
import { EnsureOutreachUploadProfilesLogicFunctionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000028-ensure-gtm-upload-profiles-logic-function.command';
import { OutreachMessageFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000029-gtm-outreach-message-fields.command';
import { SyncOutreachWorkflowsSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000030-sync-gtm-outreach-workflows-skill-content.command';
import { RenameWhatsappMessageToChatMessageCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000031-rename-whatsapp-message-to-chat-message.command';
import { DropUnusedArxenaCrmObjectsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000032-drop-unused-arxena-crm-objects.command';
import { SyncOutreachSearchCompaniesUrlInputCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000033-sync-gtm-search-companies-url-input.command';
import { SyncWorkflowBuilderCompositionSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000034-sync-workflow-builder-composition-skill-content.command';
import { SyncOutreachSequencerSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000035-sync-gtm-sequencer-skill-content.command';
import { EnsureOutreachSequencerLogicFunctionsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000036-ensure-gtm-sequencer-logic-functions.command';
import { SyncOutreachSequencerSkillRecipesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000037-sync-gtm-sequencer-skill-recipes.command';
import { PrefillOutreachWorkflowsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000038-prefill-gtm-outreach-workflows.command';
import { ResyncOutreachWorkflowGraphsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000039-resync-gtm-outreach-workflow-graphs.command';
import { ResyncOutreachWhatsappFormDetailsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000040-resync-gtm-outreach-whatsapp-form-details.command';
import { MergeOutreachCandidateUpdatedWorkflowsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000041-merge-gtm-outreach-candidate-updated-workflows.command';
import { ResyncOutreachSelectFiltersAndHarvestQueryCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000042-resync-gtm-outreach-select-filters-and-harvest-query.command';
import { SyncOutreachSearchCompaniesDropSortParamsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000043-sync-gtm-search-companies-drop-sort-params.command';
import { SyncOutreachSearchCompaniesParameterAutocompleteCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000044-sync-gtm-search-companies-parameter-autocomplete.command';
import { SyncOutreachCompanyHarvestFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000045-sync-gtm-company-harvest-fields.command';
import { SyncOutreachProjectIdRecordPickerCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000046-sync-gtm-project-id-record-picker.command';
import { DropOutreachProjectRateLimitFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000047-drop-gtm-project-rate-limit-fields.command';
import { EnsureOutreachDetectFakeProfilesLogicFunctionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000048-ensure-gtm-detect-fake-profiles-logic-function.command';
import { DropIcpBlurbFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000049-drop-gtm-icp-blurb-fields.command';
import { DropOutreachVanityFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000050-drop-gtm-vanity-fields.command';
import { DropCandidateFieldObjectsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000051-drop-candidate-field-objects.command';
import { TransferVideoInterviewApplicationCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000052-transfer-video-interview-application.command';
import { UninstallVideoInterviewApplicationByDefaultCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000053-uninstall-video-interview-application-by-default.command';
import { TransferShortlistPresentationApplicationCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000054-transfer-shortlist-presentation-application.command';
import { FoldPromptsIntoProjectCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000055-fold-prompts-into-project.command';
import { PrefillOutreachCommandDashboardCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000057-prefill-gtm-command-dashboard.command';
import { BackfillOutreachCommandRollupsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000058-backfill-gtm-command-rollups.command';
import { HealOutreachDashboardPageLayoutIdCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000078-heal-outreach-dashboard-page-layout-id.command';
import { SyncOutreachFetchLinkedinProfilePeopleOutputCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000059-sync-gtm-fetch-linkedin-profile-people-output.command';
import { SyncOutreachSearchPeopleHideDataSourceAccountIdCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000060-sync-gtm-search-people-hide-data-source-account-id.command';
import { SyncOutreachSearchPeopleForCompanyJobTitleCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000061-sync-gtm-search-people-for-company-job-title.command';
import { EnsureOutreachFilterProfilesLogicFunctionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000062-ensure-gtm-filter-profiles-logic-function.command';
import { SyncOutreachSearchPeopleSearchUrlCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000063-sync-gtm-search-people-search-url.command';
import { SyncOutreachSearchPeopleProfileFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000064-sync-gtm-search-people-profile-fields.command';
import { AddWorkflowRunRelatedRecordFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000065-add-workflow-run-related-record-fields.command';
import { UniqueCompanyLinkedinIdCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000066-unique-company-linkedin-id.command';
import { SyncOutreachFilterProfilesOnlyOnePersonPerCompanyCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000067-sync-gtm-filter-profiles-only-one-person-per-company.command';
import { ResyncOutreachPerCandidateOnePersonPerCompanyCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000068-resync-gtm-per-candidate-one-person-per-company.command';
import { SyncOutreachProjectSendWindowFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000069-sync-gtm-project-send-window-fields.command';
import { AddWorkflowRunProgressFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000070-add-workflow-run-progress-fields.command';
import { AddCandidateWorkflowRunsRelationCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000071-add-candidate-workflow-runs-relation.command';
import { BackfillWorkflowRunRelatedRecordsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000072-backfill-workflow-run-related-records.command';
import { UnifyLlmIntentSkillsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000073-unify-llm-intent-skills.command';
import { RenameOutreachSeededOutreachWorkflowNamesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000074-rename-gtm-seeded-outreach-workflow-names.command';
import { RenameGtmFieldsToOutreachCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000075-rename-gtm-fields-to-outreach.command';
import { AddWorkflowVersionExperimentStatusCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000077-add-workflow-version-experiment-status.command';
import { RenameIcpSpecBuyerTitlesToTargetTitlesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000079-rename-icp-spec-buyer-titles-to-target-titles.command';
import { RenamePerEnrolledPersonToPerEnrolledCandidateCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000080-rename-per-enrolled-person-to-per-enrolled-candidate.command';
import { SyncOutreachWorkflowInventoryCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000081-sync-outreach-workflow-inventory.command';
import { SyncOutreachProjectSendWindowDaysFieldCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000082-sync-gtm-project-send-window-days-field.command';
import { SyncOutreachCandidateSpeedFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000083-sync-outreach-candidate-speed-fields.command';
import { SyncOutreachWorkflowControlDashboardCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000088-sync-outreach-workflow-control-dashboard.command';
import { MigrateOutreachAnalyticsJsonCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000089-migrate-outreach-analytics-json.command';
import { SyncOutreachConversationStageAndWorkflowCCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000090-sync-outreach-conversation-stage-and-workflow-c.command';
import { FoldCandidateFlagsIntoJsonCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000084-fold-candidate-flags-into-json.command';
import { ReBackfillOutreachCompanyRollupsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000085-re-backfill-outreach-company-rollups.command';
import { MoveCandidateEnrichmentToArxenaStandardCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000086-move-candidate-enrichment-to-arxena-standard.command';
import { SyncSearchSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000087-sync-search-skill-content.command';
import { SyncSearchSkillBrightDataCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000162-sync-search-skill-bright-data.command';
import { SyncOutreachReplyFollowUpAndAttachmentsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000164-sync-outreach-reply-follow-up-and-attachments.command';
import { SyncSearchSkillBrightDataLudicrousCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000163-sync-search-skill-bright-data-ludicrous.command';
import { SyncOrgStructureInsightsSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000091-sync-org-structure-insights-skill-content.command';
import { EnsureUniqueCompanyLinkedinIdCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000092-ensure-unique-company-linkedin-id.command';
import { ResyncOutreachWorkflowGraphsWithOnwardsAliasCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000093-resync-outreach-workflow-graphs-with-onwards-alias.command';
import { SyncOrgStructureInsightsPositionsFirstSkillCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000094-sync-org-structure-insights-positions-first-skill.command';
import { EnsureOutreachFetchUserCommentsLogicFunctionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000095-ensure-gtm-fetch-user-comments-logic-function.command';
import { SyncOutreachSalesReplyCloserCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000096-sync-outreach-sales-reply-closer.command';
import { SyncOutreachMultiChannelReplyCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000097-sync-outreach-multi-channel-reply.command';
import { SeedOutreachCandidateSequencerCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000098-seed-outreach-candidate-sequencer.command';
import { StandardizeCandidateProjectFkCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000100-standardize-candidate-project-fk.command';
import { SplitOutreachReplyAgentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000101-split-outreach-reply-agent.command';
import { ResyncOutreachHitlApproveEditFormCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000102-resync-outreach-hitl-approve-edit-form.command';
import { EnsureOutreachVisitLinkedinProfileLogicFunctionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000103-ensure-gtm-visit-linkedin-profile-logic-function.command';
import { SyncOutreachSenderAgnosticSequencerCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000104-sync-outreach-sender-agnostic-sequencer.command';
import { ResyncOutreachPostReplyFollowUpCadenceCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000105-resync-outreach-post-reply-follow-up-cadence.command';
import { FoldWorkspaceMemberProfileIntoMemberCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000107-fold-workspace-member-profile-into-member.command';
import { FoldWorkspaceProfileIntoCoreWorkspaceCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000109-fold-workspace-profile-into-core-workspace.command';
import { FoldMemberCompanyIntoWorkspaceCompanyCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000110-fold-member-company-into-workspace-company.command';
import { ResyncOutreachMemberOnlyLoadCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000111-resync-outreach-member-only-load.command';
import { ResyncOutreachQualifyProspectAgentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000112-resync-outreach-qualify-prospect-agent.command';
import { SyncWorkflowSpillParseSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000113-sync-workflow-spill-parse-skill-content.command';
import { AddQualifyProspectCommandMenuItemsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000114-add-qualify-prospect-command-menu-items.command';
import { AddLinkedinFetchCommandMenuItemsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000115-add-linkedin-fetch-command-menu-items.command';
import { AddFetchEmailPhoneCommandMenuItemsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000116-add-fetch-email-phone-command-menu-items.command';
import { CutoverOutreachCandidateSequencerCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000117-cutover-outreach-candidate-sequencer.command';
import { AddEditWorkflowCommandMenuItemCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000118-add-edit-workflow-command-menu-item.command';
import { AddBulkForceStopWorkflowRunsCommandMenuItemCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000119-add-bulk-force-stop-workflow-runs-command-menu-item.command';
import { SyncCommandMenuItemIsPinnedCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000120-sync-command-menu-item-is-pinned.command';
import { AddStartStopOutreachGateCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000121-add-start-stop-outreach-gate.command';
import { BackfillPersonIdentityFromCandidateCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000122-backfill-person-identity-from-candidate.command';
import { DropCandidateIdentityFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000123-drop-candidate-identity-fields.command';
import { FoldStartStopOutreachIntoCandidateFlagsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000124-fold-start-stop-outreach-into-candidate-flags.command';
import { ResyncOutreachPersonIdentityFindsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000125-resync-outreach-person-identity-finds.command';
import { ResyncOutreachConnectionNoteStampedEnrichmentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000126-resync-outreach-connection-note-stamped-enrichment.command';
import { SeedSearchAndUploadPeopleProfilesWorkflowCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000127-seed-search-and-upload-people-profiles-workflow.command';
import { ResyncOutreachSequencerAutomatedTriggerCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000128-resync-outreach-sequencer-automated-trigger.command';
import { UnpinBulkForceStopWorkflowRunsCommandMenuItemCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000129-unpin-bulk-force-stop-workflow-runs-command-menu-item.command';
import { BackfillPersonJobTitleCompanyFromCandidateCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000130-backfill-person-job-title-company-from-candidate.command';
import { BackfillPersonJobCompanyFromCandidateExperienceCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000131-backfill-person-job-company-from-candidate-experience.command';
import { SyncWorkspaceMemberCrunchbaseCookiesFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000132-sync-workspace-member-crunchbase-cookies-fields.command';
import { EnsureSearchCrunchbaseCompaniesLogicFunctionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000133-ensure-search-crunchbase-companies-logic-function.command';
import { SlimOutreachSenderProfileCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000134-slim-outreach-sender-profile.command';
import { SeedSendFilesAgentToolConfigCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000136-seed-send-files-agent-tool-config.command';
import { SyncFetchCompanyDetailsCompaniesArrayCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000137-sync-fetch-company-details-companies-array.command';
import { ResyncOutreachSequencerRouteLoadCandidateCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000138-resync-outreach-sequencer-route-load-candidate.command';
import { AddWorkflowRunStateVersionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000139-add-workflow-run-state-version.command';
import { EnsureLocalBusinessCityCoverageLogicFunctionsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000140-ensure-local-business-city-coverage-logic-functions.command';
import { SeedFetchAndSaveLocalBusinessesWorkflowCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000141-seed-fetch-and-save-local-businesses-workflow.command';
import { SyncResolveCompanyNameSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000142-sync-resolve-company-name-skill-content.command';
import { EnsureClassifyAndUpsertLocalPlacesLogicFunctionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000143-ensure-classify-and-upsert-local-places-logic-function.command';
import { SeedClassifyAndUpsertLocalPlacesWorkflowCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000144-seed-classify-and-upsert-local-places-workflow.command';
import { ResyncClassifyAndUpsertLocalPlacesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000145-resync-classify-and-upsert-local-places.command';
import { SetOutreachCalendarSlotsToThirtyMinutesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000146-set-outreach-calendar-slots-to-thirty-minutes.command';
import { RenameJevModelToDecisionsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000193-rename-jev-model-to-decisions.command';
import { DropProjectJobCodeFieldCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000194-drop-project-job-code-field.command';
import { ResyncOutreachReplyProfileFetchCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000147-resync-outreach-reply-profile-fetch.command';
import { StampProspectEnrichmentOnLinkedinProfileFetchCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000148-stamp-prospect-enrichment-on-linkedin-profile-fetch.command';
import { SyncWorkspaceMemberExtensionPresenceFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000149-sync-workspace-member-extension-presence-fields.command';
import { SeedOutreachFirstLinkedinMessagePromptCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000150-seed-outreach-first-linkedin-message-prompt.command';
import { ResyncOutreachPostReplyFu2WhatsappEdgeCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000151-resync-outreach-post-reply-fu2-whatsapp-edge.command';
import { ResyncOutreachPerSendHitlCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000152-resync-outreach-per-send-hitl.command';
import { ResyncOutreachWhatsappAlongsideLinkedinCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000153-resync-outreach-whatsapp-alongside-linkedin.command';
import { ResyncOutreachWhatsappReplyOnceCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000154-resync-outreach-whatsapp-reply-once.command';
import { ResyncOutreachAckOnInboundChannelCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000155-resync-outreach-ack-on-inbound-channel.command';
import { ResyncOutreachSequentialChannelSendsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000156-resync-outreach-sequential-channel-sends.command';
import { ResyncOutreachJevOutputValidationCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000157-resync-outreach-jev-output-validation.command';
import { SyncOutreachRunWorkflowSkillContentCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000159-sync-outreach-run-workflow-skill-content.command';
import { AddAiFilterToFindWorkflowsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000160-add-ai-filter-to-find-workflows.command';
import { SyncSaveToCrmSkillCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000171-sync-save-to-crm-skill.command';
import { SyncSearchSkillListBuildingCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000173-sync-search-skill-list-building.command';
import { SyncSearchSkillBrightDataLudicrousOnlyCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000172-sync-search-skill-bright-data-ludicrous-only.command';
import { AddCompanyOtherFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000170-add-company-other-fields.command';
import { SyncStandardSkillsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000181-sync-standard-skills.command';
import { SyncCandidateConversationStatusesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793920000000-sync-candidate-conversation-statuses.command';
import { SyncStandardSkillsHiringFunnelCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793930000000-sync-standard-skills-hiring-funnel.command';
import { SyncStandardSkillsSaveCompaniesToCrmCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793940000000-sync-standard-skills-save-companies-to-crm.command';
import { RenameUploadProfilesToCrmCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793950000000-rename-upload-profiles-to-crm.command';
import { BackfillScreeningPlanModeCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793960000000-backfill-screening-plan-mode.command';
import { AddChatMessageDeliveryFailureReasonCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793970000000-add-chat-message-delivery-failure-reason.command';
import { FoldVideoInterviewStageCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793980000000-fold-video-interview-stage.command';
import { ResetProjectPromptsToDefaultsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793990000000-reset-project-prompts-to-defaults.command';
import { BackfillProjectSourcingMandateCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1797600000000-backfill-project-sourcing-mandate.command';
import { BackfillClientContactsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1794100000000-backfill-client-contacts.command';
import { MoveClientLaneFieldsToCandidateCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1794200000000-move-client-lane-fields-to-candidate.command';
import { AddCandidateProcessStageFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1794300000000-add-candidate-process-stage-fields.command';
import { ExposeLocalBusinessLogicFunctionsAsToolsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1794400000000-expose-local-business-logic-functions-as-tools.command';
import { DropWhatsappWebMessagingChannelCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1794000000000-drop-whatsapp-web-messaging-channel.command';
import { SyncStandardSkillsRunSourcingQueryCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1793900000000-sync-standard-skills-run-sourcing-query.command';
import { SyncStandardSkillsNaukriSourceJudgePagingCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1794500000000-sync-standard-skills-naukri-source-judge-paging.command';
import { SyncStandardSkillsResdexTypedSearchCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1794600000000-sync-standard-skills-resdex-typed-search.command';
import { RetireCandidatePipelineStatusCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1797800000000-retire-candidate-pipeline-status.command';
import { SyncStandardSkillsComputerStepsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1798400000000-sync-standard-skills-computer-steps.command';
import { SimplifyCandidateConversationStatusesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1798500000000-simplify-candidate-conversation-statuses.command';
import { SyncStandardSkillsLifecycleReviewCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1798600000000-sync-standard-skills-lifecycle-review.command';
import { SyncNativeNaukriSkillsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1798700000000-sync-native-naukri-skills.command';
import { SyncStandardSkillsSourceSearchToolsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1797700000000-sync-standard-skills-source-search-tools.command';
import { RenameSearchSkillToSourcingCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000184-rename-search-skill-to-sourcing.command';
import { SyncSearchPeopleForCompanyIcpDescriptionCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000185-sync-search-people-for-company-icp-description.command';
import { FoldClientContactSwitchesIntoOtherFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1798200000000-fold-client-contact-switches-into-other-fields.command';
import { OneClientContactPerPersonAndProjectCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1798300000000-one-client-contact-per-person-and-project.command';
import { AddCompanyServiceAgreementFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1798100000000-add-company-service-agreement-fields.command';
import { AddCompanyGoogleMapsLinkCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000186-add-company-google-maps-link.command';
import { ResyncOutreachSequencerPersonaGuidanceCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000187-resync-outreach-sequencer-persona-guidance.command';
import { AddOutreachDraftTemplatesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000183-add-outreach-draft-templates.command';
import { AddJudgeSelectedCommandMenuItemCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1797600000001-add-judge-selected-command-menu-item.command';
import { DropSnakeCaseFitmentKeysCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1797600000002-drop-snake-case-fitment-keys.command';
import { AddGenerateSampleLinkedinMessageCommandMenuItemsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000182-add-generate-sample-linkedin-message-command-menu-items.command';
import { StandardSkillSyncService } from 'src/database/commands/upgrade-version-command/common/standard-skill-sync.service';
import { SyncSpreadsheetImportSkillCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000174-sync-spreadsheet-import-skill.command';
import { SyncAiFilterEnrichSkillCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000169-sync-ai-filter-enrich-skill.command';
import { SyncOutreachSkillDirectMessagingCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000168-sync-outreach-skill-direct-messaging.command';
import { BackfillLocalBusinessSearchSkillCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000167-backfill-local-business-search-skill.command';
import { AddOutreachMemberPinFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000166-add-outreach-member-pin-fields.command';
import { BackfillOutreachProjectRecruiterCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000188-backfill-outreach-project-recruiter.command';
import { RetireDuplicateOutreachSequencersCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000189-retire-duplicate-outreach-sequencers.command';
import { ResyncOutreachSequencerProjectSenderCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000190-resync-outreach-sequencer-project-sender.command';
import { AdmitOutreachSendsInWavesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000191-admit-outreach-sends-in-waves.command';
import { ResyncOutreachSequencerManualReplyGatesCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000192-resync-outreach-sequencer-manual-reply-gates.command';
import { AddOutreachTableLayoutCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000161-add-outreach-table-layout.command';
import { SimplifyOutreachDashboardCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000158-simplify-outreach-dashboard.command';
import { SetOutreachExtractSignalsDeepseekCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000106-set-outreach-extract-signals-deepseek.command';
import { DropChatMessageObjWithTimeStampCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1785600000099-drop-chat-message-obj-with-time-stamp.command';
import { ApplicationModule } from 'src/engine/core-modules/application/application.module';
import { MigrateOtherFieldsService } from 'src/engine/core-modules/candidate-sourcing/services/migrate-other-fields.service';
import { WorkspaceModificationsModule } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.module';
import { FieldMetadataModule } from 'src/engine/metadata-modules/field-metadata/field-metadata.module';
import { FieldMetadataEntity } from 'src/engine/metadata-modules/field-metadata/field-metadata.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { GlobalWorkspaceDataSourceModule } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-datasource.module';
import { WorkspaceCacheModule } from 'src/engine/workspace-cache/workspace-cache.module';
import { WorkspaceDataSourceModule } from 'src/engine/workspace-datasource/workspace-datasource.module';
import { ArxenaStandardMetadataModule } from 'src/engine/workspace-manager/arxena-standard-metadata/arxena-standard-metadata.module';
import { ShortlistPresentationApplicationModule } from 'src/engine/workspace-manager/shortlist-presentation-application/shortlist-presentation-application.module';
import { VideoInterviewApplicationModule } from 'src/engine/workspace-manager/video-interview-application/video-interview-application.module';
import { StandardObjectsPrefillModule } from 'src/engine/workspace-manager/standard-objects-prefill-data/standard-objects-prefill.module';
import { WorkspaceMigrationModule } from 'src/engine/workspace-manager/workspace-migration/workspace-migration.module';
import { WorkspaceMigrationRunnerModule } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/workspace-migration-runner.module';
import { AddClientRoleCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1797900000000-add-client-role.command';
import { AddAudienceAndCandidateGuidanceFieldsCommand } from 'src/database/commands/upgrade-version-command/2-25/2-25-workspace-command-1798000000000-add-audience-and-candidate-guidance-fields.command';
import { UserRoleModule } from 'src/engine/metadata-modules/user-role/user-role.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([FieldMetadataEntity, WorkspaceEntity]),
    WorkspaceIteratorModule,
    GlobalWorkspaceDataSourceModule,
    ApplicationModule,
    WorkspaceCacheModule,
    WorkspaceMigrationModule,
    WorkspaceMigrationRunnerModule,
    ArxenaStandardMetadataModule,
    VideoInterviewApplicationModule,
    ShortlistPresentationApplicationModule,
    StandardObjectsPrefillModule,
    FieldMetadataModule,
    WorkspaceModificationsModule,
    WorkspaceDataSourceModule,
    UserRoleModule,
  ],
  providers: [
    AddClientRoleCommand,
    AddAudienceAndCandidateGuidanceFieldsCommand,
    BackfillMessageListMembersJunctionTargetCommand,
    EnsureArxWorkspaceIndexesCommand,
    AddArxenaRecordActionCommandMenuItemsCommand,
    BackfillLinkedinSearchSkillCommand,
    BackfillIcpOnboardingSkillCommand,
    SyncOutreachCompanySkillContentCommand,
    SyncOutreachPeopleSkillContentCommand,
    SyncOutreachWorkflowSkillContentCommand,
    SyncOutreachWorkspaceProfileSkillContentCommand,
    SyncIcpScopedRegenerateSkillContentCommand,
    RenameOutreachWorkspaceProfileToWorkspaceProfileCommand,
    SyncWebsiteTrackerStandardObjectsCommand,
    SyncWorkflowBuildingFormHitlSkillContentCommand,
    SyncWorkflowBuildingCreateCompleteSchemaSkillContentCommand,
    BackfillOutreachWorkflowsSkillCommand,
    EnsureOutreachSearchLogicFunctionsCommand,
    EnsureOutreachFetchLogicFunctionsCommand,
    SyncOutreachLogicFunctionSampleOutputCommand,
    EnsureOutreachUploadProfilesLogicFunctionCommand,
    OutreachMessageFieldsCommand,
    SyncOutreachWorkflowsSkillContentCommand,
    RenameWhatsappMessageToChatMessageCommand,
    DropUnusedArxenaCrmObjectsCommand,
    SyncOutreachSearchCompaniesUrlInputCommand,
    SyncWorkflowBuilderCompositionSkillContentCommand,
    SyncOutreachSequencerSkillContentCommand,
    EnsureOutreachSequencerLogicFunctionsCommand,
    SyncOutreachSequencerSkillRecipesCommand,
    PrefillOutreachWorkflowsCommand,
    ResyncOutreachWorkflowGraphsCommand,
    ResyncOutreachWhatsappFormDetailsCommand,
    MergeOutreachCandidateUpdatedWorkflowsCommand,
    ResyncOutreachSelectFiltersAndHarvestQueryCommand,
    SyncOutreachSearchCompaniesDropSortParamsCommand,
    SyncOutreachSearchCompaniesParameterAutocompleteCommand,
    SyncOutreachCompanyHarvestFieldsCommand,
    SyncOutreachProjectIdRecordPickerCommand,
    DropOutreachProjectRateLimitFieldsCommand,
    EnsureOutreachDetectFakeProfilesLogicFunctionCommand,
    DropIcpBlurbFieldsCommand,
    DropOutreachVanityFieldsCommand,
    TransferVideoInterviewApplicationCommand,
    UninstallVideoInterviewApplicationByDefaultCommand,
    TransferShortlistPresentationApplicationCommand,
    FoldPromptsIntoProjectCommand,
    PrefillOutreachCommandDashboardCommand,
    HealOutreachDashboardPageLayoutIdCommand,
    BackfillOutreachCommandRollupsCommand,
    SyncOutreachFetchLinkedinProfilePeopleOutputCommand,
    SyncOutreachSearchPeopleHideDataSourceAccountIdCommand,
    SyncOutreachSearchPeopleForCompanyJobTitleCommand,
    EnsureOutreachFilterProfilesLogicFunctionCommand,
    SyncOutreachSearchPeopleSearchUrlCommand,
    SyncOutreachSearchPeopleProfileFieldsCommand,
    AddWorkflowRunRelatedRecordFieldsCommand,
    UniqueCompanyLinkedinIdCommand,
    SyncOutreachFilterProfilesOnlyOnePersonPerCompanyCommand,
    ResyncOutreachPerCandidateOnePersonPerCompanyCommand,
    SyncOutreachProjectSendWindowFieldsCommand,
    AddWorkflowRunProgressFieldsCommand,
    AddCandidateWorkflowRunsRelationCommand,
    BackfillWorkflowRunRelatedRecordsCommand,
    UnifyLlmIntentSkillsCommand,
    RenameOutreachSeededOutreachWorkflowNamesCommand,
    RenameGtmFieldsToOutreachCommand,
    AddWorkflowVersionExperimentStatusCommand,
    RenameIcpSpecBuyerTitlesToTargetTitlesCommand,
    RenamePerEnrolledPersonToPerEnrolledCandidateCommand,
    SyncOutreachWorkflowInventoryCommand,
    SyncOutreachProjectSendWindowDaysFieldCommand,
    SyncOutreachCandidateSpeedFieldsCommand,
    SyncOutreachWorkflowControlDashboardCommand,
    MigrateOutreachAnalyticsJsonCommand,
    SyncOutreachConversationStageAndWorkflowCCommand,
    FoldCandidateFlagsIntoJsonCommand,
    ReBackfillOutreachCompanyRollupsCommand,
    MoveCandidateEnrichmentToArxenaStandardCommand,
    SyncSearchSkillContentCommand,
    SyncOrgStructureInsightsSkillContentCommand,
    EnsureUniqueCompanyLinkedinIdCommand,
    ResyncOutreachWorkflowGraphsWithOnwardsAliasCommand,
    SyncOrgStructureInsightsPositionsFirstSkillCommand,
    EnsureOutreachFetchUserCommentsLogicFunctionCommand,
    SyncOutreachSalesReplyCloserCommand,
    SyncOutreachMultiChannelReplyCommand,
    SeedOutreachCandidateSequencerCommand,
    DropChatMessageObjWithTimeStampCommand,
    StandardizeCandidateProjectFkCommand,
    SplitOutreachReplyAgentCommand,
    ResyncOutreachHitlApproveEditFormCommand,
    EnsureOutreachVisitLinkedinProfileLogicFunctionCommand,
    SyncOutreachSenderAgnosticSequencerCommand,
    ResyncOutreachPostReplyFollowUpCadenceCommand,
    SetOutreachExtractSignalsDeepseekCommand,
    FoldWorkspaceMemberProfileIntoMemberCommand,
    FoldWorkspaceProfileIntoCoreWorkspaceCommand,
    FoldMemberCompanyIntoWorkspaceCompanyCommand,
    ResyncOutreachMemberOnlyLoadCommand,
    ResyncOutreachQualifyProspectAgentCommand,
    SyncWorkflowSpillParseSkillContentCommand,
    AddQualifyProspectCommandMenuItemsCommand,
    AddLinkedinFetchCommandMenuItemsCommand,
    AddFetchEmailPhoneCommandMenuItemsCommand,
    CutoverOutreachCandidateSequencerCommand,
    AddEditWorkflowCommandMenuItemCommand,
    AddBulkForceStopWorkflowRunsCommandMenuItemCommand,
    SyncCommandMenuItemIsPinnedCommand,
    AddStartStopOutreachGateCommand,
    BackfillPersonIdentityFromCandidateCommand,
    DropCandidateIdentityFieldsCommand,
    FoldStartStopOutreachIntoCandidateFlagsCommand,
    ResyncOutreachPersonIdentityFindsCommand,
    ResyncOutreachConnectionNoteStampedEnrichmentCommand,
    SeedSearchAndUploadPeopleProfilesWorkflowCommand,
    ResyncOutreachSequencerAutomatedTriggerCommand,
    UnpinBulkForceStopWorkflowRunsCommandMenuItemCommand,
    BackfillPersonJobTitleCompanyFromCandidateCommand,
    BackfillPersonJobCompanyFromCandidateExperienceCommand,
    SlimOutreachSenderProfileCommand,
    SeedSendFilesAgentToolConfigCommand,
    SyncFetchCompanyDetailsCompaniesArrayCommand,
    ResyncOutreachSequencerRouteLoadCandidateCommand,
    AddWorkflowRunStateVersionCommand,
    EnsureLocalBusinessCityCoverageLogicFunctionsCommand,
    SeedFetchAndSaveLocalBusinessesWorkflowCommand,
    SyncResolveCompanyNameSkillContentCommand,
    EnsureClassifyAndUpsertLocalPlacesLogicFunctionCommand,
    SeedClassifyAndUpsertLocalPlacesWorkflowCommand,
    ResyncClassifyAndUpsertLocalPlacesCommand,
    SetOutreachCalendarSlotsToThirtyMinutesCommand,
    RenameJevModelToDecisionsCommand,
    DropProjectJobCodeFieldCommand,
    ResyncOutreachReplyProfileFetchCommand,
    StampProspectEnrichmentOnLinkedinProfileFetchCommand,
    SyncWorkspaceMemberExtensionPresenceFieldsCommand,
    SeedOutreachFirstLinkedinMessagePromptCommand,
    ResyncOutreachPostReplyFu2WhatsappEdgeCommand,
    ResyncOutreachPerSendHitlCommand,
    ResyncOutreachWhatsappAlongsideLinkedinCommand,
    ResyncOutreachWhatsappReplyOnceCommand,
    ResyncOutreachAckOnInboundChannelCommand,
    ResyncOutreachSequentialChannelSendsCommand,
    ResyncOutreachJevOutputValidationCommand,
    SimplifyOutreachDashboardCommand,
    SyncOutreachRunWorkflowSkillContentCommand,
    AddAiFilterToFindWorkflowsCommand,
    AddOutreachTableLayoutCommand,
    AddOutreachMemberPinFieldsCommand,
    BackfillOutreachProjectRecruiterCommand,
    RetireDuplicateOutreachSequencersCommand,
    ResyncOutreachSequencerProjectSenderCommand,
    AdmitOutreachSendsInWavesCommand,
    ResyncOutreachSequencerManualReplyGatesCommand,
    BackfillLocalBusinessSearchSkillCommand,
    SyncOutreachSkillDirectMessagingCommand,
    SyncSearchSkillBrightDataCommand,
    SyncSearchSkillBrightDataLudicrousCommand,
    SyncOutreachReplyFollowUpAndAttachmentsCommand,
    SyncWorkspaceMemberCrunchbaseCookiesFieldsCommand,
    EnsureSearchCrunchbaseCompaniesLogicFunctionCommand,
    MigrateOtherFieldsService,
    DropCandidateFieldObjectsCommand,
    SyncAiFilterEnrichSkillCommand,
    AddCompanyOtherFieldsCommand,
    SyncSaveToCrmSkillCommand,
    SyncSearchSkillBrightDataLudicrousOnlyCommand,
    SyncSearchSkillListBuildingCommand,
    SyncSpreadsheetImportSkillCommand,
    StandardSkillSyncService,
    SyncStandardSkillsCommand,
    SyncStandardSkillsRunSourcingQueryCommand,
    SyncStandardSkillsNaukriSourceJudgePagingCommand,
    SyncStandardSkillsResdexTypedSearchCommand,
    SyncStandardSkillsSourceSearchToolsCommand,
    SyncStandardSkillsComputerStepsCommand,
    RetireCandidatePipelineStatusCommand,
    SyncCandidateConversationStatusesCommand,
    SyncStandardSkillsHiringFunnelCommand,
    SyncStandardSkillsSaveCompaniesToCrmCommand,
    RenameUploadProfilesToCrmCommand,
    BackfillScreeningPlanModeCommand,
    AddChatMessageDeliveryFailureReasonCommand,
    FoldVideoInterviewStageCommand,
    ResetProjectPromptsToDefaultsCommand,
    BackfillProjectSourcingMandateCommand,
    AddJudgeSelectedCommandMenuItemCommand,
    DropSnakeCaseFitmentKeysCommand,
    BackfillClientContactsCommand,
    MoveClientLaneFieldsToCandidateCommand,
    AddCandidateProcessStageFieldsCommand,
    ExposeLocalBusinessLogicFunctionsAsToolsCommand,
    DropWhatsappWebMessagingChannelCommand,
    AddGenerateSampleLinkedinMessageCommandMenuItemsCommand,
    AddOutreachDraftTemplatesCommand,
    RenameSearchSkillToSourcingCommand,
    SyncSearchPeopleForCompanyIcpDescriptionCommand,
    AddCompanyGoogleMapsLinkCommand,
    ResyncOutreachSequencerPersonaGuidanceCommand,
    AddCompanyServiceAgreementFieldsCommand,
    FoldClientContactSwitchesIntoOtherFieldsCommand,
    SimplifyCandidateConversationStatusesCommand,
    SyncStandardSkillsLifecycleReviewCommand,
    SyncNativeNaukriSkillsCommand,
    OneClientContactPerPersonAndProjectCommand,
  ],
})
export class V2_25_UpgradeVersionCommandModule {}
