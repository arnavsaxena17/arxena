import {
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS,
  CANDIDATE_CONVERSATION_STATUS_VALUES,
  buildCandidateConversationStatusGlossary,
} from '../candidateConversationStatus';

describe('candidate conversation statuses', () => {
  // Enum option labels are rejected by the metadata validator when they
  // contain a comma, which fails the whole application manifest sync
  it('should keep every label free of commas', () => {
    for (const definition of CANDIDATE_CONVERSATION_STATUS_DEFINITIONS) {
      expect(definition.label).not.toContain(',');
    }
  });

  it('should explain every status to the agents that set it', () => {
    const glossary = buildCandidateConversationStatusGlossary();

    for (const value of CANDIDATE_CONVERSATION_STATUS_VALUES) {
      expect(glossary).toContain(`- ${value} (`);
    }
  });
});
