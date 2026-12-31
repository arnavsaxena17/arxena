import { NestFactory } from '@nestjs/core';

import { ExceptionHandlerService } from 'src/engine/core-modules/exception-handler/exception-handler.service';
import { IstConsoleLogger } from 'src/engine/core-modules/logger/ist-console-logger';
import { LoggerService } from 'src/engine/core-modules/logger/logger.service';
import { watchForShutdown } from 'src/engine/core-modules/sourcing/utils/worker-shutdown.util';
import { shouldCaptureException } from 'src/engine/utils/global-exception-handler.util';
import 'src/instrument';
import { QueueWorkerModule } from 'src/queue-worker/queue-worker.module';

async function bootstrap() {
  let exceptionHandlerService: ExceptionHandlerService | undefined;
  let loggerService: LoggerService | undefined;

  try {
    const app = await NestFactory.createApplicationContext(QueueWorkerModule, {
      logger: new IstConsoleLogger(),
      bufferLogs: process.env.LOGGER_IS_BUFFER_ENABLED === 'true',
    });

    loggerService = app.get(LoggerService);
    exceptionHandlerService = app.get(ExceptionHandlerService);

    // Inject our logger
    app.useLogger(loggerService ?? false);

    app.enableShutdownHooks();
    watchForShutdown();
  } catch (err) {
    loggerService?.error(err?.message, err?.name);

    if (shouldCaptureException(err)) {
      try {
        exceptionHandlerService?.captureExceptions([err]);
      } catch {
        // Reporting must never mask the original bootstrap failure.
      }
    }

    throw err;
  }
}
void bootstrap();
