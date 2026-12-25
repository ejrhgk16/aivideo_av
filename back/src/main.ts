import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { parseTrustProxy } from './common/http/clientIp.js';
import { assertProductionConfig } from './common/runtimeEnv.js';
import { createWebCorsOptions } from './common/http/webCors.js';

async function bootstrap() {
  // Env files are already loaded: ConfigModule.forRoot assigns them to process.env when AppModule is imported.
  assertProductionConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // See parseTrustProxy; outside development/test assertProductionConfig has already required a value.
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
  app.enableCors(createWebCorsOptions());
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
