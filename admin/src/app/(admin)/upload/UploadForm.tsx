"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";

import { Icon } from "@/components/Icon";
import { Field, Panel, PeekaMascot } from "@/components/ui";
import ui from "@/components/ui.module.css";
import { forgetPlan, rememberPlan, takeExpiredPlans } from "@/lib/pendingUploads";
import type { UploadOptions } from "@/lib/upload";
import {
  UPLOAD_FIELD_LABELS,
  UPLOAD_FILE_RULES,
  validateUpload,
  type FileMeta,
  type UploadField,
  type UploadInput,
} from "@/lib/uploadValidation";
import { abortUpload, createFileUploadUrl, prepareUpload, saveUpload, type SavedUpload } from "./actions";
import styles from "./upload.module.css";

type Mode = UploadInput["mode"];
type Phase = "idle" | "preparing" | "uploading" | "saving";
type UploadFileField = "poster" | "video" | "cover";

/** The plan a submit works from. Reused while the same input is sent again, so a retry keeps what already uploaded. */
type Plan = {
  token: string;
  exp: number;
  /** In upload order: the small images first, the video last. */
  uploads: { field: UploadFileField; contentType: string }[];
  input: string;
  uploaded: UploadFileField[];
};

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

/**
 * PUTs the file straight to S3. XMLHttpRequest rather than fetch, because fetch reports no upload progress. Aborting
 * the signal stops the transfer; the object is then simply missing and a retry sends this file again.
 */
function putFile(url: string, file: File, contentType: string, signal: AbortSignal, onProgress: (loaded: number) => void) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const settle = (finish: () => void) => {
      signal.removeEventListener("abort", abort);
      finish();
    };
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.onprogress = (event) => onProgress(Math.min(event.loaded, file.size));
    request.onload = () =>
      settle(() => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`PUT ${request.status}`))));
    request.onerror = () => settle(() => reject(new Error("PUT failed")));
    request.onabort = () => settle(() => reject(signal.reason));
    signal.addEventListener("abort", abort);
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

function FileField({ id, label, accept, required, disabled, error, hint, file, onPick }: {
  id: string;
  label: string;
  accept: string;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  hint?: string;
  file: File | null;
  onPick: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (disabled) return;
    event.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) onPick(dropped);
  }

  return (
    <Field label={label} required={required} error={error} hint={hint}>
      <div
        className={`${styles.dropZone} ${dragging ? styles.dropZoneActive : ""} ${disabled ? styles.dropZoneDisabled : ""}`}
        onDragEnter={handleDragOver}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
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
          <Icon name="upload" size={16} />
          {label} 선택
        </button>
        <span id={`${id}-file`} className={`${ui.muted} ${styles.fileName}`}>
          {dragging
            ? "여기에 파일을 놓아주세요"
            : file
              ? `${file.name} · ${formatFileSize(file.size)}`
              : "파일을 끌어다 놓거나 버튼을 눌러 선택하세요"}
        </span>
      </div>
    </Field>
  );
}

