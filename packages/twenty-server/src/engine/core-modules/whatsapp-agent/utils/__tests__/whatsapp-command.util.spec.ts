import { parseWhatsappCommand } from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-command.util';

describe('parseWhatsappCommand', () => {
  it('should recognise /reset on its own', () => {
    expect(parseWhatsappCommand('/reset')).toEqual({ name: 'reset' });
  });

  it('should ignore case and surrounding whitespace', () => {
    expect(parseWhatsappCommand('  /RESET \n')).toEqual({ name: 'reset' });
  });

  it('should not treat a sentence mentioning /reset as a command', () => {
    expect(parseWhatsappCommand('how do I /reset this?')).toBeNull();
  });

  it('should return null for ordinary text', () => {
    expect(parseWhatsappCommand('any update on the CFO role?')).toBeNull();
  });
});
