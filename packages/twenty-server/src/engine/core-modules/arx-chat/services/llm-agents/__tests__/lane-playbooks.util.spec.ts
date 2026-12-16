import {
  getLanePlaybook,
  selectLanePlaybooks,
} from 'src/engine/core-modules/arx-chat/services/llm-agents/lane-playbooks.util';

describe('lane playbooks', () => {
  it('should load a playbook by name', () => {
    const playbook = getLanePlaybook('lane-video-interview');

    expect(playbook).toContain('share_interview_link');
  });

  it('should select the video playbook when the turn is about the video interview', () => {
    const selected = selectLanePlaybooks(
      'The recruiter asked you to share the interview link',
    );

    expect(selected).toHaveLength(1);
    expect(selected[0]).toContain('Video interview');
  });

  it('should select the reschedule playbook when the candidate wants another time', () => {
    const selected = selectLanePlaybooks(
      'Can we move the interview to Friday?',
    );

    expect(selected.some((body) => body.includes('Rescheduling'))).toBe(true);
  });

  it('should select the offer playbook when the turn is about the offer letter', () => {
    const selected = selectLanePlaybooks(
      'Send the candidate the offer letter and ask for the signed copy',
    );

    expect(selected.some((body) => body.includes('Offer, signed copy'))).toBe(
      true,
    );
  });

  it('should select nothing for an ordinary reply', () => {
    expect(selectLanePlaybooks('What is your notice period?')).toEqual([]);
  });
});
