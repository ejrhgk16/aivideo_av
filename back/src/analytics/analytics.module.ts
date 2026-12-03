import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdentityModule } from '../identity/identity.module.js';
import { AnalyticsEventController } from './analyticsEventController.js';
import { AnalyticsEventService } from './analyticsEventService.js';
import { PlaybackSession } from './entities/index.js';
import { PlaybackSessionService } from './playbackSessionService.js';

/**
 * App analytics collection. Content imports this module to issue playback sessions from the episode playback API;
 * analytics never imports content (it stores content ids, not entities).
 */
@Module({
  imports: [IdentityModule, TypeOrmModule.forFeature([PlaybackSession])],
  controllers: [AnalyticsEventController],
  providers: [AnalyticsEventService, PlaybackSessionService],
  exports: [PlaybackSessionService],
})
export class AnalyticsModule {}
