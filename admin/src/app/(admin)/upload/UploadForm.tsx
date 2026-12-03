"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";

import { Icon } from "@/components/Icon";
import { Field, Panel } from "@/components/ui";
import ui from "@/components/ui.module.css";
import type { UploadOptions } from "@/lib/upload";
import {
  UPLOAD_FIELD_LABELS,
  UPLOAD_FILE_RULES,
  validateUpload,
  type FileMeta,
  type UploadField,
  type UploadInput,
} from "@/lib/uploadValidation";
import { abortUpload, prepareUpload, saveUpload, type SavedUpload } from "./actions";
import styles from "./upload.module.css";

type Mode = UploadInput["mode"];
type Phase = "idle" | "preparing" | "uploading" | "saving";

const emptyForm = {
  projectTitle: "",
  companyUuid: "",
  genreId: "",
  description: "",
  poster: null as File | null,
  /** null shows the next free number for the chosen project. */
  episodeNumber: null as string | null,
  campaignTitle: "",
  video: null as File | null,
  durationMs: "",
  cover: null as File | null,
  price: "0",
  releaseAt: "",
};
type Form = typeof emptyForm;

const fileMeta = (file: File | null): FileMeta | null => (file ? { name: file.name, type: file.type, size: file.size } : null);
const imageAccept = `${UPLOAD_FILE_RULES.image.extension},${UPLOAD_FILE_RULES.image.contentType}`;
const videoAccept = `${UPLOAD_FILE_RULES.video.extension},${UPLOAD_FILE_RULES.video.contentType}`;

/** PUTs the file straight to S3. XMLHttpRequest rather than fetch, because fetch reports no upload progress. */
function putFile(url: string, file: File, contentType: string, onProgress: (loaded: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`PUT ${request.status}`)));
    request.onerror = () => reject(new Error("PUT failed"));
    request.send(file);
  });
}

