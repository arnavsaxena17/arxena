import { isAgentOriginatedMessage } from 'src/engine/core-modules/recruiter-agent/constants/agent-originated-message.constants';

describe('isAgentOriginatedMessage', () => {
  it('should recognise a project review', () => {
    expect(isAgentOriginatedMessage('Project review: look at this')).toBe(true);
  });

  it('should recognise candidate news', () => {
    expect(
      isAgentOriginatedMessage('Candidate update: Asha Rao is now "x".'),
    ).toBe(true);
  });

  it('should recognise a scheduled task', () => {
    expect(isAgentOriginatedMessage('Scheduled task: call the client')).toBe(
      true,
    );
  });

  it('should not treat a message the recruiter typed as agent-originated', () => {
    expect(isAgentOriginatedMessage('what is pending today?')).toBe(false);
  });

  it('should not match a prefix that only appears mid-message', () => {
    expect(isAgentOriginatedMessage('tell me: Candidate update: x')).toBe(
      false,
    );
  });
});
