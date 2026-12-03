import { kstDateTime } from "@/lib/metrics";

/** What the browser reports about a picked file. The server checks the uploaded object again with HeadObject. */
export type FileMeta = { name: string; type: string; size: number };

/** Upload form values, the same on the client (form state) and the server (server action argument). */
export type UploadInput = {
  mode: "new" | "existing";
  projectTitle: string;
  companyUuid: string;
  genreId: string;
  description: string;
  poster: FileMeta | null;
  projectUuid: string;
  episodeNumber: string;
  campaignTitle: string;
  video: FileMeta | null;
  durationMs: string;
  cover: FileMeta | null;
  price: string;
  releaseAt: string;
};

/** Error keys in form order, so the error summary lists them top to bottom. */
export const UPLOAD_FIELD_LABELS = {
  projectTitle: "프로젝트 제목",
  company: "제작사",
  genre: "장르",
  description: "프로젝트 소개",
  poster: "포스터 이미지",
  project: "프로젝트",
  episodeNumber: "회차 번호",
  campaignTitle: "캠페인 제목",
  video: "영상 파일",
  cover: "표지 이미지",
  price: "가격 포인트",
  releaseAt: "공개 예정 일시",
};
export type UploadField = keyof typeof UPLOAD_FIELD_LABELS;
export type UploadErrors = Partial<Record<UploadField, string>>;

export const TITLE_MAX_LENGTH = 150;
// dramas.synopsis is a TEXT column: 65,535 bytes of UTF-8.
const TEXT_MAX_BYTES = 65_535;
// episode_number, duration_ms and price_points are INT columns.
const MAX_INT = 2_147_483_647;
/** duration_ms comes from the browser's video metadata, so it is only accepted up to this sane length. */
export const MAX_DURATION_MS = 3 * 60 * 60 * 1000;

const MB = 1024 * 1024;
/**
 * Storage keys end in .webp and .mp4 (src/lib/mediaKeys.ts), so only those formats are accepted rather than
 * converting PNG/JPG on the server. The object is stored with contentType, whatever the browser reported.
 */
export const UPLOAD_FILE_RULES = {
  image: { extension: ".webp", types: ["image/webp", ""], contentType: "image/webp", maxBytes: 10 * MB, format: "WebP" },
  video: { extension: ".mp4", types: ["video/mp4", ""], contentType: "video/mp4", maxBytes: 500 * MB, format: "MP4" },
} as const;
type FileRule = (typeof UPLOAD_FILE_RULES)[keyof typeof UPLOAD_FILE_RULES];

/** Error for a picked file that does not match rule, or undefined. label is the field name with its particle. */
function fileError(file: FileMeta, rule: FileRule, label: string): string | undefined {
  if (!file.name.toLowerCase().endsWith(rule.extension) || !(rule.types as readonly string[]).includes(file.type)) {
    return `${label} ${rule.format}(${rule.extension}) 파일만 올릴 수 있어요.`;
  }
  if (!Number.isSafeInteger(file.size) || file.size <= 0) return `${label} 비어 있어요. 다른 파일을 선택해 주세요.`;
  if (file.size > rule.maxBytes) return `${label} ${rule.maxBytes / MB}MB 이하로 올려 주세요.`;
}

const isInt = (text: string, pattern: RegExp) => pattern.test(text) && Number(text) <= MAX_INT;
/** Length as MySQL VARCHAR counts it: code points, not UTF-16 units. */
const charLength = (text: string) => [...text].length;

/** KST "YYYY-MM-DD HH:mm" to a UTC instant, or null when it is not a real date and time. */
export function parseReleaseAt(text: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(text)) return null;
  const instant = new Date(`${text.replace(" ", "T")}:00+09:00`);
  // Round-trip through KST so impossible dates such as 02-31 or 24:00 are rejected on every engine.
  return Number.isNaN(instant.getTime()) || kstDateTime(instant) !== text ? null : instant;
}

