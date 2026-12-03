import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { parseTrustProxy } from './common/http/clientIp.js';
import { createWebCorsOptions } from './common/http/webCors.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // See parseTrustProxy: default false until the deployment's proxy chain is configured with TRUST_PROXY.
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
  app.enableCors(createWebCorsOptions());
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
