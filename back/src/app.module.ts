import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { createDatabaseOptions } from './common/database/databaseConfig.js';
import { envFilePaths } from './common/runtimeEnv.js';
import { ContentModule } from './content/content.module.js';
import { EconomyModule } from './economy/economy.module.js';
import { ProgrammingModule } from './programming/programming.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { PlaybackModule } from './playback/playback.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { AllExceptionFilter } from './common/error/error.filter.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: envFilePaths(),
    }),
    TypeOrmModule.forRootAsync({
      useFactory: () => createDatabaseOptions(process.env),
    }),
    ContentModule,
    EconomyModule,
    ProgrammingModule,
    IdentityModule,
    PlaybackModule,
    AnalyticsModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_FILTER, useClass: AllExceptionFilter }],
})
export class AppModule {}
