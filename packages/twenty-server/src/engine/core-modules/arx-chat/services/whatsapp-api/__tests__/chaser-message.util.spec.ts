import { CHASER_TEMPLATES } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-template.const';
import { buildChaserMessage } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-message.util';

const build = (message: string) =>
  buildChaserMessage({
    audience: 'candidate',
    firstName: 'Rohit',
    role: 'Plant Head',
    message,
  });

describe('buildChaserMessage', () => {
  it('should fill the frame with one line and no second greeting', () => {
    const { parameters, text } = build(
      'Hi Rohit,\n\nAre you still interested\nin the role?',
    );

    expect(parameters).toEqual([
      'Rohit',
      'Plant Head',
      'Are you still interested in the role?',
    ]);
    expect(text).toContain('role of Plant Head.\n\nAre you still interested');
    expect(text).not.toContain('{{');
  });

  it('should never send an empty value, which Meta rejects', () => {
    const { parameters } = buildChaserMessage({
      audience: 'client',
      firstName: null,
      role: ' ',
      message: 'Hi,',
    });

    expect(parameters.every((value) => value.trim().length > 0)).toBe(true);
  });

  it('should cut a long message at a sentence and fit the 1024 limit', () => {
    const { parameters, text } = build(
      'Could you send the updated CV here today? '.repeat(40),
    );

    expect(parameters[2].endsWith('?')).toBe(true);
    expect(text.length).toBeLessThanOrEqual(1024);
  });

  it.each(Object.values(CHASER_TEMPLATES))(
    'should keep $name within the rules Meta checks',
    ({ body, example }) => {
      expect(body.match(/\{\{\d\}\}/g)).toEqual(['{{1}}', '{{2}}', '{{3}}']);
      expect(example).toHaveLength(3);
      expect(body).not.toMatch(/^\{\{|\}\}$/);
    },
  );
});
