import { ConsoleLogger } from '@nestjs/common';

const istDateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

// Only the log timestamp is in IST: setting TZ on the process would also shift
// local-time date logic elsewhere in the server.
export class IstConsoleLogger extends ConsoleLogger {
  protected getTimestamp(): string {
    return istDateTimeFormatter.format(Date.now());
  }
}
