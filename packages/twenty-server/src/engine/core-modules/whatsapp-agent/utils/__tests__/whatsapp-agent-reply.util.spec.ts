import {
  buildProposalDecision,
  buildProjectReply,
  extractMedia,
  formatForWhatsapp,
  renderPendingProposalPrompt,
  stripRecordReferences,
} from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';
import { extractWhatsappMessageId } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import { findProjectsMentionedInText } from 'src/engine/core-modules/whatsapp-agent/utils/find-projects-mentioned-in-text.util';

describe('buildProjectReply', () => {
  it('should prefix the project name and add the link when the thread has a project', () => {
    expect(
      buildProjectReply({
        formatted: 'Two new profiles.',
        project: { id: 'p1', label: 'Sales Head Pune' },
        projectUrl: 'https://app/objects/projects/p1',
      }),
    ).toBe(
      '[Sales Head Pune] Two new profiles.\n\nOpen in Arxena → https://app/objects/projects/p1',
    );
  });

  it('should leave desk-thread replies untouched', () => {
    expect(
      buildProjectReply({ formatted: 'Hi', project: null, projectUrl: null }),
    ).toBe('Hi');
  });
});

describe('stripRecordReferences', () => {
  it('should remove a record reference and keep the surrounding prose', () => {
    expect(
      stripRecordReferences(
        'Saved to the CRM.\n\n[[record:person:fb740db8-4c3a-42a3-92f0-6bcc8ac20952:Dr. Radhika Banka[[/record]]',
      ),
    ).toBe('Saved to the CRM.');
  });

  it('should remove a reference that sits inside a sentence', () => {
    expect(
      stripRecordReferences(
        'I saved [[record:person:fb740db8-4c3a-42a3-92f0-6bcc8ac20952:Dr. Radhika Banka[[/record]] to the CRM.',
      ),
    ).toBe('I saved to the CRM.');
  });

  it('should remove several references in one reply', () => {
    expect(
      stripRecordReferences(
        '[[record:person:fb740db8-4c3a-42a3-92f0-6bcc8ac20952:Radhika[[/record]] and [[record:company:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee:Acme[[/record]]',
      ),
    ).toBe('and');
  });

  it('should remove a truncated reference so no tag reaches the phone', () => {
    expect(
      stripRecordReferences(
        'Saved.\n\n[[record:person:fb740db8-4c3a-42a3-92f0-6bcc8ac20952:Dr. Radhika Banka',
      ),
    ).toBe('Saved.');
  });

  it('should remove a reference whose display name contains brackets', () => {
    expect(
      stripRecordReferences(
        'Saved [[record:person:fb740db8-4c3a-42a3-92f0-6bcc8ac20952:Dr. Radhika Banka (MD) [Pulmonology][[/record]] to the CRM.',
      ),
    ).toBe('Saved to the CRM.');
  });

  it('should remove the short form the chat UI also accepts', () => {
    expect(
      stripRecordReferences(
        'Saved [[record:person:fb740db8-4c3a-42a3-92f0-6bcc8ac20952:Dr. Radhika Banka]] to the CRM.',
      ),
    ).toBe('Saved to the CRM.');
  });

  it('should leave ordinary text untouched', () => {
    expect(stripRecordReferences('Saved to the CRM with the number.')).toBe(
      'Saved to the CRM with the number.',
    );
  });
});

describe('formatForWhatsapp', () => {
  it('should strip record references before formatting', () => {
    expect(
      formatForWhatsapp(
        '## Saved\n\nDone.\n\n[[record:person:fb740db8-4c3a-42a3-92f0-6bcc8ac20952:Dr. Radhika Banka[[/record]]',
      ),
    ).toBe('*Saved*\n\nDone.');
  });
});

describe('extractWhatsappMessageId', () => {
  it('should read the message ID from a Cloud API send response', () => {
    expect(extractWhatsappMessageId({ messages: [{ id: 'wamid.ABC' }] })).toBe(
      'wamid.ABC',
    );
  });

  it('should return null when the response has no message ID', () => {
    expect(extractWhatsappMessageId({})).toBeNull();
    expect(extractWhatsappMessageId(null)).toBeNull();
  });
});

