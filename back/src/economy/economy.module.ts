import { Logger, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Drama, Episode } from '../content/entities/index.js';
import { User } from '../identity/entities/index.js';
import { IdentityModule } from '../identity/identity.module.js';
import {
  AdRewardClaim,
  AdRewardOffer,
  EpisodeEntitlement,
  PointTransaction,
  Wallet,
} from './entities/index.js';
import { AdMobSsvController, AdRewardController } from './adRewardController.js';
import { AdRewardService } from './adRewardService.js';
import {
  AD_REWARD_VERIFIER,
  ADMOB_KEY_SOURCE,
  AdMobSsvVerifier,
  DevAdRewardVerifier,
  HttpAdMobKeySource,
  parseAdUnitIds,
  resolveAdRewardProvider,
  type AdMobKeySource,
} from './adRewardVerifier.js';
import { PointController } from './pointController.js';
import { PointService } from './pointService.js';

@Module({
  imports: [
    IdentityModule,
    TypeOrmModule.forFeature([
      User,
      Wallet,
      PointTransaction,
      Episode,
      Drama,
      EpisodeEntitlement,
      AdRewardOffer,
      AdRewardClaim,
    ]),
  ],
  controllers: [PointController, AdRewardController, AdMobSsvController],
  providers: [
    PointService,
    AdRewardService,
    { provide: ADMOB_KEY_SOURCE, useFactory: () => new HttpAdMobKeySource() },
    {
      provide: AdMobSsvVerifier,
      inject: [ADMOB_KEY_SOURCE],
      useFactory: (keySource: AdMobKeySource) => {
        const adUnits = parseAdUnitIds(process.env.ADMOB_REWARDED_AD_UNIT_IDS);
        if (adUnits.size === 0) {
          new Logger('AdRewards').warn('ADMOB_REWARDED_AD_UNIT_IDS is empty; every AdMob SSV reward is rejected.');
        }
        return new AdMobSsvVerifier(keySource, adUnits);
      },
    },
    {
      provide: AD_REWARD_VERIFIER,
      inject: [AdMobSsvVerifier],
      // Fails at startup for AD_REWARD_PROVIDER=dev outside development.
      useFactory: (adMob: AdMobSsvVerifier) =>
        resolveAdRewardProvider() === 'dev' ? new DevAdRewardVerifier() : adMob,
    },
  ],
})
export class EconomyModule {}