export function UploadForm({ options, initialProjectUuid, range, minReleaseAt }: {
  options: UploadOptions;
  initialProjectUuid?: string;
  range: number;
  minReleaseAt: string;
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
  // The file being sent now, with its own percent next to the overall one on the button.
  const [fileProgress, setFileProgress] = useState<{ field: UploadFileField; index: number; count: number; percent: number } | null>(
    null,
  );
  const latestVideo = useRef<File | null>(null);
  const plan = useRef<Plan | null>(null);
  // The running submit's cancel switch.
  const cancel = useRef<AbortController | null>(null);
  const busy = phase !== "idle";

  // Objects of a plan this browser made earlier are removed once it expires; until then a retry can still use them.
  useEffect(() => {
    for (const { token } of takeExpiredPlans(window.localStorage, Date.now())) void abortUpload(token);
  }, []);

  // Closing or reloading the tab mid-upload asks first. Leaving the screen stops the transfer.
  useEffect(() => {
    if (!busy) return;
    const running = cancel;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      running.current?.abort();
    };
  }, [busy]);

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

  // 1) the server validates and returns a plan plus the upload order, 2) the browser asks for one presigned PUT URL
  // per file and uploads it, small images first, 3) the server checks the objects and writes the rows. A failed
  // attempt keeps what reached S3 and a retry with the same plan sends only the files that did not arrive.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phase !== "idle") return;
    const now = new Date();
    setCheckedAt(now);
    if (Object.keys(validateUpload(input, takenNumbers, now)).length) return;
    setSentInput(JSON.stringify(input));
    setState({});
    const controller = new AbortController();
    cancel.current = controller;
    // Server actions cannot be stopped midway, so a cancel pressed during one takes effect right after it returns.
    const stopIfCancelled = () => controller.signal.throwIfAborted();
    try {
      let current = plan.current;
      if (!current || current.input !== JSON.stringify(input) || current.exp <= now.getTime()) {
        setPhase("preparing");
        const prepared = await prepareUpload(input);
        if (!prepared.plan || !prepared.uploads || !prepared.exp) {
          setState({ errors: prepared.errors, message: prepared.message });
          return;
        }
        current = { token: prepared.plan, exp: prepared.exp, uploads: prepared.uploads, input: JSON.stringify(input), uploaded: [] };
        plan.current = current;
        rememberPlan(window.localStorage, { token: current.token, exp: current.exp });
      }
      stopIfCancelled();
      const uploading = current;
      setPhase("uploading");
      const files: Record<UploadFileField, File | null> = { poster: form.poster, video: form.video, cover: form.cover };
      const total = uploading.uploads.reduce((sum, upload) => sum + (files[upload.field]?.size ?? 0), 0);
      let done = uploading.uploads.reduce(
        (sum, upload) => sum + (uploading.uploaded.includes(upload.field) ? (files[upload.field]?.size ?? 0) : 0),
        0,
      );
      for (const [index, upload] of uploading.uploads.entries()) {
        const file = files[upload.field];
        if (!file) throw new Error(`Missing ${upload.field}`);
        if (uploading.uploaded.includes(upload.field)) continue;
        const showFile = (loaded: number) =>
          setFileProgress({
            field: upload.field,
            index: index + 1,
            count: uploading.uploads.length,
            percent: file.size ? Math.floor((loaded / file.size) * 100) : 100,
          });
        showFile(0);
        // A URL is made for this one file right now, so it is still valid when the browser sends it.
        const issued = await createFileUploadUrl(uploading.token, upload.field);
        stopIfCancelled();
        if (!issued.url) {
          if (uploading.exp <= Date.now()) {
            forgetPlan(window.localStorage, uploading.token);
            plan.current = null;
          }
          setState({ message: issued.message ?? "업로드 준비가 만료됐어요. 다시 저장해 주세요." });
          return;
        }
        await putFile(issued.url, file, upload.contentType, controller.signal, (loaded) => {
          showFile(loaded);
          setProgress(Math.floor(((done + loaded) / total) * 100));
        });
        done += file.size;
        uploading.uploaded.push(upload.field);
      }
      stopIfCancelled();
      setFileProgress(null);
      setPhase("saving");
      setSavedSummary(`${episodeNumber}화 ${form.campaignTitle.trim()} · ${form.video?.name ?? ""}`);
      const result = await saveUpload(uploading.token);
      if (result.saved) {
        forgetPlan(window.localStorage, uploading.token);
        plan.current = null;
      }
      setState(result);
    } catch (error) {
      // The files that reached S3 stay, so the next press continues from them instead of starting over.
      if (controller.signal.aborted) {
        setState({ message: "업로드를 취소했어요. 다시 저장하면 이미 올라간 파일은 건너뛰고 이어서 올려요." });
      } else {
        console.error(error);
        setState({ message: "파일을 올리지 못했어요. 네트워크를 확인하고 다시 저장해 주세요. 이미 올라간 파일은 다시 올리지 않아요." });
      }
    } finally {
      cancel.current = null;
      setPhase("idle");
      setProgress(0);
      setFileProgress(null);
    }
  }

  function reset() {
    latestVideo.current = null;
    plan.current = null;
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
    <form onSubmit={submit} noValidate aria-busy={busy} className={styles.form}>
      {/* Disabled as a whole while sending, so the files and values being uploaded cannot change underneath it. */}
      <fieldset disabled={busy} className={styles.fields}>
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
                disabled={busy}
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
            disabled={busy}
            error={errors.video}
            hint="MP4 · 500MB 이하"
            file={form.video}
            onPick={pickVideo}
          />
          <FileField
            id="cover"
            label="표지 이미지"
            accept={imageAccept}
            disabled={busy}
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
            hint="클릭해 달력에서 날짜와 시간을 선택하세요 (한국 시간 KST)"
          >
            <input
              id="releaseAt"
              name="releaseAt"
              type="datetime-local"
              required
              min={minReleaseAt}
              value={form.releaseAt.replace(" ", "T")}
              onChange={(event) => update({ releaseAt: event.target.value.replace("T", " ") })}
              onClick={(event) => {
                try {
                  event.currentTarget.showPicker?.();
                } catch {
                  // Some browsers disallow showPicker or already have the picker open.
                }
              }}
              className={`${ui.input} ${styles.dateTimeInput}`}
            />
          </Field>
        </Panel>
      </fieldset>

      {fileProgress ? (
        <div className={`${ui.notice} ${ui.withPeeka}`}>
          <PeekaMascot slot="loading" size={56} />
          <div className={styles.fileProgress}>
            <label htmlFor="upload-file-progress" className={ui.small}>
              {`${fileProgress.index}/${fileProgress.count} ${UPLOAD_FIELD_LABELS[fileProgress.field]} ${fileProgress.percent}%`}
            </label>
            <progress id="upload-file-progress" max={100} value={fileProgress.percent} className={styles.progressBar} />
          </div>
        </div>
      ) : null}

      <div className={ui.row}>
        <button type="submit" disabled={busy} className={ui.button}>
          {phase === "preparing"
            ? "준비하는 중…"
            : phase === "uploading"
              ? `파일 올리는 중… ${progress}%`
              : phase === "saving"
                ? "저장하는 중…"
                : "저장하기"}
        </button>
        {/* Saving writes the rows on the server in one go, so it cannot be cancelled. */}
        {phase === "preparing" || phase === "uploading" ? (
          <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={() => cancel.current?.abort()}>
            업로드 취소
          </button>
        ) : null}
        <p aria-live="polite" className={styles.errorSummary}>
          {errorKeys.length
            ? `확인이 필요한 항목 ${errorKeys.length}개: ${errorKeys.map((key) => UPLOAD_FIELD_LABELS[key]).join(", ")}`
            : state.message}
        </p>
      </div>
    </form>
  );
}
