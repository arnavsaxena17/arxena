import {
  CandidateNode,
  CandidatesEdge,
  ChatControlsObjType,
  ChatHistoryItem,
  chatMessageType,
  emptyCandidateProfileObj,
  FindOneProject,
  graphqlQueryToFindManyPeople,
  graphqlQueryToFindVideoInterviewTemplatesByProjectId,
  graphqlToFetchAllCandidateData,
  graphQlToFetchChatMessages,
  graphqlToFindManyProjects,
  isCandidateFlagTrue,
  Project,
  MessageNode,
  PageInfo,
  PersonEdge,
  PersonNode,
  questionTextToKey,
  whatappUpdateMessageObjType,
  ChatMessagesEdge,
} from 'twenty-shared';
import { v4 as uuidv4 } from 'uuid';

import {
  assignChatMessagesToCandidates,
  chunkStrings,
  type CandidateChatHydrationTarget,
} from 'src/engine/core-modules/arx-chat/utils/assign-chat-messages-to-candidates.util';
import { expandChatTranscriptRows } from 'src/engine/core-modules/arx-chat/utils/expand-chat-transcript-turns.util';
import {
  MessagingChannel,
  messagingChannelEquals,
  toMessagingChannelTransportKey,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { normalizeLinkedInUrl } from 'src/engine/core-modules/candidate-sourcing/utils/linkedin-url.utils';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { WorkspaceMemberArxService } from '../workspace-member-arx.service';

export class FilterCandidates {
  private static readonly CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache TTL

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
  ) {}
  async getCandidateDetailsById(candidateId: string, apiToken: string) {
    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlToFetchAllCandidateData,
      { filter: { id: { eq: candidateId } } },
      apiToken,
    );
    const candidateNode = response?.data?.data?.candidates?.edges[0]
      ?.node as CandidateNode;
    return candidateNode;
  }
  async updateChatHistoryObjCreateChatMessageObj(
    wamId: string,
    candidate: CandidateNode,
    chatHistory: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    apiToken: string,
  ): Promise<whatappUpdateMessageObjType> {
    const candidateJob: Project = candidate?.project as Project;
    const workspaceMember = await new WorkspaceMemberArxService(
      this.staticGraphQLService,
    ).getByProject(candidateJob, apiToken);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    let phoneNumberTo: string = '';

    if (
      messagingChannelEquals(
        candidate?.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      phoneNumberTo = candidate?.people?.linkedinLink?.primaryLinkUrl ?? '';
    } else if (candidate?.people?.phones?.primaryPhoneNumber) {
      phoneNumberTo =
        candidate.people.phones.primaryPhoneNumber.length == 10
          ? '91' + candidate.people.phones.primaryPhoneNumber
          : candidate.people.phones.primaryPhoneNumber;
    } else {
      console.warn('No phone number found for candidate, using empty string');
    }

    let phoneNumberFrom: string;
    if (
      messagingChannelEquals(
        candidate?.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      phoneNumberFrom = workspaceMember.linkedinUrl || '';
    } else {
      phoneNumberFrom = workspaceMember.phoneNumber || '';
    }

    console.log(
      'This is the candiadte node messaging Channel:',
      candidate?.messagingChannel,
    );
    console.log(
      'This is the candiadte node whatsapp provider:',
      candidate?.whatsappProvider,
    );
    console.log('This is the candiadte externalMessageId:', wamId);
    const updatedChatHistoryObj: whatappUpdateMessageObjType = {
      id: uuidv4(),
      messageObj: chatHistory,
      candidateProfile: candidate,
      candidateFirstName: candidate.name,
      phoneNumberFrom: phoneNumberFrom,
      phoneNumberTo: phoneNumberTo,
      lastEngagementChatControl: chatControl.chatControlType,
      messages: chatHistory.slice(-1),
      messageType: 'botMessage',
      whatsappDeliveryStatus: 'created',
      externalMessageId: wamId,
      whatsappMessageType: '',
      typeOfMessage:
        toMessagingChannelTransportKey(candidate?.messagingChannel) ||
        process.env.DEFAULT_WHATSAPP_CLIENT ||
        'whatsapp-unipile',
    };

    return updatedChatHistoryObj;
  }

  async updateMostRecentMessagesBasedOnNewSystemPrompt(
    mostRecentMessageArr: ChatHistoryItem[],
    newSystemPrompt: string,
  ): Promise<ChatHistoryItem[]> {
    // If the first message is already a system prompt, just update its content
    if (
      mostRecentMessageArr.length > 0 &&
      mostRecentMessageArr[0].role === 'system'
    ) {
      mostRecentMessageArr[0] = { role: 'system', content: newSystemPrompt };
      return mostRecentMessageArr;
    }

    // Otherwise, replace the first message with the system prompt
    mostRecentMessageArr[0] = { role: 'system', content: newSystemPrompt };
    return mostRecentMessageArr;
  }

  async fetchJobById(
    projectId: string,
    apiToken: string,
  ): Promise<Project | null> {
    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlToFindManyProjects,
      { filter: { id: { eq: projectId } } },
      apiToken,
    );
    return response?.data?.data?.projects as Project | null;
  }

  getMostRecentMessageFromMessagesList(messagesList: MessageNode[]) {
    let mostRecentMessageArr: ChatHistoryItem[] = [];

    if (messagesList) {
      messagesList.sort(
        (a, b) =>
          new Date(b?.createdAt).getTime() - new Date(a?.createdAt).getTime(),
      );
      // A row's messageObj is normally the chat history array, but a
      // non-chat row (e.g. a recorded email/calendar event) can be the most
      // recent one; fall back to the newest row that actually holds history.
      const withHistory = messagesList.find((message) =>
        Array.isArray(message?.messageObj),
      );
      mostRecentMessageArr = withHistory?.messageObj ?? [];
    }

    return (
      mostRecentMessageArr?.filter((message) => 'content' in message) || []
    );
  }

  async getProjectIdsFromCandidateIds(
    candidateIds: string[],
    apiToken: string,
  ): Promise<string[]> {
    console.log('Getting job ids from candidate ids:', candidateIds);

    return Promise.all(
      candidateIds.map((candidateId) =>
        this.fetchCandidateByCandidateId(candidateId, apiToken).then(
          (candidate) => candidate?.project?.id,
        ),
      ),
    );
  }

  async fetchCandidateByCandidateId(
    candidateId: string,
    apiToken: string,
  ): Promise<CandidateNode> {
    try {
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        { filter: { id: { eq: candidateId } } },
        apiToken,
      );
      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidatesEdge[];
            pageInfo: PageInfo;
          }
        | undefined;
      const candidateObj = candidates?.edges[0]?.node;

      return candidateObj as CandidateNode;
    } catch (error) {
      console.log('Error in fetching candidate by candidate ID:', error);

      return emptyCandidateProfileObj;
    }
  }

  async fetchAllPeopleByPeopleIds(
    peopleIds: string[],
    apiToken: string,
  ): Promise<PersonNode[]> {
    let allPeople: PersonNode[] = [];
    let lastCursor: string | null = null;
    let hasMoreResults = true;
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    if (peopleIds.length > 0) {
      let hasNextPage = true;
      while (hasNextPage) {
        const response = await this.staticGraphQLService.executeGraphQL(
          graphqlQueryToFindManyPeople,
          { filter: { id: { in: peopleIds } }, limit: 400, lastCursor },
          apiToken,
        );
        const people = response?.data?.data?.people as
          | {
              edges: PersonEdge[];
              pageInfo: PageInfo;
            }
          | undefined;
        const edges = people?.edges;

        if (!edges || edges?.length === 0) {
          hasNextPage = false;
          break;
        }

        allPeople = allPeople.concat(edges.map((edge: any) => edge?.node));
        lastCursor = people?.pageInfo?.endCursor;
        // lastCursor = edges[edges.length - 1].lastCursor;
        hasNextPage = people?.pageInfo?.hasNextPage || false;
      }
      console.log(
        'Number of people fetched in fetchAllPeopleBy CandidatePeopleIds:',
        allPeople?.length,
      );
    }

    return allPeople;
  }

  async fetchAllChatMessages(
    candidateId: string,
    apiToken: string,
    personId?: string,
  ): Promise<MessageNode[]> {
    const lookup = await this.resolveChatMessagesLookupIds(
      candidateId,
      personId,
      apiToken,
    );

    if (lookup.candidateIds.length === 0 && lookup.personIds.length === 0) {
      return [];
    }

    let allChatMessages: MessageNode[] = [];

    if (lookup.candidateIds.length > 0) {
      try {
        allChatMessages = await this.paginateChatMessages(
          { candidateId: { in: lookup.candidateIds } },
          apiToken,
        );
      } catch (error) {
        console.warn('chatMessages candidateId lookup failed:', error);
      }
    }

    if (lookup.personIds.length > 0) {
      try {
        const byPerson = await this.paginateChatMessages(
          { personId: { in: lookup.personIds } },
          apiToken,
        );
        allChatMessages = [...allChatMessages, ...byPerson];
      } catch (error) {
        console.warn('chatMessages personId lookup failed:', error);
      }
    }

    const deduped = this.dedupeChatMessagesById(allChatMessages);

    console.log(
      `Completed fetching chat messages for candidate: ${candidateId}, person: ${personId ?? ''}, total messages: ${deduped.length}`,
    );

    return expandChatTranscriptRows(deduped);
  }

  async hydrateChatMessagesForCandidates(
    candidates: CandidateChatHydrationTarget[],
    apiToken: string,
  ): Promise<void> {
    if (candidates.length === 0) {
      return;
    }

    const candidateIds = [
      ...new Set(
        candidates
          .map((candidate) => candidate.id)
          .filter((candidateId): candidateId is string => Boolean(candidateId)),
      ),
    ];
    const peopleIds = [
      ...new Set(
        candidates
          .map((candidate) => candidate.peopleId)
          .filter(
            (peopleId): peopleId is string =>
              typeof peopleId === 'string' && peopleId.length > 0,
          ),
      ),
    ];

    const messages: MessageNode[] = [];

    for (const candidateIdChunk of chunkStrings(candidateIds, 100)) {
      try {
        const page = await this.paginateChatMessages(
          { candidateId: { in: candidateIdChunk } },
          apiToken,
        );
        messages.push(...page);
      } catch (error) {
        console.warn('chatMessages candidateId batch lookup failed:', error);
      }
    }

    for (const personIdChunk of chunkStrings(peopleIds, 100)) {
      try {
        const page = await this.paginateChatMessages(
          { personId: { in: personIdChunk } },
          apiToken,
        );
        messages.push(...page);
      } catch (error) {
        console.warn('chatMessages personId batch lookup failed:', error);
      }
    }

    const deduped = this.dedupeChatMessagesById(messages);

    // Keep nested GraphQL chatMessages when the batch lookup returned nothing
    if (deduped.length === 0) {
      return;
    }

    assignChatMessagesToCandidates(candidates, deduped);
  }

  private async resolveChatMessagesLookupIds(
    candidateId: string | undefined,
    personId: string | undefined,
    apiToken: string,
  ): Promise<{ candidateIds: string[]; personIds: string[] }> {
    const candidateIds = new Set<string>();
    const personIds = new Set<string>();
    const trimmedPersonId = typeof personId === 'string' ? personId.trim() : '';
    const trimmedCandidateId =
      typeof candidateId === 'string' ? candidateId.trim() : '';
    const explicitPersonId = trimmedPersonId.length > 0;

    if (explicitPersonId) {
      personIds.add(trimmedPersonId);
    }

    if (trimmedCandidateId.length > 0) {
      candidateIds.add(trimmedCandidateId);
    }

    let candidateLookupFailed = false;

    if (trimmedCandidateId.length > 0 && !explicitPersonId) {
      try {
        const candidate = await this.getCandidateDetailsById(
          trimmedCandidateId,
          apiToken,
        );

        if (candidate?.id) {
          candidateIds.add(candidate.id);
          if (typeof candidate.peopleId === 'string' && candidate.peopleId) {
            personIds.add(candidate.peopleId);
          }
        } else {
          candidateLookupFailed = true;
          personIds.add(trimmedCandidateId);
        }
      } catch {
        candidateLookupFailed = true;
        personIds.add(trimmedCandidateId);
      }
    }

    const shouldResolveCandidatesFromPerson =
      explicitPersonId || candidateLookupFailed;

    if (shouldResolveCandidatesFromPerson) {
      for (const resolvedPersonId of [...personIds]) {
        try {
          const response = await this.staticGraphQLService.executeGraphQL(
            graphqlToFetchAllCandidateData,
            {
              filter: { peopleId: { eq: resolvedPersonId } },
              limit: 50,
            },
            apiToken,
          );
          const edges = (response?.data?.data?.candidates?.edges ??
            []) as Array<{
            node?: { id?: string; peopleId?: string };
          }>;

          for (const edge of edges) {
            if (typeof edge?.node?.id === 'string' && edge.node.id) {
              candidateIds.add(edge.node.id);
            }
            if (
              typeof edge?.node?.peopleId === 'string' &&
              edge.node.peopleId
            ) {
              personIds.add(edge.node.peopleId);
            }
          }
        } catch (error) {
          console.warn(
            `Failed resolving candidates for person ${resolvedPersonId}:`,
            error,
          );
        }
      }
    }

    return {
      candidateIds: [...candidateIds],
      personIds: [...personIds],
    };
  }

  private async paginateChatMessages(
    filter: Record<string, unknown>,
    apiToken: string,
  ): Promise<MessageNode[]> {
    let allChatMessages: MessageNode[] = [];
    let lastCursor: string | null = null;
    let hasNextPage = true;
    let pageCount = 0;
    const maxPages = 50;
    const processedCursors = new Set<string>();

    while (hasNextPage && pageCount < maxPages) {
      try {
        if (lastCursor && processedCursors.has(lastCursor)) {
          console.warn(
            `Detected infinite loop with cursor: ${lastCursor}. Breaking pagination.`,
          );
          break;
        }

        if (lastCursor) {
          processedCursors.add(lastCursor);
        }

        const response = await this.staticGraphQLService.executeGraphQL(
          graphQlToFetchChatMessages,
          {
            limit: 400,
            lastCursor: lastCursor,
            filter,
            orderBy: [{ position: 'DescNullsFirst' }],
          },
          apiToken,
        );

        const chatMessages = response?.data?.data?.chatMessages as
          | {
              edges: ChatMessagesEdge[];
              pageInfo: PageInfo;
            }
          | undefined;

        if (!chatMessages || chatMessages.edges.length === 0) {
          break;
        }

        allChatMessages = allChatMessages.concat(
          chatMessages.edges.map((edge) => edge.node),
        );

        if (!chatMessages.pageInfo) {
          break;
        }

        const newCursor = chatMessages.pageInfo.endCursor;
        const newHasNextPage = chatMessages.pageInfo.hasNextPage;

        if (newCursor === lastCursor) {
          break;
        }

        lastCursor = newCursor;
        hasNextPage = newHasNextPage;
        pageCount++;
      } catch (error) {
        if (pageCount === 0) {
          throw error;
        }
        console.error('Error fetching chat messages:', error);
        break;
      }
    }

    return allChatMessages;
  }

  private dedupeChatMessagesById(messages: MessageNode[]): MessageNode[] {
    const seen = new Set<string>();
    const deduped: MessageNode[] = [];

    for (const message of messages) {
      const key =
        message.id ||
        `${message.candidateId}:${message.position}:${message.message}`;

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      deduped.push(message);
    }

    return deduped;
  }

  async getInterviewByProjectId(projectId: string, apiToken: string) {
    try {
      console.log('projectId::', projectId);
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlQueryToFindVideoInterviewTemplatesByProjectId,
        {
          filter: { projectId: { in: [projectId] } },
          orderBy: [{ position: 'AscNullsFirst' }],
        },
        apiToken,
      );

      console.log('This is the response data:', response.data);
      console.log('This is the responsedata.data:', response.data.data);
      console.log(
        'This is the videoInterviewTemplates:',
        response?.data?.data?.videoInterviewTemplates as
          | {
              edges: Array<{ node?: unknown }>;
              pageInfo: PageInfo;
            }
          | undefined,
      );
      const videoInterviewTemplates = response?.data?.data
        ?.videoInterviewTemplates as
        | {
            edges: Array<{ node?: unknown }>;
            pageInfo: PageInfo;
          }
        | undefined;
      const interviewObj = videoInterviewTemplates?.edges[0]?.node;

      return interviewObj;
    } catch (error) {
      console.log('Error in fetching interviews:: ', error);
    }
  }
  // Nested people→candidates→chatMessages is rejected by TOO_COMPLEX_QUERY;
  // hydrate messages with a separate root-level chatMessages query instead.
  private async attachChatMessagesToCandidateEdges(
    candidateEdges: CandidatesEdge[],
    apiToken: string,
  ): Promise<void> {
    const edgesWithIds = candidateEdges.filter((edge) => edge?.node?.id);

    await Promise.all(
      edgesWithIds.map(async (edge) => {
        const candidateId = edge.node.id;
        try {
          const response = await this.staticGraphQLService.executeGraphQL(
            graphQlToFetchChatMessages,
            {
              limit: 20,
              filter: { candidateId: { in: [candidateId] } },
              orderBy: [{ createdAt: 'DescNullsFirst' }],
            },
            apiToken,
          );
          const chatMessages = response?.data?.data?.chatMessages as
            | {
                edges: ChatMessagesEdge[];
                pageInfo: PageInfo;
              }
            | undefined;

          if (chatMessages) {
            edge.node.chatMessages = chatMessages;
          }
        } catch (error) {
          console.error(
            `Failed to hydrate chatMessages for candidate ${candidateId}:`,
            error,
          );
        }
      }),
    );
  }

  private async attachChatMessagesToPerson(
    personObj: PersonNode,
    apiToken: string,
  ): Promise<PersonNode> {
    const candidateEdges = personObj?.candidates?.edges || [];

    if (candidateEdges.length === 0) {
      return personObj;
    }

    await this.attachChatMessagesToCandidateEdges(candidateEdges, apiToken);

    return personObj;
  }

  async getPersonDetailsByPhoneNumber(phoneNumber: string, apiToken: string) {
    console.log('Trying to get person details by phone number:', phoneNumber);

    if (!phoneNumber || phoneNumber === '') {
      console.log('Phone number is empty and no candidate found');
      return;
    }
    if (phoneNumber.length > 10 && !phoneNumber.includes('linkedin')) {
      console.log(
        'Phone number is more than 10 digits will slice:',
        phoneNumber,
      );
      phoneNumber = phoneNumber.slice(-10);
    }
    console.log('Phone number to search is :', phoneNumber);

    const graphVariables = phoneNumber.includes('linkedin')
      ? {
          filter: {
            linkedinUrl: {
              primaryLinkUrl: { ilike: '%' + phoneNumber + '%' },
            },
          },
          orderBy: [{ updatedAt: 'DescNullsFirst' }],
          limit: 50,
        }
      : {
          filter: {
            phoneNumber: {
              primaryPhoneNumber: { ilike: '%' + phoneNumber + '%' },
            },
          },
          orderBy: [{ updatedAt: 'DescNullsFirst' }],
          limit: 50,
        };

    try {
      console.log('Going to get person details by phone number via candidates');

      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        graphVariables,
        apiToken,
      );
      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidatesEdge[];
            pageInfo: PageInfo;
          }
        | undefined;
      const candidateEdges = candidates?.edges || [];

      if (candidateEdges.length === 0) {
        console.log('Person not found in get person details by phone number');
        return;
      }

      const primaryCandidate = candidateEdges[0]?.node;
      const personFromCandidate = primaryCandidate?.people;

      const personObj = {
        phones: personFromCandidate?.phones || {
          primaryPhoneNumber: '',
        },
        emails: personFromCandidate?.emails || {
          primaryEmail: '',
        },
        linkedinLink: personFromCandidate?.linkedinLink,
        salary: personFromCandidate?.salary || '',
        city: personFromCandidate?.city || '',
        uniqueStringKey: personFromCandidate?.uniqueStringKey || '',
        jobTitle: personFromCandidate?.jobTitle || '',
        id: personFromCandidate?.id || primaryCandidate?.peopleId || '',
        position: personFromCandidate?.position ?? 0,
        name: personFromCandidate?.name || {
          firstName: primaryCandidate?.name || '',
          lastName: '',
        },
        candidates: { edges: candidateEdges },
      } as PersonNode;

      console.log(
        'Personobj:',
        personObj?.name?.firstName || '' + ' ' + personObj?.name?.lastName,
      );

      return personObj;
    } catch (error) {
      console.log(
        'Getting an error and returning empty candidate person profile objeect:',
        error,
      );

      return;
    }
  }

  private resolveMessageIdentifierToSearch(
    userMessage: chatMessageType,
  ): string | null {
    if (userMessage.phoneNumberFrom === '') {
      console.log(
        'Message from is empty, returning empty candidate profile object',
      );
      return null;
    }

    let messageIdentifierToSearch: string;

    if (userMessage.messageType === 'messageFromSelf') {
      messageIdentifierToSearch = userMessage.phoneNumberTo.replace('+', '');
    } else {
      messageIdentifierToSearch = userMessage.phoneNumberFrom.replace('+', '');
    }

    if (
      messageIdentifierToSearch.length > 10 &&
      !messageIdentifierToSearch.includes('linkedin')
    ) {
      console.log(
        'Message identifier is more than 10 digits will slice:',
        messageIdentifierToSearch,
      );
      if (messageIdentifierToSearch.includes('@s.whatsapp.net')) {
        messageIdentifierToSearch =
          messageIdentifierToSearch.split('@s.whatsapp.net')[0];
      } else {
        messageIdentifierToSearch = messageIdentifierToSearch.slice(-10);
      }
    }

    console.log('messageIdentifierToSearch::', messageIdentifierToSearch);

    return messageIdentifierToSearch;
  }

  private buildPeopleSearchGraphVariables(
    messageIdentifierToSearch: string,
    userMessage: chatMessageType,
  ): Record<string, unknown> {
    if (
      userMessage.messageType === 'linkedin' ||
      messageIdentifierToSearch.includes('linkedin')
    ) {
      const normalizedUrl = normalizeLinkedInUrl(messageIdentifierToSearch);
      let profileId = messageIdentifierToSearch;

      if (messageIdentifierToSearch.includes('linkedin.com/in/')) {
        profileId = messageIdentifierToSearch.split('linkedin.com/in/')[1];
      }

      console.log('LinkedIn search - Original URL:', messageIdentifierToSearch);
      console.log('LinkedIn search - Normalized URL:', normalizedUrl);
      console.log('LinkedIn search - Profile ID:', profileId);

      // People captured from a vanity slug (in.linkedin.com/in/gautam-jatia-…)
      // never match the webhook's ACoA… provider id on the URL alone, so try
      // the stable profile id first.
      return {
        filter: {
          or: [
            { linkedinProfileId: { eq: profileId } },
            { linkedinProfileId: { eq: messageIdentifierToSearch } },
            {
              linkedinLink: {
                primaryLinkUrl: {
                  ilike: '%' + messageIdentifierToSearch + '%',
                },
              },
            },
            {
              linkedinLink: {
                primaryLinkUrl: { ilike: '%' + normalizedUrl + '%' },
              },
            },
            {
              linkedinLink: {
                primaryLinkUrl: { ilike: '%' + profileId + '%' },
              },
            },
          ],
        },
        orderBy: { position: 'AscNullsFirst' },
      };
    }

    return {
      filter: {
        phones: {
          primaryPhoneNumber: { ilike: '%' + messageIdentifierToSearch + '%' },
        },
      },
      orderBy: { position: 'AscNullsFirst' },
    };
  }

  private buildDirectCandidateSearchGraphVariables(
    messageIdentifierToSearch: string,
    userMessage: chatMessageType,
  ): Record<string, unknown> {
    if (
      userMessage.messageType === 'linkedin' ||
      messageIdentifierToSearch.includes('linkedin')
    ) {
      const normalizedUrl = normalizeLinkedInUrl(messageIdentifierToSearch);
      let profileId = messageIdentifierToSearch;

      if (messageIdentifierToSearch.includes('linkedin.com/in/')) {
        profileId = messageIdentifierToSearch.split('linkedin.com/in/')[1];
      }

      return {
        filter: {
          or: [
            {
              linkedinUrl: {
                primaryLinkUrl: {
                  ilike: '%' + messageIdentifierToSearch + '%',
                },
              },
            },
            {
              linkedinUrl: {
                primaryLinkUrl: { ilike: '%' + normalizedUrl + '%' },
              },
            },
            {
              linkedinUrl: {
                primaryLinkUrl: { ilike: '%' + profileId + '%' },
              },
            },
          ],
        },
        orderBy: { position: 'AscNullsFirst' },
        limit: 50,
      };
    }

    return {
      filter: {
        phoneNumber: {
          primaryPhoneNumber: { ilike: '%' + messageIdentifierToSearch + '%' },
        },
      },
      orderBy: { position: 'AscNullsFirst' },
      limit: 50,
    };
  }

  private selectActiveJobCandidate(
    candidateEdges: CandidatesEdge[],
  ): CandidatesEdge | undefined {
    return candidateEdges
      .filter((edge: CandidatesEdge) => {
        const isActive = edge?.node?.project?.isActive;
        const hasStartChat = isCandidateFlagTrue(edge?.node, 'startChat');
        const isStopped = isCandidateFlagTrue(edge?.node, 'stopChat');

        console.log(
          `Filtering candidate ${edge?.node?.id}: isActive=${isActive}, hasStartChat=${hasStartChat}, isStopped=${isStopped}`,
        );

        return isActive && !isStopped;
      })
      .sort((a, b) => {
        const aTime = a?.node?.updatedAt
          ? new Date(a.node.updatedAt).getTime()
          : 0;
        const bTime = b?.node?.updatedAt
          ? new Date(b.node.updatedAt).getTime()
          : 0;

        return bTime - aTime;
      })[0];
  }

  private buildCandidateProfileObj(
    activeJobCandidateObj: CandidatesEdge,
    personNode: PersonNode | undefined,
    userMessage: chatMessageType,
  ): CandidateNode {
    const activeJobCandidate: CandidateNode = activeJobCandidateObj?.node;
    const activeJob: Project = activeJobCandidate?.project as Project;
    const activeCompany = activeJob?.company;
    const person = (personNode || activeJobCandidate?.people) as PersonNode;
    const rawPhone = person?.phones?.primaryPhoneNumber ?? '';
    const normalizedPhone = rawPhone.length === 10 ? '91' + rawPhone : rawPhone;

    return {
      name:
        personNode?.name?.firstName ||
        activeJobCandidate?.name ||
        activeJobCandidate?.people?.name?.firstName ||
        '',
      id: activeJobCandidate?.id,
      attachments: activeJobCandidate?.attachments,
      whatsappProvider: activeJobCandidate?.whatsappProvider,
      project: {
        name: activeJob?.name || '',
        id: activeJob?.id,
        recruiterId: activeJob?.recruiterId,
        createdBy: activeJob?.createdBy,
        jobCode: activeJob?.jobCode,
        isActive: activeJob?.isActive,
        company: {
          name: activeCompany?.name || '',
          id: activeCompany?.companyId || '',
          companyId: activeCompany?.companyId || '',
          domainName: activeCompany?.domainName,
          descriptionOneliner: activeCompany?.descriptionOneliner,
        },
        jobLocation: activeJob?.jobLocation,
        chatMessages: activeJob?.chatMessages,
      },
      createdAt: activeJobCandidate?.createdAt,
      videoInterview: activeJobCandidate?.videoInterview,
      candidateFlags: activeJobCandidate?.candidateFlags,
      peopleId: personNode?.id || activeJobCandidate?.peopleId || '',
      input: userMessage?.messages[0]?.content,
      otherFields: activeJobCandidate?.otherFields ?? {},
      chatMessages: activeJobCandidate?.chatMessages,
      status: activeJobCandidate?.status,
      messagingChannel: activeJobCandidate?.messagingChannel,
      emailMessages: { edges: activeJobCandidate?.emailMessages?.edges },
      updatedAt: activeJobCandidate.updatedAt,
      people: {
        ...person,
        phones: {
          primaryPhoneNumber:
            normalizedPhone || person?.phones?.primaryPhoneNumber || '',
        },
        emails: {
          primaryEmail: person?.emails?.primaryEmail ?? '',
        },
      },
      chatCount: activeJobCandidate.chatCount,
    };
  }

  private async fetchCandidateEdgesByPhoneDirect(
    messageIdentifierToSearch: string,
    userMessage: chatMessageType,
    apiToken: string,
  ): Promise<CandidatesEdge[]> {
    const graphVariables = this.buildDirectCandidateSearchGraphVariables(
      messageIdentifierToSearch,
      userMessage,
    );

    console.log(
      'Falling back to direct candidate search by phone/linkedin:',
      JSON.stringify(graphVariables),
    );

    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlToFetchAllCandidateData,
      graphVariables,
      apiToken,
    );
    const candidates = response?.data?.data?.candidates as
      | {
          edges: CandidatesEdge[];
          pageInfo: PageInfo;
        }
      | undefined;

    const candidateEdges = candidates?.edges || [];

    console.log(
      `Direct candidate search returned ${candidateEdges.length} candidate(s)`,
    );

    return candidateEdges;
  }

  async getCandidateInformation(
    userMessage: chatMessageType,
    apiToken: string,
  ) {
    console.log('This is the messageFrom', userMessage?.phoneNumberFrom);
    console.log('API Token received for candidate information::');

    const messageIdentifierToSearch =
      this.resolveMessageIdentifierToSearch(userMessage);

    if (!messageIdentifierToSearch) {
      return emptyCandidateProfileObj;
    }

    const graphVariables = this.buildPeopleSearchGraphVariables(
      messageIdentifierToSearch,
      userMessage,
    );

    try {
      console.log('going to get candidate information');
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlQueryToFindManyPeople,
        graphVariables,
        apiToken,
      );
      const people = response?.data?.data?.people as
        | {
            edges: PersonEdge[];
            pageInfo: PageInfo;
          }
        | undefined;
      const peopleEdges = people?.edges || [];

      console.log('Number of people fetched::', peopleEdges.length);

      if (peopleEdges.length > 0) {
        console.log('Found people with LinkedIn URLs:');
        peopleEdges.forEach((person, index) => {
          const linkedinUrl = person?.node?.linkedinLink?.primaryLinkUrl;
          console.log(
            `Person ${index + 1}: ${linkedinUrl || 'No LinkedIn URL'}`,
          );
        });
      }

      const candidateDataObjs = peopleEdges.flatMap(
        (person) => person?.node?.candidates?.edges || [],
      );

      let activeJobCandidateObj =
        this.selectActiveJobCandidate(candidateDataObjs);

      if (!activeJobCandidateObj) {
        const directCandidateEdges =
          await this.fetchCandidateEdgesByPhoneDirect(
            messageIdentifierToSearch,
            userMessage,
            apiToken,
          );

        activeJobCandidateObj =
          this.selectActiveJobCandidate(directCandidateEdges);
      }

      if (activeJobCandidateObj) {
        const personWithActiveJob =
          peopleEdges.find((person: PersonEdge) =>
            person?.node?.candidates?.edges?.some(
              (candidate) =>
                candidate?.node?.id === activeJobCandidateObj?.node?.id,
            ),
          )?.node ||
          peopleEdges[0]?.node ||
          activeJobCandidateObj.node?.people;

        await this.attachChatMessagesToCandidateEdges(
          [activeJobCandidateObj],
          apiToken,
        );

        return this.buildCandidateProfileObj(
          activeJobCandidateObj,
          personWithActiveJob,
          userMessage,
        );
      }

      console.log('No active candidate found (job not active or chat stopped)');
      return emptyCandidateProfileObj;
    } catch (error) {
      console.error('Error getting candidate information:', error);
      return emptyCandidateProfileObj;
    }
  }

  async fetchQuestionsByProjectId(
    projectId: string,
    apiToken: string,
  ): Promise<{
    questionIdArray:
      | { questionId: string; question: string; questionKey: string }[]
      | undefined;
    questionArray: string[];
  }> {
    console.log('Going to fetch questions for job id:', projectId);

    const jobResponse = await this.staticGraphQLService.executeGraphQL(
      FindOneProject,
      { objectRecordId: projectId },
      apiToken,
    );

    const projectNode =
      jobResponse?.data?.data?.project ?? jobResponse?.data?.data?.job;
    const chatQuestions = Array.isArray(projectNode?.chatQuestions)
      ? projectNode.chatQuestions.filter((question: string) => question?.trim())
      : [];

    if (chatQuestions.length > 0) {
      const questionIdArray = chatQuestions.map((question: string) => ({
        questionId: questionTextToKey(question),
        question,
        questionKey: questionTextToKey(question),
      }));

      return { questionArray: chatQuestions, questionIdArray };
    }

    return { questionArray: [], questionIdArray: [] };
  }

  async getPersonDetailsByCandidateId(candidateId: string, apiToken: string) {
    console.log('Trying to get person details by candidateId:', candidateId);
    if (!candidateId || candidateId === '') {
      console.log('Phone number is empty and no candidate found');
      return;
    }
    const graphVariables = {
      filter: { id: { eq: candidateId } },
      orderBy: { position: 'AscNullsFirst' },
    };
    try {
      const candidateObjresponse =
        await this.staticGraphQLService.executeGraphQL(
          graphqlToFetchAllCandidateData,
          graphVariables,
          apiToken,
        );
      const candidateObj = candidateObjresponse?.data?.data as
        | {
            candidates:
              | {
                  edges: CandidatesEdge[];
                  pageInfo: PageInfo;
                }
              | undefined;
          }
        | undefined;
      console.log('candidate objk1:', candidateObj);
      const candidateNode = candidateObj?.candidates?.edges?.filter(
        (edge) => edge.node.id === candidateId,
      )[0]?.node as CandidateNode;
      if (!candidateNode) {
        console.log('Candidate not found');
        return;
      }
      const person = candidateNode?.people;
      if (!person) {
        console.log('Person ID not found');
        return;
      }
      if (person) {
        console.log(
          'Personobj:',
          person?.name?.firstName || '' + ' ' + person?.name?.lastName,
        ) + '';
        return person;
      } else {
        console.log('Person not found');
      }
    } catch (error) {
      console.log(
        'Getting an error and returning empty candidate person profile objeect:',
        error,
      );
    }
  }

  async getPersonDetailsByPersonId(
    personId: string,
    apiToken: string,
  ): Promise<PersonNode> {
    const graphVariables = {
      filter: { id: { eq: personId } },
      orderBy: { position: 'AscNullsFirst' },
    };
    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlQueryToFindManyPeople,
      graphVariables,
      apiToken,
    );
    console.log(
      'This is the response from getCandidate Information FROM personID in getPersoneDetailsByPhoneNumber',
      response.data.data,
    );
    const personDataObjs = response?.data?.data?.people as
      | {
          edges: PersonEdge[];
          pageInfo: PageInfo;
        }
      | undefined;
    console.log('personDataobjs:', personDataObjs);
    const personObj = personDataObjs?.edges[0]?.node as PersonNode;

    if (!personObj) {
      return personObj;
    }

    return this.attachChatMessagesToPerson(personObj, apiToken);
  }
}