const formatFileSize = (size: number) =>
  size >= 1_048_576 ? `${(size / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;

/** Duration in ms as text, or "" when the browser cannot read it. Only the file's metadata is read. */
function readDurationMs(file: File) {
  return new Promise<string>((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    const finish = (durationMs: string) => {
      URL.revokeObjectURL(url);
      resolve(durationMs);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () =>
      finish(Number.isFinite(video.duration) && video.duration > 0 ? String(Math.round(video.duration * 1000)) : "");
    video.onerror = () => finish("");
    video.src = url;
  });
}

// Stable, so the heading takes focus once when the success view appears and not on later renders.
const focusOnMount = (node: HTMLElement | null) => node?.focus();

function Choice({ name, value, label, checked, onChange }: {
  name: string;
  value: string;
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className={`${styles.choice} ${checked ? styles.choiceSelected : ""}`}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className={styles.choiceInput} />
      {label}
    </label>
  );
}

function FileField({ id, label, accept, required, error, hint, file, onPick }: {
  id: string;
  label: string;
  accept: string;
  required?: boolean;
  error?: string;
  hint?: string;
  file: File | null;
  onPick: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <Field label={label} required={required} error={error} hint={hint}>
      <div className={ui.row}>
        {/* No name attribute: the file goes straight to S3, never through the server action. */}
        <input
          ref={input}
          type="file"
          accept={accept}
          hidden
          onChange={(event) => {
            const picked = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (picked) onPick(picked);
          }}
        />
        <button
          type="button"
          aria-describedby={`${id}-file`}
          className={`${ui.button} ${ui.buttonSecondary}`}
          onClick={() => input.current?.click()}
        >
          {label} 선택
        </button>
        <span id={`${id}-file`} className={`${ui.muted} ${styles.fileName}`}>
          {file ? `${file.name} · ${formatFileSize(file.size)}` : "선택한 파일 없음"}
        </span>
      </div>
    </Field>
  );
}

export function UploadForm({ options, initialProjectUuid, range, releasePlaceholder }: {
  options: UploadOptions;
  initialProjectUuid?: string;
  range: number;
  releasePlaceholder: string;
}) {
  const [state, setState] = useState<SavedUpload>({});
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  // Fixed at submit: the refreshed page shows the next free episode number afterwards.
  const [savedSummary, setSavedSummary] = useState("");
  const [mode, setMode] = useState<Mode>(initialProjectUuid ? "existing" : "new");
  const [projectUuid, setProjectUuid] = useState(initialProjectUuid ?? "");
  const [form, setForm] = useState(emptyForm);
  // Field errors show from the first submit on, judged against the time of the latest submit.
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  // Server errors describe the input that was sent, so they stop showing once a field changes.
  const [sentInput, setSentInput] = useState<string | null>(null);
  const latestVideo = useRef<File | null>(null);

  const project = mode === "existing" ? options.projects.find((item) => item.uuid === projectUuid) : undefined;
  const takenNumbers = project?.episodeNumbers ?? [];
  const episodeNumber = form.episodeNumber ?? String(Math.max(0, ...takenNumbers) + 1);
  const input: UploadInput = {
    mode,
    projectTitle: form.projectTitle,
    companyUuid: form.companyUuid,
    genreId: form.genreId,
    description: form.description,
    poster: fileMeta(form.poster),
    projectUuid,
    episodeNumber,
    campaignTitle: form.campaignTitle,
    video: fileMeta(form.video),
    durationMs: form.durationMs,
    cover: fileMeta(form.cover),
    price: form.price,
    releaseAt: form.releaseAt,
  };
  const serverErrors = sentInput === JSON.stringify(input) ? state.errors : undefined;
  const errors = { ...serverErrors, ...(checkedAt ? validateUpload(input, takenNumbers, checkedAt) : {}) };
  const errorKeys = (Object.keys(UPLOAD_FIELD_LABELS) as UploadField[]).filter((key) => errors[key]);
  const saved = state.saved;

  const update = (values: Partial<Form>) => setForm((previous) => ({ ...previous, ...values }));

  async function pickVideo(file: File) {
    latestVideo.current = file;
    update({ video: file, durationMs: "" });
    const durationMs = await readDurationMs(file);
    if (latestVideo.current === file) update({ durationMs });
  }

  // 1) the server validates and returns presigned PUT URLs, 2) the browser uploads each file to S3,
  // 3) the server checks the objects and writes the rows. A failed upload removes what reached S3.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phase !== "idle") return;
    const now = new Date();
    setCheckedAt(now);
    if (Object.keys(validateUpload(input, takenNumbers, now)).length) return;
    setSentInput(JSON.stringify(input));
    setState({});
    setPhase("preparing");
    try {
      const prepared = await prepareUpload(input);
      if (!prepared.plan || !prepared.uploads) {
        setState(prepared);
        return;
      }
      setPhase("uploading");
      const files = { poster: form.poster, video: form.video, cover: form.cover };
      const total = prepared.uploads.reduce((sum, upload) => sum + (files[upload.field]?.size ?? 0), 0);
      let done = 0;
      try {
        for (const upload of prepared.uploads) {
          const file = files[upload.field];
          if (!file) throw new Error(`Missing ${upload.field}`);
          await putFile(upload.url, file, upload.contentType, (loaded) =>
            setProgress(Math.floor(((done + loaded) / total) * 100)),
          );
          done += file.size;
        }
      } catch (error) {
        console.error(error);
        void abortUpload(prepared.plan);
        setState({ message: "파일을 올리지 못했어요. 네트워크를 확인하고 다시 저장해 주세요." });
        return;
      }
      setPhase("saving");
      setSavedSummary(`${episodeNumber}화 ${form.campaignTitle.trim()} · ${form.video?.name ?? ""}`);
      setState(await saveUpload(prepared.plan));
    } catch (error) {
      console.error(error);
      setState({ message: "저장하지 못했어요. 잠시 후 다시 시도해 주세요." });
    } finally {
      setPhase("idle");
      setProgress(0);
    }
  }

  function reset() {
    latestVideo.current = null;
    setForm(emptyForm);
    setCheckedAt(null);
    setSentInput(null);
    setState({});
  }

  if (saved) {
    return (
      <Panel>
        <div className={ui.row}>
          <span className={styles.successIcon}><Icon name="check-circle" size={22} /></span>
          <h2 ref={focusOnMount} tabIndex={-1} className={styles.successTitle}>저장했어요</h2>
        </div>
        <p>{`${saved.projectTitle} · ${savedSummary}`}</p>
        <p className={ui.muted}>
          파일을 올리고 공개 예정 상태로 저장했어요. 앱에는 아직 보이지 않아요. 프로젝트 화면에서 공개하거나, 공개 예정
          일시가 지나면 자동 공개 작업이 공개해요.
        </p>
        <div className={ui.row}>
          <Link href={`/projects/${saved.projectUuid}?range=${range}`} className={ui.button}>프로젝트 보기</Link>
          <Link href={`/?range=${range}`} className={`${ui.button} ${ui.buttonSecondary}`}>프로젝트 목록으로</Link>
          <button type="button" className={`${ui.button} ${ui.buttonGhost}`} onClick={reset}>다시 입력하기</button>
        </div>
      </Panel>
    );
  }

  return (
    <form onSubmit={submit} noValidate className={styles.form}>
      <p className={ui.muted}>* 표시는 필수 항목이에요.</p>
      <div role="radiogroup" aria-label="업로드 유형" className={ui.row}>
        <Choice name="mode" value="new" label="새 프로젝트" checked={mode === "new"} onChange={() => setMode("new")} />
        <Choice
          name="mode"
          value="existing"
          label="기존 프로젝트에 캠페인 추가"
          checked={mode === "existing"}
          onChange={() => setMode("existing")}
        />
      </div>

      <Panel title="프로젝트">
        {mode === "new" ? (
          <>
            <Field label="제목" htmlFor="projectTitle" required error={errors.projectTitle}>
              <input
                id="projectTitle"
                name="projectTitle"
                required
                value={form.projectTitle}
                onChange={(event) => update({ projectTitle: event.target.value })}
                placeholder="예: 마지막 신호"
                className={ui.input}
              />
            </Field>
            <Field label="제작사" htmlFor="companyUuid" required error={errors.company}>
              <select
                id="companyUuid"
                name="companyUuid"
                required
                value={form.companyUuid}
                onChange={(event) => update({ companyUuid: event.target.value })}
                className={ui.input}
              >
                <option value="">제작사 선택</option>
                {options.companies.map((company) => (
                  <option key={company.uuid} value={company.uuid}>{company.name}</option>
                ))}
              </select>
            </Field>
            <Field label="장르" required error={errors.genre}>
              <div role="radiogroup" aria-label="장르" aria-required="true" className={ui.row}>
                {options.genres.map((genre) => (
                  <Choice
                    key={genre.id}
                    name="genreId"
                    value={String(genre.id)}
                    label={genre.name}
                    checked={form.genreId === String(genre.id)}
                    onChange={() => update({ genreId: String(genre.id) })}
                  />
                ))}
              </div>
            </Field>
            <Field label="소개" htmlFor="description" error={errors.description}>
              <textarea
                id="description"
                name="description"
                value={form.description}
                onChange={(event) => update({ description: event.target.value })}
                className={ui.input}
              />
            </Field>
            <FileField
              id="poster"
              label="포스터 이미지"
              accept={imageAccept}
              required
              error={errors.poster}
              hint="WebP · 10MB 이하"
              file={form.poster}
              onPick={(file) => update({ poster: file })}
            />
          </>
        ) : (
          <Field label="프로젝트" htmlFor="projectUuid" required error={errors.project}>
            <select
              id="projectUuid"
              name="projectUuid"
              required
              value={projectUuid}
              onChange={(event) => {
                setProjectUuid(event.target.value);
                update({ episodeNumber: null });
              }}
              className={ui.input}
            >
              <option value="">프로젝트 선택</option>
              {options.projects.map((item) => (
                <option key={item.uuid} value={item.uuid}>{item.title}</option>
              ))}
            </select>
          </Field>
        )}
      </Panel>

      <Panel title="캠페인">
        <Field label="회차 번호" htmlFor="episodeNumber" required error={errors.episodeNumber}>
          <input
            id="episodeNumber"
            name="episodeNumber"
            inputMode="numeric"
            required
            value={episodeNumber}
            onChange={(event) => update({ episodeNumber: event.target.value })}
            className={ui.input}
          />
        </Field>
        <Field label="캠페인 제목" htmlFor="campaignTitle" required error={errors.campaignTitle}>
          <input
            id="campaignTitle"
            name="campaignTitle"
            required
            value={form.campaignTitle}
            onChange={(event) => update({ campaignTitle: event.target.value })}
            className={ui.input}
          />
        </Field>
        <FileField
          id="video"
          label="영상 파일"
          accept={videoAccept}
          required
          error={errors.video}
          hint="MP4 · 500MB 이하"
          file={form.video}
          onPick={pickVideo}
        />
        <FileField
          id="cover"
          label="표지 이미지"
          accept={imageAccept}
          error={errors.cover}
          hint="WebP · 10MB 이하"
          file={form.cover}
          onPick={(file) => update({ cover: file })}
        />
        <Field label="가격 포인트" htmlFor="price" required error={errors.price} hint="0이면 무료 회차예요.">
          <input
            id="price"
            name="price"
            inputMode="numeric"
            required
            value={form.price}
            onChange={(event) => update({ price: event.target.value })}
            className={ui.input}
          />
        </Field>
        <Field
          label="공개 예정 일시"
          htmlFor="releaseAt"
          required
          error={errors.releaseAt}
          hint="YYYY-MM-DD HH:mm (KST)"
        >
          <input
            id="releaseAt"
            name="releaseAt"
            required
            autoComplete="off"
            value={form.releaseAt}
            onChange={(event) => update({ releaseAt: event.target.value })}
            placeholder={releasePlaceholder}
            className={ui.input}
          />
        </Field>
      </Panel>

      <div className={ui.row}>
        <button type="submit" disabled={phase !== "idle"} className={ui.button}>
          {phase === "preparing"
            ? "준비하는 중…"
            : phase === "uploading"
              ? `파일 올리는 중… ${progress}%`
              : phase === "saving"
                ? "저장하는 중…"
                : "저장하기"}
        </button>
        <p aria-live="polite" className={styles.errorSummary}>
          {errorKeys.length
            ? `확인이 필요한 항목 ${errorKeys.length}개: ${errorKeys.map((key) => UPLOAD_FIELD_LABELS[key]).join(", ")}`
            : state.message}
        </p>
      </div>
    </form>
  );
}