describe('findProjectsMentionedInText', () => {
  const projects = [
    { id: 'p1', name: 'SHP search', searchName: 'Sales Head Pune' },
    { id: 'p2', name: 'Finance Leader', searchName: 'CFO' },
    { id: 'p3', name: 'Plant Manager', searchName: null },
  ];

  it('should match a project by search name, ignoring case', () => {
    expect(
      findProjectsMentionedInText(projects, 'any update on sales head pune?'),
    ).toEqual([projects[0]]);
  });

  it('should match a project by name', () => {
    expect(
      findProjectsMentionedInText(
        projects,
        'shortlist for finance leader please',
      ),
    ).toEqual([projects[1]]);
  });

  it('should not match a name inside another word', () => {
    expect(findProjectsMentionedInText(projects, 'CFOs are busy')).toEqual([]);
  });

  it('should return every project named so the router can see a tie', () => {
    expect(
      findProjectsMentionedInText(projects, 'compare CFO and Plant Manager'),
    ).toHaveLength(2);
  });
});

describe('buildProposalDecision', () => {
  it('should approve on a leading yes or the approve option number', () => {
    expect(buildProposalDecision('1')).toEqual({ decision: 'approve' });
    expect(buildProposalDecision('Yes')).toEqual({ decision: 'approve' });
    expect(buildProposalDecision('go ahead')).toEqual({ decision: 'approve' });
  });

  it('should reject on a leading no or the reject option number', () => {
    expect(buildProposalDecision('2')).toEqual({ decision: 'reject' });
    expect(buildProposalDecision('no')).toEqual({ decision: 'reject' });
  });

  it('should carry the rest of the message as feedback', () => {
    expect(buildProposalDecision('yes, ask him for Tuesday 3pm')).toEqual({
      decision: 'approve',
      feedback: 'ask him for Tuesday 3pm',
    });
  });

  it('should not read a new instruction as a decision', () => {
    expect(buildProposalDecision('Ask him for Tuesday instead')).toBeNull();
    expect(buildProposalDecision('nothing')).toBeNull();
  });
});

describe('renderPendingProposalPrompt', () => {
  it('should show the summary and the two options', () => {
    const prompt = renderPendingProposalPrompt({
      toolName: 'start_candidate_stage',
      toolLabel: 'Start Candidate Stage',
      summary: 'Start a candidate chat with Rohit Ner.',
      arguments: {},
      template: 'generic',
    });

    expect(prompt).toContain('Start a candidate chat with Rohit Ner.');
    expect(prompt).toContain('1) Approve');
    expect(prompt).toContain('2) Reject');
  });
});

describe('extractMedia', () => {
  it('should read a document with its caption and filename', () => {
    expect(
      extractMedia({
        type: 'document',
        document: {
          id: '1135690179465351',
          mime_type: 'application/pdf',
          filename: 'JD - Group HR Head - Surat.pdf',
          caption: 'Can you attach this JD to the project?',
        },
      }),
    ).toEqual({
      kind: 'document',
      mediaId: '1135690179465351',
      mimeType: 'application/pdf',
      filename: 'JD - Group HR Head - Surat.pdf',
      caption: 'Can you attach this JD to the project?',
      isVoiceNote: false,
    });
  });

  it('should synthesize a filename for an image', () => {
    expect(
      extractMedia({
        type: 'image',
        image: { id: 'img-1', mime_type: 'image/jpeg' },
      }),
    ).toEqual({
      kind: 'image',
      mediaId: 'img-1',
      mimeType: 'image/jpeg',
      filename: 'image-img-1.jpeg',
      caption: null,
      isVoiceNote: false,
    });
  });

  it('should name a voice note and keep the ogg extension', () => {
    expect(
      extractMedia({
        type: 'audio',
        audio: {
          id: 'audio-1',
          mime_type: 'audio/ogg; codecs=opus',
          voice: true,
        },
      }),
    ).toEqual({
      kind: 'audio',
      mediaId: 'audio-1',
      mimeType: 'audio/ogg; codecs=opus',
      filename: 'voice-note-audio-1.ogg',
      caption: null,
      isVoiceNote: true,
    });
  });

  it('should return null for a message with no media', () => {
    expect(extractMedia({ type: 'text', text: { body: 'hi' } })).toBeNull();
    expect(extractMedia({ type: 'document', document: {} })).toBeNull();
  });
});
