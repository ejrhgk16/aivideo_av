import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { isPublicImageStorageKey } from './mediaUrl.js';
import { S3VideoUrlService } from './s3VideoUrlService.js';

@Controller('media')
export class PublicMediaController {
  constructor(private readonly s3VideoUrlService: S3VideoUrlService) {}

  @Get('images/*path')
  async redirectPublicImage(
    @Param('path') pathParam: string | string[],
    @Res() response: Response,
  ): Promise<void> {
    const segments = Array.isArray(pathParam) ? pathParam : pathParam.split('/');
    const storageKey = segments.join('/');
    if (!isPublicImageStorageKey(storageKey)) {
      throw new NotFoundException();
    }
    const signedUrl = await this.s3VideoUrlService.createSignedGetUrl(storageKey);
    response.setHeader('Cache-Control', 'public, max-age=3000');
    response.redirect(302, signedUrl);
  }
}
