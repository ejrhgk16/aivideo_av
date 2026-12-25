import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PlaybackSession } from './entities/playbackSession.entity.js';
import { FixedWindowLimiter } from './fixedWindowLimiter.js';

/** Sessions issued per client IP per minute before playback responds with `playbackSessionId: null`. */
export const SESSION_ISSUE_LIMIT_PER_IP = 60;

export type PlaybackSessionInput = {
  videoId: number;
  episodeId: number;
  dramaId: number;
  userId: number | null;
  durationMs: number;
};

/** Issues the server-owned playback session that the main-episode playback API returns to the app. */
@Injectable()
export class PlaybackSessionService {
  private readonly issueLimiter = new FixedWindowLimiter(SESSION_ISSUE_LIMIT_PER_IP, 60_000);

  constructor(
    @InjectRepository(PlaybackSession)
    private readonly playbackSessionRepository: Repository<PlaybackSession>,
  ) {}

  /** Returns the new session UUID, or null when the IP exceeded the issue limit (playback itself still works). */
  async issue(input: PlaybackSessionInput, ip: string, now = new Date()): Promise<string | null> {
    if ((await this.issueLimiter.hit(ip, now.getTime())) > 0) return null;
    if (!Number.isInteger(input.durationMs) || input.durationMs <= 0) return null;
    const uuid = randomUUID();
    await this.playbackSessionRepository.createQueryBuilder()
      .insert()
      .into(PlaybackSession)
      .values({
        uuid,
        videoId: input.videoId,
        episodeId: input.episodeId,
        dramaId: input.dramaId,
        userId: input.userId,
        installId: null,
        durationMs: input.durationMs,
        watchedMs: 0,
        maxReachedMs: 0,
        createdAt: now,
        updatedAt: now,
      })
      .updateEntity(false)
      .execute();
    return uuid;
  }
}
