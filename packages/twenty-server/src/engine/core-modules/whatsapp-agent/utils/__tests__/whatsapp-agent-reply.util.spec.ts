import { buildProjectReply } from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';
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
    { id: 'p1', searchName: 'Sales Head Pune', jobCode: 'SHP-12' },
    { id: 'p2', searchName: 'CFO', jobCode: 'FIN-3' },
    { id: 'p3', searchName: 'Plant Manager', jobCode: null },
  ];

  it('should match a project by search name, ignoring case', () => {
    expect(
      findProjectsMentionedInText(projects, 'any update on sales head pune?'),
    ).toEqual([projects[0]]);
  });

  it('should match a project by job code', () => {
    expect(
      findProjectsMentionedInText(projects, 'shortlist for FIN-3 please'),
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
