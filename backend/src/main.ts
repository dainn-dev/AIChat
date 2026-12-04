import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AppConfig, ObservabilityConfig } from './config/configuration';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { initSentry } from './observability/sentry';
import configuration from './config/configuration';

/** Largest JSON body accepted, for vision frames. */
const JSON_BODY_LIMIT = '4mb';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  // Init Sentry before the app exists so bootstrap-time errors are captured.
  const bootCfg = configuration();
  initSentry(bootCfg.observability as ObservabilityConfig, bootCfg.app.nodeEnv);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: false,
  });
  // Screen frames for `/v1/live/vision` arrive as data URLs (DTO caps them
  // at ~2.8 MB); Express' default of 100 kB would refuse them.
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  const config = app.get(ConfigService);
  const appCfg = config.getOrThrow<AppConfig>('app');

  // Keep the default (0) unless the deployment has a known reverse proxy.
  // Express then derives `request.ip` safely for request throttling.
  app.set('trust proxy', appCfg.trustProxyHops);
  app.enableShutdownHooks();
  app.enableCors({ origin: appCfg.corsOrigins });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  await app.listen(appCfg.port);
  logger.log(
    `AIChat backend listening on port ${appCfg.port} (env=${appCfg.nodeEnv}).`,
  );
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Fatal error during bootstrap', err);
  process.exit(1);
});
