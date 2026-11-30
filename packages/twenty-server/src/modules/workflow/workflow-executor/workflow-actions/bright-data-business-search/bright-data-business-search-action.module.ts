import { Module } from '@nestjs/common';

import { SourcingModule } from 'src/engine/core-modules/sourcing/sourcing.module';
import {
  SearchBrightDataCompaniesWorkflowAction,
  SearchBrightDataPeopleWorkflowAction,
} from 'src/modules/workflow/workflow-executor/workflow-actions/bright-data-business-search/search-bright-data-business.workflow-action';
import { WorkflowRunModule } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run.module';

@Module({
  // SearchBrightDataBusinessTool
  imports: [SourcingModule, WorkflowRunModule],
  providers: [
    SearchBrightDataCompaniesWorkflowAction,
    SearchBrightDataPeopleWorkflowAction,
  ],
  exports: [
    SearchBrightDataCompaniesWorkflowAction,
    SearchBrightDataPeopleWorkflowAction,
  ],
})
export class BrightDataBusinessSearchActionModule {}
