import { Module } from '@nestjs/common';

import { PersonLinkModule } from 'src/modules/person-link/person-link.module';
import { CandidateCreateManyPersonLinkPreQueryHook } from 'src/modules/person-link/query-hooks/candidate-create-many-person-link.pre-query.hook';
import { CandidateCreateOnePersonLinkPreQueryHook } from 'src/modules/person-link/query-hooks/candidate-create-one-person-link.pre-query.hook';
import { CandidateUpdateOnePersonLinkPreQueryHook } from 'src/modules/person-link/query-hooks/candidate-update-one-person-link.pre-query.hook';
import { ClientContactCreateManyPersonLinkPreQueryHook } from 'src/modules/person-link/query-hooks/client-contact-create-many-person-link.pre-query.hook';
import { ClientContactCreateOnePersonLinkPreQueryHook } from 'src/modules/person-link/query-hooks/client-contact-create-one-person-link.pre-query.hook';
import { ClientContactUpdateOnePersonLinkPreQueryHook } from 'src/modules/person-link/query-hooks/client-contact-update-one-person-link.pre-query.hook';

@Module({
  imports: [PersonLinkModule],
  providers: [
    CandidateCreateOnePersonLinkPreQueryHook,
    CandidateCreateManyPersonLinkPreQueryHook,
    CandidateUpdateOnePersonLinkPreQueryHook,
    ClientContactCreateOnePersonLinkPreQueryHook,
    ClientContactCreateManyPersonLinkPreQueryHook,
    ClientContactUpdateOnePersonLinkPreQueryHook,
  ],
})
export class PersonLinkQueryHookModule {}
