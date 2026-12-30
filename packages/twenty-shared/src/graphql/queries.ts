export const graphqlToFetchChatMessageByExternalMessageId = `query FindOneChatMessage($externalMessageId: String!) {
  chatMessage(filter: {externalMessageId: {eq: $externalMessageId}}) {
    id
    candidateId
    externalMessageId
    message
    messageObj
  }
}`;

export const graphqlQueryToFindCvsent = `query FindManyCvsent($filter: CvSentFilterInput, $orderBy: [CvSentOrderByInput], $lastCursor: String, $limit: Int) {
  cvsent(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        id
        name
        position
        projectId
        createdAt
        updatedAt
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export const graphqlQueryToFindShortlists = `query FindManyShortlists($filter: ShortlistFilterInput, $orderBy: [ShortlistOrderByInput], $lastCursor: String, $limit: Int) {
  shortlists(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        id
        candidateId
        projectId
        cvSentsId
        name
        currentJobTitle
        yearsOfExperience
        currentCompany
        universityCollege
        reasonForLeaving
        currentSalary
        functionsReportingTo
        currentRoleDescription
        educationalQualifications
        reportsTo
        age
        currentLocation
        noticePeriod
        expectedSalary
        createdAt
        updatedAt
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export const graphqlQueryToFetchProjectPrompts = `
  query FindProjectPrompts($objectRecordId: UUID!) {
    project(filter: {id: {eq: $objectRecordId}}) {
      id
      prompts
    }
  }
`;

export const graphqlQueryToFindVideoInterviewTemplatesByProjectId = `query FindManyVideoInterviewTemplates($filter: VideoInterviewTemplateFilterInput, $orderBy: [VideoInterviewTemplateOrderByInput], $lastCursor: String, $limit: Int) {
  videoInterviewTemplates(
    filter: $filter
    orderBy: $orderBy
    first: $limit
    after: $lastCursor
  ) {
    edges {
      node {
        instructions
        introduction
        name
        createdAt
        position
        id
        videoInterviewModel {
          language
          createdAt
          name
          country
          id
          position
          updatedAt
        }
        project {
          recruiterId
          updatedAt
          arxenaSiteId
          companyId
          name
          position
          id
          jobLocation
          googleSheetId
          createdAt
          isActive
        }
      }
      cursor
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
    }
    totalCount
  }
}`;

export const graphqlToFindManyCompanies = `query FindManyCompanies($filter: CompanyFilterInput, $orderBy: [CompanyOrderByInput], $lastCursor: String, $limit: Int) {
  companies(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        id
        name
        domainName{
          primaryLinkUrl
          primaryLinkLabel
        }
        descriptionOneliner
        linkedinLink {
          primaryLinkUrl
          primaryLinkLabel
        }
        createdAt
        updatedAt
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

const graphqlToFindManyProjectsFull = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        updatedAt
        isActive
        arxenaSiteId
        chatFlowOrder
        chatQuestions
        engagementProcessingDelayMinutes
        startChatSpreadMinutesPerMessage
        startChatMaxSpreadMinutes
        whatsappOutboundMessagesPerMinute
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        pathPosition
        talentConsiderations
        specificCriteria
        companyId
        position
        description
        name
        jobLocation
        id
        recruiterId
        createdAt
        outreachWorkflowId
        outreachSendMode
        outreachStatus
        outreachConfig
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        jobLocation
        attachments{
            edges{
                node{
                    id
                    name
                }
            }
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

const graphqlToFindManyProjectsOrgChart = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        updatedAt
        isActive
        arxenaSiteId
        chatFlowOrder
        chatQuestions
        engagementProcessingDelayMinutes
        startChatSpreadMinutesPerMessage
        startChatMaxSpreadMinutes
        whatsappOutboundMessagesPerMinute
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        pathPosition
        talentConsiderations
        specificCriteria
        companyId
        position
        description
        name
        jobLocation
        id
        recruiterId
        createdAt
        outreachWorkflowId
        outreachSendMode
        outreachStatus
        outreachConfig
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        jobLocation
        attachments{
            edges{
                node{
                    id
                    name
                }
            }
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

/** Toggle org-chart Project GraphQL variants in this bundle. Runtime behavior uses workspace `is_org_chart_enabled` and `getGraphqlToFindManyProjects`. */
export const isOrgChartEnabledEnv = false;

export function resolveIsOrgChartEnabledFromWorkspace(
  workspaceValue: string | null | undefined,
): boolean {
  if (workspaceValue == null || String(workspaceValue).trim() === '') {
    return isOrgChartEnabledEnv;
  }
  return String(workspaceValue).trim() === 'true';
}

export function getGraphqlToFindManyProjects(
  isOrgChartEnabled: boolean,
): string {
  return isOrgChartEnabled
    ? graphqlToFindManyProjectsOrgChart
    : graphqlToFindManyProjectsFull;
}

// Navigation / project list — only fields present on all ARX workspaces (no icpSpec,
// outreach-only columns, or org-chart extras that break older workspace schemas).
export const graphqlToFindManyProjectsForNav = `query FindManyProjectsForNav($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        id
        name
        isActive
        createdAt
        updatedAt
        jobLocation
        arxenaSiteId
        pathPosition
        position
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export const graphqlToFindManyProjects = isOrgChartEnabledEnv
  ? graphqlToFindManyProjectsOrgChart
  : graphqlToFindManyProjectsFull;
const graphqlToFindManyProjectsWithPromptsFull = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        updatedAt
        isActive
        arxenaSiteId
        chatFlowOrder
        chatQuestions
        engagementProcessingDelayMinutes
        startChatSpreadMinutesPerMessage
        startChatMaxSpreadMinutes
        whatsappOutboundMessagesPerMinute
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        pathPosition
        talentConsiderations
        specificCriteria
        companyId
        position
        description
        name
        jobLocation
        id
        recruiterId
        createdAt
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        prompts
        name
        jobLocation
        attachments{
            edges{
                node{
                    id
                    name
                }
            }
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

const graphqlToFindManyProjectsWithPromptsOrgChart = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        updatedAt
        isActive
        arxenaSiteId
        chatFlowOrder
        chatQuestions
        engagementProcessingDelayMinutes
        startChatSpreadMinutesPerMessage
        startChatMaxSpreadMinutes
        whatsappOutboundMessagesPerMinute
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        pathPosition
        talentConsiderations
        specificCriteria
        companyId
        position
        description
        name
        jobLocation
        id
        recruiterId
        createdAt
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        name
        jobLocation
        attachments{
            edges{
                node{
                    id
                    name
                }
            }
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export function getGraphqlToFindManyProjectsWithPrompts(
  isOrgChartEnabled: boolean,
): string {
  return isOrgChartEnabled
    ? graphqlToFindManyProjectsWithPromptsOrgChart
    : graphqlToFindManyProjectsWithPromptsFull;
}

export const graphqlToFindManyProjectsWithPrompts = isOrgChartEnabledEnv
  ? graphqlToFindManyProjectsWithPromptsOrgChart
  : graphqlToFindManyProjectsWithPromptsFull;
const graphqlToFindManyProjectsWithCandidateValuesFull = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        updatedAt
        isActive
        arxenaSiteId
        chatFlowOrder
        chatQuestions
        engagementProcessingDelayMinutes
        startChatSpreadMinutesPerMessage
        startChatMaxSpreadMinutes
        whatsappOutboundMessagesPerMinute
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        pathPosition
        talentConsiderations
        specificCriteria
        companyId
        position
        description
        name
        jobLocation
        id
        recruiterId
        createdAt
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        name
        company{
            id
            name
            descriptionOneliner
        }
        candidates {
          edges {
            node {
              id
              source
              campaign
              messagingChannel
              whatsappProvider
              otherFields
            }
          }
        }
        recruiter {
            id
            userEmail
            jobTitle
            name {
              firstName
              lastName
            }
            phoneNumber
            linkedinUrl
            whatsappUnipileAccountId
            linkedinUnipileAccountId
            keepLinkedinConnected
            typeWorkspaceMember
        }
        jobLocation
        attachments{
            edges{
                node{
                    id
                    name
                }
            }
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

const graphqlToFindManyProjectsWithCandidateValuesOrgChart = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        updatedAt
        isActive
        arxenaSiteId
        chatFlowOrder
        chatQuestions
        engagementProcessingDelayMinutes
        startChatSpreadMinutesPerMessage
        startChatMaxSpreadMinutes
        whatsappOutboundMessagesPerMinute
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        pathPosition
        talentConsiderations
        specificCriteria
        companyId
        position
        description
        name
        jobLocation
        id
        recruiterId
        createdAt
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        name
        company{
            id
            name
            descriptionOneliner
        }
        candidates {
          edges {
            node {
              id
              source
              campaign
              messagingChannel
              whatsappProvider
              otherFields
            }
          }
        }
        recruiter {
            id
            userEmail
            jobTitle
            name {
              firstName
              lastName
            }
            phoneNumber
            linkedinUrl
            whatsappUnipileAccountId
            linkedinUnipileAccountId
            keepLinkedinConnected
            typeWorkspaceMember
        }
        jobLocation
        attachments{
            edges{
                node{
                    id
                    name
                }
            }
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export function getGraphqlToFindManyProjectsWithCandidateValues(
  isOrgChartEnabled: boolean,
): string {
  return isOrgChartEnabled
    ? graphqlToFindManyProjectsWithCandidateValuesOrgChart
    : graphqlToFindManyProjectsWithCandidateValuesFull;
}

export const graphqlToFindManyProjectsWithCandidateValues = isOrgChartEnabledEnv
  ? graphqlToFindManyProjectsWithCandidateValuesOrgChart
  : graphqlToFindManyProjectsWithCandidateValuesFull;
const graphqlToFindManyProjectsWithCandidatesFull = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        updatedAt
        isActive
        arxenaSiteId
        chatFlowOrder
        chatQuestions
        engagementProcessingDelayMinutes
        startChatSpreadMinutesPerMessage
        startChatMaxSpreadMinutes
        whatsappOutboundMessagesPerMinute
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        pathPosition
        talentConsiderations
        specificCriteria
        companyId
        position
        description
        name
        jobLocation
        id
        recruiterId
        createdAt
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        name
        company{
            id
            name
            descriptionOneliner
        }
        candidates {
          edges {
            node {
              id
              source
              campaign
              whatsappProvider
            }
          }
        }
        recruiter {
            id
            userEmail
            jobTitle
            name {
              firstName
              lastName
            }
            phoneNumber
            linkedinUrl
            whatsappUnipileAccountId
            linkedinUnipileAccountId
            keepLinkedinConnected
            typeWorkspaceMember
        }
        jobLocation
        attachments{
            edges{
                node{
                    id
                    name
                }
            }
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

const graphqlToFindManyProjectsWithCandidatesOrgChart = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        updatedAt
        isActive
        arxenaSiteId
        chatFlowOrder
        chatQuestions
        engagementProcessingDelayMinutes
        startChatSpreadMinutesPerMessage
        startChatMaxSpreadMinutes
        whatsappOutboundMessagesPerMinute
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        pathPosition
        talentConsiderations
        specificCriteria
        companyId
        position
        description
        name
        jobLocation
        id
        recruiterId
        createdAt
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        name
        company{
            id
            name
            descriptionOneliner
        }
        candidates {
          edges {
            node {
              id
              source
              campaign
              whatsappProvider
            }
          }
        }
        recruiter {
            id
            userEmail
            jobTitle
            name {
              firstName
              lastName
            }
            phoneNumber
            linkedinUrl
            whatsappUnipileAccountId
            linkedinUnipileAccountId
            keepLinkedinConnected
            typeWorkspaceMember
        }
        jobLocation
        attachments{
            edges{
                node{
                    id
                    name
                }
            }
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export function getGraphqlToFindManyProjectsWithCandidates(
  isOrgChartEnabled: boolean,
): string {
  return isOrgChartEnabled
    ? graphqlToFindManyProjectsWithCandidatesOrgChart
    : graphqlToFindManyProjectsWithCandidatesFull;
}

export const graphqlToFindManyProjectsWithCandidates = isOrgChartEnabledEnv
  ? graphqlToFindManyProjectsWithCandidatesOrgChart
  : graphqlToFindManyProjectsWithCandidatesFull;

export const FindManyVideoInterviewModels = `query FindManyVideoInterviewModels($filter: VideoInterviewModelFilterInput, $orderBy: [VideoInterviewModelOrderByInput], $lastCursor: String, $limit: Int) {
  videoInterviewModels(
    filter: $filter
    orderBy: $orderBy
    first: $limit
    after: $lastCursor
  ) {
    edges {
      node {
        __typename
        country
        createdAt
        createdBy {
          source
          workspaceMemberId
          name
          context
          __typename
        }
        deletedAt
        id
        language
        name
        updatedAt
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      hasPreviousPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
  }`;

export const findManyAttachmentsQuery = `query FindManyAttachments($filter: AttachmentFilterInput, $orderBy: [AttachmentOrderByInput], $lastCursor: String, $limit: Int) {
    attachments(
      filter: $filter
      orderBy: $orderBy
      first: $limit
      after: $lastCursor
    ) {
      edges {
        node {
          id
          name
          fullPath
          fileCategory
          file {
            fileId
            label
            extension
            url
          }
          createdBy {
            workspaceMemberId
            name
            source
          }
          targetCandidateId
          targetProjectId
          targetClientContactId
          targetPersonId
          targetCompanyId
          targetOpportunityId
          targetChatMessageId
          updatedAt
          createdAt
        }
        cursor
      }
      pageInfo {
        hasNextPage
        startCursor
        endCursor
      }
      totalCount
    }
  }`;

export const graphqlQueryToGetTimelineThreadsFromPersonId = `query GetTimelineThreadsFromPersonId($personId: UUID!, $page: Int!, $pageSize: Int!) {
  getTimelineThreadsFromPersonId(
    personId: $personId
    page: $page
    pageSize: $pageSize
  ) {
    ...TimelineThreadsWithTotalFragment
    __typename
  }
}

fragment TimelineThreadsWithTotalFragment on TimelineThreadsWithTotal {
  totalNumberOfThreads
  timelineThreads {
    ...TimelineThreadFragment
    __typename
  }
  __typename
}

fragment TimelineThreadFragment on TimelineThread {
  id
  read
  visibility
  firstParticipant {
    ...ParticipantFragment
    __typename
  }
  lastTwoParticipants {
    ...ParticipantFragment
    __typename
  }
  lastMessageReceivedAt
  lastMessageBody
  subject
  numberOfMessagesInThread
  participantCount
  __typename
}

fragment ParticipantFragment on TimelineThreadParticipant {
  personId
  workspaceMemberId
  firstName
  lastName
  displayName
  avatarUrl
  handle
  __typename
}`;

export const findWorkspaceMembersForArx = `query FindManyWorkspaceMembersForArx($filter: WorkspaceMemberFilterInput, $orderBy: [WorkspaceMemberOrderByInput], $lastCursor: String, $limit: Int) {
  workspaceMembers(
    filter: $filter
    orderBy: $orderBy
    first: $limit
    after: $lastCursor
  ) {
    edges {
      node {
        __typename
        id
        userEmail
        jobTitle
        name {
          firstName
          lastName
        }
        phoneNumber
        linkedinUrl
        typeWorkspaceMember
        linkedinUnipileAccountId
        whatsappUnipileAccountId
        keepLinkedinConnected
        linkedinProfile
        outreachSenderProfile
        linkedinLiAtToken
        linkedinLiAToken
        linkedinUserAgent
        linkedinIp
        linkedinCountry
        linkedinCookiesLastSyncedAt
        linkedinCookiesValidatedAt
        crunchbaseCookies
        crunchbaseCookiesLastSyncedAt
        lastLinkedinConnectAt
        lastLinkedinMessageAt
        chromeExtensionId
        createdAt
        updatedAt
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export const findWorkspaceMemberLinkedinCookies = `query FindWorkspaceMemberLinkedinCookies($filter: WorkspaceMemberFilterInput, $limit: Int) {
  workspaceMembers(
    filter: $filter
    first: $limit
  ) {
    edges {
      node {
        id
        linkedinLiAtToken
        linkedinLiAToken
        linkedinUserAgent
        linkedinIp
        linkedinCountry
        linkedinCookiesLastSyncedAt
        linkedinCookiesValidatedAt
      }
    }
  }
}`;

export const findWorkspaceMemberLinkedinProfile = `query FindWorkspaceMemberLinkedinProfile($filter: WorkspaceMemberFilterInput, $limit: Int) {
  workspaceMembers(
    filter: $filter
    first: $limit
  ) {
    edges {
      node {
        id
        linkedinProfile
        linkedinUnipileAccountId
        linkedinUrl
      }
    }
  }
}`;

export const graphQueryToFindManyvideoInterviews = `query FindManyVideoInterviews($filter: VideoInterviewFilterInput, $orderBy: [VideoInterviewOrderByInput], $lastCursor: String, $limit: Int) {
  videoInterviews(
    filter: $filter
    orderBy: $orderBy
    first: $limit
    after: $lastCursor
  ) {
    edges {
      node {
        __typename
        id
        createdAt
        interviewCompleted
        name
        position
        interviewStarted
        attachments {
          edges {
            node {
              id
              fullPath
              file {
                fileId
                label
                extension
                url
              }
              name
            }
          }
        }
        videoInterviewTemplate {
          position
          introduction
          id
          createdAt
          projectId
          name
          videoInterviewModelId
          videoInterviewQuestions {
            edges {
              node {
                name
                id
                createdAt
                timeLimit
                questionType
                questionValue
                attachments {
                  edges {
                    node {
                      id
                      fullPath
                      file {
                        fileId
                        label
                        extension
                        url
                      }
                      name
                    }
                  }
                }
              }
            }
          }
          instructions
          updatedAt
        }
        interviewLink {
            primaryLinkLabel
            primaryLinkUrl
          __typename
        }
        candidate {
          __typename
          id
          name
          position
          candidateFlags
          peopleId
          candidateFlags
          chatCount
          jobSpecificFields
          otherFields
          projectId
          createdAt
          source
          campaign
          updatedAt
          candidateFlags
          messagingChannel
          candConversationStatus
          candidateFlags
          whatsappProvider
          project {
            name
            id
            recruiterId
            company {
              name
            }
          }
          people {
            id
            name {
              firstName
              lastName
            }
            locationName
            jobCompanyName
            jobTitle
            emails {
              primaryEmail
            }
            phones {
              primaryPhoneNumber
              primaryPhoneCallingCode
              primaryPhoneCountryCode
            }
            linkedinLink {
              primaryLinkUrl
              primaryLinkLabel
              secondaryLinks
            }
            linkedinProfileId
            displayPicture {
              primaryLinkUrl
            }
            avatarUrl
            hiringNaukriUrl {
              primaryLinkUrl
            }
            resdexNaukriUrl {
              primaryLinkUrl
            }
            uniqueStringKey
          }
        }
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export const graphqQlToFindManyVideoInterviewQuestionsQuery = `
    query FindManyVideoInterviewQuestions($filter: VideoInterviewQuestionFilterInput, $orderBy: [VideoInterviewQuestionsOrderByInput], $limit: Int) {
    videoInterviewQuestions(
        filter: $filter
        orderBy: $orderBy
        first: $limit
    ) {
        edges {
        node {
            id
            name
            questionValue
            timeLimit
            position
            videoInterviewTemplateId
        }
        }
    }
    }
`;

export const fullFindManyObjectsFieldsQuery = `query ObjectMetadataItems {
    objects(paging: { first: 1000 }) {
      edges {
        node {
          id
          nameSingular
          namePlural
          labelSingular
          labelPlural
          description
          icon
          isRemote
          isActive
          isSystem
          createdAt
          updatedAt
          labelIdentifierFieldMetadataId
          imageIdentifierFieldMetadataId
          shortcut
          isLabelSyncedWithName
          duplicateCriteria
          indexMetadatas(paging: { first: 100 }) {
            edges {
              node {
                id
                createdAt
                updatedAt
                name
                indexWhereClause
                indexType
                isUnique
                indexFieldMetadatas(paging: { first: 100 }) {
                  edges {
                    node {
                      id
                      createdAt
                      updatedAt
                      order
                      fieldMetadataId
                    }
                  }
                }
              }
            }
          }
          fieldsList {
            id
            type
            name
            label
            description
            icon
            isActive
            isSystem
            isNullable
            isUnique
            createdAt
            updatedAt
            defaultValue
            options
            settings
            isLabelSyncedWithName
            relation {
              type
              sourceObjectMetadata {
                id
                nameSingular
                namePlural
              }
              sourceFieldMetadata {
                id
                name
              }
              targetObjectMetadata {
                id
                nameSingular
                namePlural
              }
              targetFieldMetadata {
                id
                name
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
    }
  }`;

export const queryObjectMetadataItems = `query ObjectMetadataItems($objectFilter: ObjectFilter, $fieldFilter: FieldFilter) {
  objects(paging: {first: 1000}, filter: $objectFilter) {
    edges {
      node {
        id
        nameSingular
        namePlural
        labelSingular
        labelPlural
        fields(paging: {first: 1000}, filter: $fieldFilter) {
          edges {
            node {
              name
              id
            }
          }
        }
      }
    }
  }
}`;

/** Lightweight metadata query for bulk update diffing (object + field names and types). */
export const queryObjectMetadataItemsForComparison = `query ObjectMetadataItems($objectFilter: ObjectFilter, $fieldFilter: FieldFilter) {
  objects(paging: {first: 1000}, filter: $objectFilter) {
    edges {
      node {
        id
        nameSingular
        namePlural
        fields(paging: {first: 1000}, filter: $fieldFilter) {
          edges {
            node {
              id
              name
              type
            }
          }
        }
      }
    }
  }
}`;

export const graphQlTofindManyCandidateEnrichments = `query FindManyCandidateEnrichments($filter: CandidateEnrichmentFilterInput, $orderBy: [CandidateEnrichmentOrderByInput], $lastCursor: String, $limit: Int) {
          candidateEnrichments(
            filter: $filter
            orderBy: $orderBy
            first: $limit
            after: $lastCursor
          ) {
            edges {
              node {
                prompt
                modelName
                createdAt
                fields: filterFields
                id
                name
                selectedModel
                selectedMetadataFields
              }
              cursor
              __typename
            }
            pageInfo {
              hasNextPage
              startCursor
              endCursor
              __typename
            }
            totalCount
            __typename
          }
        }`;

export const FindManyWorkspaceMembers = `
query FindManyWorkspaceMembers($filter: WorkspaceMemberFilterInput, $orderBy: [WorkspaceMemberOrderByInput], $lastCursor: String, $limit: Int) {
  workspaceMembers(
    filter: $filter
    orderBy: $orderBy
    first: $limit
    after: $lastCursor
  ) {
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
      edges {
        node {
          __typename
          name {
            firstName
            lastName
          }
          avatarUrl
          id
          userEmail
          colorScheme
          createdAt
          locale
          userId
          updatedAt
        }
      }
    }
  }
`;

// export const graphqlQueryToFindManyPeople = `query FindManyPeople($filter: PersonFilterInput, $orderBy: [PersonOrderByInput], $lastCursor: String, ) {
//   people(filter: $filter, orderBy: $orderBy,  after: $lastCursor) {
//     pageInfo {
//       hasNextPage
//       startCursor
//       endCursor
//       __typename
//     }
//     edges {
//       cursor
//       node {
//         candidates {
//             edges{
//                 node{
//                     id
//                     name
//                     source
//                     campaign
//                     people {
//                       id
//                       name {
//                         firstName
//                         lastName
//                       }
//                     }
//                     candidateFieldValues{
//                       edges{
//                         node{
//                             id
//                             name
//                             candidateFields{
//                                 name
//                                 id
//                             }
//                         }
//                       }
//                     }
//                     clientInterview {
//                         edges{
//                             node{
//                                 id
//                                 name
//                                 projectId
//                                 createdAt
//                                 updatedAt
//                                 candidateId
//                                 clientInterviewCompleted
//                             }
//                         }
//                     }
//                     whatsappProvider
//                     lastEngagementChatControl
//                     candConversationStatus
//                     project {
//                        name
//                        id
//                        isActive
//                        jobLocation
//                        createdAt
//                        updatedAt
//                        companyDetails
//                        recruiterId
//                        company{
//                         name
//                         id
//                         domainName{
//                           primaryLinkUrl
//                         }
//                         descriptionOneliner
//                       }
//                     }
//                     videoInterview{
//                       edges{
//                           node{
//                               id
//                               createdAt
//                               updatedAt
//                               interviewLink{
//                                 primaryLinkUrl
//                               }
//                           }
//                       }
//                     }
//                     engagementStatus
//                     messagingChannel
//                     whatsappProvider
//                     startVideoInterviewChat
//                     startChatCompleted
//                     startMeetingSchedulingChat
//                     chatCount
//                     startMeetingSchedulingChatCompleted
//                     startVideoInterviewChat
//                     startVideoInterviewChatCompleted
//                     remarks
//                     phoneNumber{
//                       primaryPhoneNumber
//                     }
//                     startChat
//                     status
//                     updatedAt
//                     stopChat
//                     candidateReminders{
//                       edges{
//                           node{
//                               remindCandidateAtTimestamp
//                               remindCandidateDuration
//                               isReminderActive
//                               name
//                           }
//                       }
//                     }
//                     videoInterview{
//                         edges{
//                             node{
//                                 id
//                                 interviewLink{
//                                   primaryLinkUrl
//                                 }
//                             }
//                         }
//                     }
//                     chatMessages {
//                       edges {
//                         node {
//                           recruiterId
//                           message
//                           candidateId
//                           projectId
//                           position
//                           phoneTo
//                           messageObj
//                           updatedAt
//                           createdAt
//                           lastEngagementChatControl
//                           id
//                           name
//                           phoneFrom
//                           whatsappDeliveryStatus
//                         }
//                       }
//                     }
//                 }
//             }
//         }
//         name {
//           firstName
//           lastName
//         }
//         linkedinLink{
//           primaryLinkLabel
//           primaryLinkUrl
//           secondaryLinks
//         }
//         phones{
//           primaryPhoneNumber
//         }
//         emails{
//             primaryEmail
//         }
//         salary
//         city
//         jobTitle
//         id
//         uniqueStringKey
//         position
//       }
//     }
//   }
// }`;

export const graphqlQueryToFindManyPeople = `query FindManyPeople($filter: PersonFilterInput, $orderBy: [PersonOrderByInput], $lastCursor: String, $limit: Int) {
  people(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    edges {
      cursor
      node {
        candidates {
            edges{
                node{
                    id
                    name
                    source
                    campaign
                    people {
                      id
                      name {
                        firstName
                        lastName
                      }
                      locationName
                      jobCompanyName
                      jobTitle
                      emails {
                        primaryEmail
                      }
                      phones {
                        primaryPhoneNumber
                        primaryPhoneCallingCode
                        primaryPhoneCountryCode
                        additionalPhones
                      }
                      linkedinLink {
                        primaryLinkUrl
                        primaryLinkLabel
                      }
                      linkedinProfileId
                      displayPicture {
                        primaryLinkUrl
                      }
                      avatarUrl
                      hiringNaukriUrl {
                        primaryLinkUrl
                      }
                      resdexNaukriUrl {
                        primaryLinkUrl
                      }
                      uniqueStringKey
                    }
                    whatsappProvider
                    candidateFlags
                    candConversationStatus
                    projectId
                    project {
                       name
                       id
                       isActive
                       jobLocation
                       createdAt
                       updatedAt
                       companyDetails
                       recruiterId
                       company{
                        name
                        id
                        domainName{
                          primaryLinkUrl
                        }
                        descriptionOneliner
                      }
                    }
                    candidateFlags
                    messagingChannel
                    whatsappProvider
                    candidateFlags
                    chatCount
                    candidateFlags
                    remarks
                    candidateFlags
                    updatedAt
                    candidateFlags
                }
            }
        }
        name {
          firstName
          lastName
        }
        locationName
        jobCompanyName
        jobTitle
        emails {
          primaryEmail
        }
        phones {
          primaryPhoneNumber
          primaryPhoneCallingCode
          primaryPhoneCountryCode
          additionalPhones
        }
        linkedinLink {
          primaryLinkUrl
          primaryLinkLabel
          secondaryLinks
        }
        linkedinProfileId
        displayPicture {
          primaryLinkUrl
        }
        avatarUrl
        hiringNaukriUrl {
          primaryLinkUrl
        }
        resdexNaukriUrl {
          primaryLinkUrl
        }
        uniqueStringKey
        salary
        id
        position
      }
    }
  }
}`;

export const graphqlToFetchAllProjectData = `query FindManyProjects($filter: ProjectFilterInput, $orderBy: [ProjectOrderByInput], $lastCursor: String, $limit: Int) {
  projects(
    filter: $filter
    orderBy: $orderBy
    first: $limit
    after: $lastCursor
  ) {
    edges {
      node {
        __typename
        id
        name
        company {
          id
          name
          domainName
        }
        companyName
        jobLocation
        searchName
        createdAt
        updatedAt
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;

export const FindOneProject = `
  query FindOneProject($objectRecordId: UUID!) {
    project(filter: {id: {eq: $objectRecordId}}) {
        updatedAt
        isActive
        recruiterId
        arxenaSiteId
        createdAt
        searchName
        reportsTo
        reportees
        yearsOfExperience
        salaryBracket
        companyDetails
        talentConsiderations
        specificCriteria
        description
        name
        jobLocation
        companyId
        position
        id
        chatFlowOrder
        chatQuestions
        prompts
        outreachConfig
    }
  }
  `;

export const graphqlQueryToFindSMS = `
query FindManySMS($filter: SMSFilterInput, $orderBy: [SMSOrderByInput], $lastCursor: String, $limit: Int) {
    smsMessages(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
        edges {
            node {
                id
                personId
                messageType
                message
                timestamp
            }
            cursor
        }
        pageInfo {
            hasNextPage
            startCursor
            endCursor
        }
        totalCount
    }
}`;

export const graphQlToFetchChatMessages = `query FindManyChatMessages($filter: ChatMessageFilterInput, $orderBy: [ChatMessageOrderByInput], $lastCursor: String, $limit: Int) {
  chatMessages(
    filter: $filter
    orderBy: $orderBy
    first: $limit
    after: $lastCursor
  ) {
    edges {
      node {
        __typename
        message
        name
        typeOfMessage
        candidateId
        personId
        updatedAt
        position
        whatsappDeliveryStatus
        deliveryFailureReason
        externalMessageId
        phoneFrom
        createdAt
        audioFilePath
        id
        recruiterId
        messageObj
        phoneTo
        projectId
        whatsappProvider
        candidate {
          name
          id
          createdAt
          updatedAt
          source
          campaign
          candidateFlags
          chatCount
          remarks
          candidateFlags
        }

      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}
`;

export const graphqlQueryToGetCurrentUser = `query GetCurrentUser {
  currentUser {
    ...UserQueryFragment
    __typename
  }
  }

fragment UserQueryFragment on User {
  id
  firstName
  lastName
  canImpersonate
  supportUserHash
  analyticsTinybirdJwts {
    getWebhookAnalytics
    getPageviewsAnalytics
    getUsersAnalytics
    getServerlessFunctionDuration
    getServerlessFunctionSuccessRate
    getServerlessFunctionErrorCount
    __typename
  }
  onboardingStatus
  workspaceMember {
    ...WorkspaceMemberQueryFragment
    __typename
  }
  workspaceMembers {
    ...WorkspaceMemberQueryFragment
    __typename
  }
  currentUserWorkspace {
    settingsPermissions
    objectRecordsPermissions
    __typename
  }
  currentWorkspace {
    id
    displayName
    logo
    inviteHash
    allowImpersonation
    activationStatus
    isPublicInviteLinkEnabled
    isGoogleAuthEnabled
    isMicrosoftAuthEnabled
    isPasswordAuthEnabled
    subdomain
    hasValidEnterpriseKey
    customDomain
    workspaceUrls {
      subdomainUrl
      customUrl
      __typename
    }
    featureFlags {
      id
      key
      value
      workspaceId
      __typename
    }
    metadataVersion
    currentBillingSubscription {
      id
      status
      interval
      __typename
    }
    billingSubscriptions {
      id
      status
      __typename
    }
    workspaceMembersCount
    companyName
    companyDomain
    industry
    summary
    employeeRange
    hq
    icpSpec
    __typename
  }
  workspaces {
    workspace {
      id
      logo
      displayName
      subdomain
      customDomain
      workspaceUrls {
        subdomainUrl
        customUrl
        __typename
      }
      __typename
    }
    __typename
  }
  userVars
  __typename
  }

fragment WorkspaceMemberQueryFragment on WorkspaceMember {
  id
  name {
    firstName
    lastName
    __typename
  }
  colorScheme
  locale
  userEmail
  timeZone
  dateFormat
  timeFormat
  __typename
  }`;

export const graphqlQueryToFindOneWorkspaceMember = `
query FindOneWorkspaceMember($objectRecordId: UUID!) {
  workspaceMember(filter: {id: {eq: $objectRecordId}}) {
    __typename

    connectedAccounts {
      edges {
        node {
          __typename
          createdAt
          updatedAt
          accountOwnerId
          id
          accessToken
          lastSyncHistoryId
          handle
          refreshToken
          provider
          authFailedAt
        }
        __typename
      }
      __typename
    }
  }
}
`;

export const queryByvideoInterview = `query FindOneVideoInterview($objectRecordId: UUID!) {
  videoInterview(filter: {id: {eq: $objectRecordId}}) {
    attachments {
      edges {
        node {
          id
          name
          fullPath
          fileCategory
          file {
            fileId
            label
            extension
            url
          }
          createdBy {
            workspaceMemberId
            name
            source
          }
          targetProjectId
          targetCandidateId
          targetPersonId
          targetCompanyId
          targetOpportunityId
          targetVideoInterviewId
          targetVideoInterviewResponseId
          targetChatMessageId
          targetCandidateFieldId
          targetCandidateFieldValueId
          updatedAt
          createdAt
        }
      }
    }
    id
    videoInterviewTemplateId
    interviewReviewLink {
      primaryLinkLabel
      primaryLinkUrl
    }
    candidate {
      __typename
      id
      name
      position
      candidateFlags
      peopleId
      candidateFlags
      remarks
      messagingChannel
      chatCount
      source
      campaign
      jobSpecificFields
      projectId
      createdAt
      updatedAt
      candidateFlags
      messagingChannel
      candConversationStatus
      candidateFlags
      whatsappProvider
      project {
        name
        id
        recruiterId
        company {
          name
        }
      }
      people {
        id
        name {
          firstName
          lastName
        }
        locationName
        jobCompanyName
        jobTitle
        emails {
          primaryEmail
        }
        phones {
          primaryPhoneNumber
          primaryPhoneCallingCode
          primaryPhoneCountryCode
        }
        linkedinLink {
          primaryLinkUrl
          primaryLinkLabel
          secondaryLinks
        }
        linkedinProfileId
        displayPicture {
          primaryLinkUrl
        }
        avatarUrl
        hiringNaukriUrl {
          primaryLinkUrl
        }
        resdexNaukriUrl {
          primaryLinkUrl
        }
        uniqueStringKey
      }
    }
    videoInterviewResponse {
      edges {
        node {
          videoInterviewId
          createdAt
          timeLimitAdherence
          name
          feedback
          candidateId
          projectId
          position
          personId
          updatedAt
          timer
          id
          transcript
          completedResponse
          videoInterviewQuestionId
          startedResponding
          attachments {
            edges {
              node {
                id
                fileCategory
                fullPath
                file {
                  fileId
                  label
                  extension
                  url
                }
                name
              }
            }
          }
        }
      }
    }
    candidateId
    position
    videoInterviewTemplate {
      projectId
      id
      name
      updatedAt
      instructions
      createdAt
      videoInterviewModelId
      position
      introduction
      videoInterviewQuestions {
        edges {
            node {
            id
            questionValue
            timeLimit
            }
          }
        }
    }
    interviewStarted
    name
    updatedAt
    interviewLink {
      primaryLinkLabel
      primaryLinkUrl
    }
    interviewCompleted
    createdAt
  }
  }
  `;

// export const graphqlToFetchAllCandidateData = `
//   query FindManyCandidates($lastCursor: String, $limit: Int, $filter: CandidateFilterInput) {
//     candidates(after: $lastCursor, first: $limit, filter: $filter) {
//       pageInfo {
//         hasNextPage
//         startCursor
//         endCursor
//       }
//       edges {
//         cursor
//         node {
//           id
//           name
//           updatedAt
//           createdAt
//           status
//           whatsappProvider
//           phoneNumber{
//             primaryPhoneNumber
//           }
//           email{
//             primaryEmail
//           }
//           candConversationStatus
//           peopleId
//           startVideoInterviewChat
//           source
//           campaign
//           remarks
//           messagingChannel
//           attachments {
//             edges {
//               node {
//                 authorId
//                 createdAt
//                 fullPath
//                 id
//               }
//             }
//           }
//           clientInterview {
//             edges{
//               node{
//                 id
//                 name
//                 projectId
//                 createdAt
//                 updatedAt
//                 clientInterviewCompleted
//                 candidateId
//               }
//             }
//           }
//           lastEngagementChatControl
//           startVideoInterviewChat
//           startMeetingSchedulingChat
//           stopChat
//
//           hiringNaukriUrl{
//             primaryLinkUrl
//             primaryLinkLabel
//           }
//           resdexNaukriUrl{
//             primaryLinkUrl
//             primaryLinkLabel
//           }
//           linkedinUrl {
//             primaryLinkUrl
//             primaryLinkLabel
//           }
//         videoInterviewResponse {
//           edges {
//             node {
//               id
//               transcript
//               videoInterviewQuestionId
//               attachments {
//                 edges {
//                   node {
//                     id
//                     type
//                     fullPath
//                     name
//                   }
//                 }
//               }
//             }
//           }
//         }
//         videoInterview{
//             edges{
//                 node{
//                 id
//                 interviewLink{
//                   primaryLinkUrl
//                 }
//                 createdAt
//                 updatedAt
//                 interviewStarted
//                 interviewCompleted
//                 videoInterviewTemplate {
//                 id
//                 name
//                 videoInterviewQuestions {
//                 edges {
//                     node {
//                       id
//                       questionValue
//                       timeLimit
//                     }
//                   }
//                 }
//               }
//             }
//           }
//         }
//         candidateFieldValues {
//             edges{
//               node{
//                   id
//                   name
//                   candidateFields {
//                       name
//                       id
//                   }
//               }
//             }
//           }
//           people {
//             id
//             name {
//               firstName
//               lastName
//             }
//             linkedinLink {
//               primaryLinkLabel
//               primaryLinkUrl
//               secondaryLinks
//             }
//             phones {
//                 primaryPhoneNumber
//             }
//             emails {
//                 primaryEmail
//             }
//
//
//             phoneCall {
//                 edges {
//                     node {
//                         name
//                         id
//                         transcript
//                         attachments {
//                             edges {
//                                 node{
//                                     name
//                                     id
//                                     fullPath
//                                 }
//                             }
//                         }
//                     }
//                 }
//             }
//           }
//           startChat
//           remarks
//           chatCount
//           startChatCompleted
//           startMeetingSchedulingChat
//           startMeetingSchedulingChatCompleted
//           startVideoInterviewChat
//           startVideoInterviewChatCompleted
//           chatMessages {
//             edges {
//               node {
//                 updatedAt
//                 messageObj
//                 createdAt
//                 whatsappDeliveryStatus
//                 id
//                 name
//                 recruiterId
//                 message
//                 candidateId
//                 projectId
//                 position
//                 phoneTo
//                 phoneFrom
//               }
//             }
//           }
//           project {
//             id
//             name
//             jobLocation
//             isActive
//             googleSheetId
//             recruiterId
//             companyDetails
//             chatFlowOrder
//             pathPosition
//             createdAt
//             updatedAt
//             interviewSchedule {
//               edges {
//                   node {
//                       id
//                       name
//                       createdAt
//                       slotsAvailable
//                       meetingType
//                   }
//                 }
//               }
//             company {
//               name
//               id
//               domainName {
//                 primaryLinkUrl
//               }
//               descriptionOneliner
//             }
//           }
//         }
//       }
//     }
//   }`;

export const graphqlToFetchAllCandidateData = `
  query FindManyCandidates($lastCursor: String, $limit: Int, $filter: CandidateFilterInput) {
    candidates(after: $lastCursor, first: $limit, filter: $filter) {
      pageInfo {
        hasNextPage
        startCursor
        endCursor
      }
      edges {
        cursor
        node {
          id
          name
          updatedAt
          createdAt
          whatsappProvider
          candConversationStatus
          peopleId
          projectId
          candidateFlags
          source
          campaign
          remarks
          messagingChannel
          candidateFlags
          attachments {
            edges {
              node {
                createdBy {
                  workspaceMemberId
                  name
                  source
                }
                createdAt
                fullPath
                file {
                  fileId
                  label
                  extension
                  url
                }
                id
                name
                fileCategory
              }
            }
          }
          otherFields
          people {
            id
            name {
              firstName
              lastName
            }
            locationName
            jobCompanyName
            jobTitle
            emails {
              primaryEmail
            }
            phones {
              primaryPhoneNumber
              primaryPhoneCallingCode
              primaryPhoneCountryCode
              additionalPhones
            }
            linkedinLink {
              primaryLinkUrl
              primaryLinkLabel
              secondaryLinks
            }
            linkedinProfileId
            displayPicture {
              primaryLinkUrl
            }
            avatarUrl
            hiringNaukriUrl {
              primaryLinkUrl
            }
            resdexNaukriUrl {
              primaryLinkUrl
            }
            uniqueStringKey
          }
          candidateFlags
          remarks
          chatCount
          candidateFlags
          chatMessages {
            edges {
              node {
                updatedAt
                createdAt
                whatsappDeliveryStatus
                id
                name
                recruiterId
                message
                candidateId
                personId
                typeOfMessage
                projectId
                position
                phoneTo
                phoneFrom
              }
            }
          }
          project {
            id
            name
            jobLocation
            isActive
            googleSheetId
            recruiterId
            company {
              id
              name
            }
            createdBy {
              source
              workspaceMemberId
              name
            }
            companyDetails
            specificCriteria
            talentConsiderations
            outreachConfig
            chatFlowOrder
            chatQuestions
            engagementProcessingDelayMinutes
            startChatSpreadMinutesPerMessage
            startChatMaxSpreadMinutes
            whatsappOutboundMessagesPerMinute
            pathPosition
            createdAt
            updatedAt
          }
        }
      }
    }
  }`;

export const graphqlToFetchAllCandidateDataWithFieldValues = `
  query FindManyCandidates($lastCursor: String, $limit: Int, $filter: CandidateFilterInput) {
    candidates(after: $lastCursor, first: $limit, filter: $filter) {
      pageInfo {
        hasNextPage
        startCursor
        endCursor
      }
      edges {
        cursor
        node {
          id
          name
          updatedAt
          createdAt
          whatsappProvider
          candConversationStatus
          peopleId
          candidateFlags
          source
          campaign
          projectId
          remarks
          messagingChannel
          outreachSequenceStage
          outreachConversationStage
          pendingChannel
          linkedinFollowUpCount
          outreachAnalytics
          experimentVariant
          candidateFlags
          attachments {
            edges {
              node {
                createdBy {
                  workspaceMemberId
                  name
                  source
                }
                createdAt
                fullPath
                file {
                  fileId
                  label
                  extension
                  url
                }
                id
                name
                fileCategory
              }
            }
          }
          otherFields
          jobSpecificFields
          outreachProspectEnrichment
          people {
            id
            uniqueStringKey
            name {
              firstName
              lastName
            }
            locationName
            jobTitle
            jobCompanyName
            emails {
              primaryEmail
              additionalEmails
            }
            phones {
              primaryPhoneNumber
              primaryPhoneCallingCode
              primaryPhoneCountryCode
              additionalPhones
            }
            linkedinLink {
              primaryLinkUrl
              primaryLinkLabel
            }
            linkedinProfile
            linkedinPosts
            linkedinProfileId
            displayPicture {
              primaryLinkUrl
            }
            hiringNaukriUrl {
              primaryLinkUrl
            }
            resdexNaukriUrl {
              primaryLinkUrl
            }
          }
          chatMessages {
            edges {
              node {
                updatedAt
                createdAt
                whatsappDeliveryStatus
                id
                name
                recruiterId
                message
                candidateId
                personId
                typeOfMessage
                projectId
                position
                phoneTo
                phoneFrom
              }
            }
          }
          candidateFlags
          remarks
          chatCount
          candidateFlags
        }
      }
    }
  }`;

export const graphqlToFetchAllCandidateDataForTable = `
  query FindManyCandidates($lastCursor: String, $limit: Int, $filter: CandidateFilterInput) {
    candidates(after: $lastCursor, first: $limit, filter: $filter) {
      pageInfo {
        hasNextPage
        startCursor
        endCursor
      }
      edges {
        cursor
        node {
          id
          name
          updatedAt
          createdAt
          rejectionReason
          whatsappProvider
          candConversationStatus
          peopleId
          candidateFlags
          source
          campaign
          projectId
          remarks
          messagingChannel
          candidateFlags
          attachments {
            edges {
              node {
                createdBy {
                  workspaceMemberId
                  name
                  source
                }
                createdAt
                fullPath
                file {
                  fileId
                  label
                  extension
                  url
                }
                id
                name
                fileCategory
              }
            }
          }
          otherFields
          people {
            id
            name {
              firstName
              lastName
            }
            locationName
            jobCompanyName
            jobTitle
            emails {
              primaryEmail
            }
            phones {
              primaryPhoneNumber
              primaryPhoneCallingCode
              primaryPhoneCountryCode
            }
            linkedinLink {
              primaryLinkUrl
              primaryLinkLabel
            }
            linkedinProfileId
            displayPicture {
              primaryLinkUrl
            }
            avatarUrl
            hiringNaukriUrl {
              primaryLinkUrl
            }
            resdexNaukriUrl {
              primaryLinkUrl
            }
            uniqueStringKey
          }
          candidateFlags
          remarks
          chatCount
          candidateFlags
        }
      }
    }
  }`;
export const findManyPhoneCalls = `
  query FindManyPhoneCalls($filter: PhoneCallFilterInput, $orderBy: [PhoneCallOrderByInput], $lastCursor: String, $limit: Int) {
      phoneCalls(
          filter: $filter
          orderBy: $orderBy
          first: $limit
          after: $lastCursor
      ) {
          edges {
              node {
                  callType
                  id
                  personId
                  transcript
                  name
                  position
                  timestamp
                  duration
                  attachments{
                      edges{
                          node{
                              name
                              id
                              fullPath
                              file {
                                fileId
                                label
                                extension
                                url
                              }
                          }
                      }
                  }

                  createdAt
                  updatedAt
                  }
              cursor
          }
          pageInfo {
              hasNextPage
              startCursor
              endCursor
          }
          totalCount
      }
  }
  `;

export const findManyShortlistsquery = `query FindManyShortlists($filter: ShortlistFilterInput, $orderBy: [ShortlistOrderByInput], $lastCursor: String, $limit: Int) {
  shortlists(
    filter: $filter
    orderBy: $orderBy
    first: $limit
    after: $lastCursor
  ) {
    edges {
      node {
        __typename
        cvSents {
          __typename
          position
          projectId
          id
          createdAt
          candidateId
          name
          updatedAt
        }
        id
        candidateId
        projectId
        yearsOfExperience
        reasonForLeaving
        position
        age
        universityCollege
        currentLocation
        educationalQualifications
        currentJobTitle
        name
        expectedSalary
        candidate{
          id
          name
          updatedAt
          createdAt
          whatsappProvider
          remarks
        }
        createdAt
        currentCompany
        noticePeriod
        fullName
        functionsReportingTo
        currentRoleDescription
        reportsTo
        currentSalary
      }
    }
  }
}
`;

export const findOneCandidate = `query FindOneCandidate($objectRecordId: UUID!) {
candidate(filter: {id: {eq: $objectRecordId}}) {
  whatsappProvider
  people {
    id
    name {
      firstName
      lastName
    }
    locationName
    jobCompanyName
    jobTitle
    emails {
      primaryEmail
    }
    phones {
      primaryPhoneNumber
      primaryPhoneCallingCode
      primaryPhoneCountryCode
    }
    linkedinLink {
      primaryLinkUrl
      primaryLinkLabel
      secondaryLinks
    }
    linkedinProfileId
    displayPicture {
      primaryLinkUrl
    }
    avatarUrl
    hiringNaukriUrl {
      primaryLinkUrl
    }
    resdexNaukriUrl {
      primaryLinkUrl
    }
    uniqueStringKey
    companyId
    }
    candidateFlags
    messagingChannel
    updatedAt
    candidateFlags
    remarks
    candidateFlags
    chatCount
    candidateFlags
  }
}
`;

export const findOnePersonQuery = `
  query FindOnePerson($objectRecordId: UUID!) {
    person(filter: { id: { eq: $objectRecordId } }) {
      id
      createdAt
      name {
        firstName
        lastName
      }
      updatedAt
      companyId
    }
  }
`;

export const graphqlQueryToFindManyPeopleEngagedCandidatesOlderSchema = `query FindManyPeople($filter: PersonFilterInput, $orderBy: [PersonOrderByInput], $lastCursor: String, $limit: Int) {
  people(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      cursor
      node {
        candidates {
            edges{
                node{
                    id
                    name
                    updatedAt
                    whatsappProvider
                    candidateFlags
                    candConversationStatus
                    projectId
                    project {
                       name
                       id
                       isActive
                       jobLocation
                       recruiterId

                       companies{
                        name
                        id
                        domainName
                        descriptionOneliner
                      }
                    }
                    candidateFlags
                    chatCount
                    candidateFlags
                    candidateFlags
                }
            }
        }
        phone
        name {
          firstName
          lastName
        }
        salary
        id
        position
      }
    }
  }
}`;

export const getExistingRelationsQuery = `query GetExistingRelations($objectMetadataId: UUID!) {
  relations(filter: {
    or: [
      { fromObjectMetadataId: { eq: $objectMetadataId } },
      { toObjectMetadataId: { eq: $objectMetadataId } }
    ]
  }) {
    edges {
      node {
        fromObjectMetadataId
        toObjectMetadataId
      }
    }
  }
}
`;

export const findManyViewsQuery = `
query FindManyViews($filter: ViewFilterInput, $orderBy: [ViewOrderByInput], $lastCursor: String, $limit: Int) {
  views(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        __typename
        createdAt
        icon
        id
        isCompact
        kanbanAggregateOperation
        kanbanAggregateOperationFieldMetadataId
        kanbanFieldMetadataId
        key
        name
        objectMetadataId
        position
        type
        updatedAt
        viewFields {
          edges {
            node {
              __typename
              aggregateOperation
              createdAt
              deletedAt
              fieldMetadataId
              id
              isVisible
              position
              size
              updatedAt
              viewId
            }
          }
        }
      }
      cursor
    }
    pageInfo {
      hasNextPage
      hasPreviousPage
      startCursor
      endCursor
    }
    totalCount
  }
}
`;

// export const FindOneProject = `
//   query FindOneProject($objectRecordId: UUID!) {
//     project(filter: {id: {eq: $objectRecordId}}) {
//         updatedAt
//         isActive
//         recruiterId
//         arxenaSiteId
//         createdAt
//         searchName
//         reportsTo
//         reportees
//         yearsOfExperience
//         salaryBracket
//         companyDetails
//         talentConsiderations
//         specificCriteria
//         description
//         name
//         jobLocation
//         companyId
//         position
//         id

//     }
//   }
//   `;

export const graphqlQueryToFindClientContacts = `query FindManyClientContacts($filter: ClientContactFilterInput, $orderBy: [ClientContactOrderByInput], $lastCursor: String, $limit: Int) {
  clientContacts(filter: $filter, orderBy: $orderBy, first: $limit, after: $lastCursor) {
    edges {
      node {
        id
        name
        personId
        clientRole
        userId
        workspaceMemberId
        otherFields
        companyId
        projectId
        person {
          id
          name {
            firstName
            lastName
          }
          phones {
            primaryPhoneNumber
            primaryPhoneCallingCode
            primaryPhoneCountryCode
          }
          emails {
            primaryEmail
          }
        }
        company {
          id
          name
        }
        project {
          id
          name
        }
        createdAt
        updatedAt
      }
      cursor
      __typename
    }
    pageInfo {
      hasNextPage
      startCursor
      endCursor
      __typename
    }
    totalCount
    __typename
  }
}`;
