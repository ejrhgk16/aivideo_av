type DramaImageStorageKeys = {
  poster: string | null;
  posterLandscape: string | null;
  homeHero: string | null;
  detailCover: string | null;
  campaigns: string[];
};

export type DramaImageUrls = {
  poster: string | null;
  posterLandscape: string | null;
  homeHero: string | null;
  detailCover: string | null;
  campaigns: string[];
};

const PUBLIC_IMAGE_KEY = /^(?:dramas\/[^/]+\/images\/(?:poster|poster-landscape|home-hero|detail-cover|campaign)\/[^/]+\.webp|dramas\/[^/]+\/episodes\/[^/]+\/images\/[^/]+\.webp|genres\/[^/]+\/images\/[^/]+\.webp)$/;

export function isPublicImageStorageKey(storageKey: string): boolean {
  if (!PUBLIC_IMAGE_KEY.test(storageKey)) return false;
  return !storageKey.split('/').some((segment) => segment === '.' || segment === '..' || segment.includes('\\'));
}

function publicImageUrl(storageKey: string, environment: NodeJS.ProcessEnv): string | null {
  const encodedKey = storageKey.split('/').map(encodeURIComponent).join('/');
  const publicBaseUrl = environment.S3_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (publicBaseUrl) return `${publicBaseUrl}/${encodedKey}`;
  const { AWS_REGION: region, S3_BUCKET: bucket } = environment;
  if (!region || !bucket) return null;
  return `https://${bucket}.s3.${region}.amazonaws.com/${encodedKey}`;
}

export function createDramaImageUrls(
  images: DramaImageStorageKeys,
  environment: NodeJS.ProcessEnv = process.env,
): DramaImageUrls {
  return {
    poster: images.poster ? publicImageUrl(images.poster, environment) : null,
    posterLandscape: images.posterLandscape ? publicImageUrl(images.posterLandscape, environment) : null,
    homeHero: images.homeHero ? publicImageUrl(images.homeHero, environment) : null,
    detailCover: images.detailCover ? publicImageUrl(images.detailCover, environment) : null,
    campaigns: images.campaigns.flatMap((storageKey) => {
      const url = publicImageUrl(storageKey, environment);
      return url ? [url] : [];
    }),
  };
}
