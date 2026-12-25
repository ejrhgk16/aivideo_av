// Same keys as back/src/content/mediaStorage.ts, which the app API and seed use. admin does not import back source
// (see _docs/ARCHITECTURE.md), so the three upload keys are repeated here; keep both files and their tests in step.

export const posterKey = (dramaUuid: string, imageUuid: string) => `dramas/${dramaUuid}/images/poster/${imageUuid}.webp`;

export const episodeCoverKey = (dramaUuid: string, episodeUuid: string, imageUuid: string) =>
  `dramas/${dramaUuid}/episodes/${episodeUuid}/images/${imageUuid}.webp`;

export const episodeVideoKey = (dramaUuid: string, episodeUuid: string, videoUuid: string) =>
  `dramas/${dramaUuid}/episodes/${episodeUuid}/videos/${videoUuid}.mp4`;