/** existingEpisodeNumbers belong to the chosen project; now is the moment the release time must come after. */
export function validateUpload(input: UploadInput, existingEpisodeNumbers: number[], now: Date): UploadErrors {
  const errors: UploadErrors = {};
  if (input.mode === "new") {
    const title = input.projectTitle.trim();
    if (!title) errors.projectTitle = "프로젝트 제목을 입력해 주세요.";
    else if (charLength(title) > TITLE_MAX_LENGTH) {
      errors.projectTitle = `프로젝트 제목은 ${TITLE_MAX_LENGTH}자 이하로 입력해 주세요.`;
    }
    if (!input.companyUuid) errors.company = "제작사를 선택해 주세요.";
    if (!input.genreId) errors.genre = "장르를 선택해 주세요.";
    if (new TextEncoder().encode(input.description.trim()).length > TEXT_MAX_BYTES) {
      errors.description = "소개는 더 짧게 입력해 주세요.";
    }
    if (!input.poster) errors.poster = "포스터 이미지를 선택해 주세요.";
    else {
      const error = fileError(input.poster, UPLOAD_FILE_RULES.image, "포스터 이미지는");
      if (error) errors.poster = error;
    }
  } else if (!input.projectUuid) errors.project = "캠페인을 추가할 프로젝트를 선택해 주세요.";

  if (!isInt(input.episodeNumber, /^[1-9]\d*$/)) errors.episodeNumber = "회차 번호는 1 이상의 숫자로 입력해 주세요.";
  else if (existingEpisodeNumbers.includes(Number(input.episodeNumber))) errors.episodeNumber = "이미 있는 회차 번호예요.";

  const campaignTitle = input.campaignTitle.trim();
  if (!campaignTitle) errors.campaignTitle = "캠페인 제목을 입력해 주세요.";
  else if (charLength(campaignTitle) > TITLE_MAX_LENGTH) {
    errors.campaignTitle = `캠페인 제목은 ${TITLE_MAX_LENGTH}자 이하로 입력해 주세요.`;
  }

  const videoError = input.video && fileError(input.video, UPLOAD_FILE_RULES.video, "영상은");
  if (!input.video) errors.video = "영상 파일을 선택해 주세요.";
  else if (videoError) errors.video = videoError;
  else if (!/^[1-9]\d*$/.test(input.durationMs)) errors.video = "영상 길이를 읽지 못했어요. 다른 파일을 선택해 주세요.";
  else if (Number(input.durationMs) > MAX_DURATION_MS) errors.video = "영상은 3시간 이하로 올려 주세요.";

  const coverError = input.cover && fileError(input.cover, UPLOAD_FILE_RULES.image, "표지 이미지는");
  if (coverError) errors.cover = coverError;

  if (!isInt(input.price, /^\d+$/)) errors.price = "가격은 0 이상의 숫자로 입력해 주세요.";

  const releaseAt = parseReleaseAt(input.releaseAt);
  if (!releaseAt) errors.releaseAt = "공개 예정 일시를 YYYY-MM-DD HH:mm 형식으로 입력해 주세요.";
  else if (releaseAt <= now) errors.releaseAt = "공개 예정 일시는 현재 시각 이후로 입력해 주세요.";
  return errors;
}

const readFileMeta = (value: unknown): FileMeta | null => {
  if (typeof value !== "object" || value === null) return null;
  const { name, type, size } = value as Record<string, unknown>;
  return typeof name === "string" && typeof type === "string" && typeof size === "number" ? { name, type, size } : null;
};

/** Server actions receive whatever the client sent, so every field is narrowed to its expected type here. */
export function readUploadInput(value: unknown): UploadInput {
  const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string) : "");
  return {
    mode: text("mode") === "existing" ? "existing" : "new",
    projectTitle: text("projectTitle"),
    companyUuid: text("companyUuid"),
    genreId: text("genreId"),
    description: text("description"),
    poster: readFileMeta(record.poster),
    projectUuid: text("projectUuid"),
    episodeNumber: text("episodeNumber"),
    campaignTitle: text("campaignTitle"),
    video: readFileMeta(record.video),
    durationMs: text("durationMs"),
    cover: readFileMeta(record.cover),
    price: text("price"),
    releaseAt: text("releaseAt"),
  };
}
