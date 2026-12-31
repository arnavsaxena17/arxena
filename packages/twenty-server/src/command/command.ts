import { CommandFactory } from 'nest-commander';

import { ExceptionHandlerService } from 'src/engine/core-modules/exception-handler/exception-handler.service';
import { IstConsoleLogger } from 'src/engine/core-modules/logger/ist-console-logger';
import { LoggerService } from 'src/engine/core-modules/logger/logger.service';
import { shouldCaptureException } from 'src/engine/utils/global-exception-handler.util';

import { CommandModule } from './command.module';

async function bootstrap() {
  const errorHandler = (err: Error) => {
    loggerService.error(err?.message, err?.name);

    if (shouldCaptureException(err)) {
      exceptionHandlerService.captureExceptions([err]);
    }

    process.exitCode = 1;
  };

  const app = await CommandFactory.createWithoutRunning(CommandModule, {
    logger: new IstConsoleLogger({ logLevels: ['error', 'warn', 'log'] }),
    bufferLogs: process.env.LOGGER_IS_BUFFER_ENABLED === 'true',
    errorHandler,
    serviceErrorHandler: errorHandler,
  });
  const loggerService = app.get(LoggerService);
  const exceptionHandlerService = app.get(ExceptionHandlerService);

  // Inject our logger
  app.useLogger(loggerService);

  await CommandFactory.runApplication(app);

  const closeTimeoutMs = Number(process.env.COMMAND_CLOSE_TIMEOUT_MS ?? 10_000);

  await Promise.race([
    app.close().catch(() => undefined),
    new Promise<void>((resolve) => {
      setTimeout(resolve, closeTimeoutMs);
    }),
  ]);

  // Redis quit / open handles can keep Node alive after Nest close (CLI prints
  // "Command completed!" then hangs). Force-exit so deploy scripts terminate.
  process.exit(process.exitCode ?? 0);
}
void bootstrap();
