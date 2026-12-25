"use client";

import { useState, useTransition } from "react";

import { Field } from "@/components/ui";
import ui from "@/components/ui.module.css";
import { EVIDENCE_NOTE_MAX_LENGTH, readEvidenceNote } from "@/lib/guardianConsentValidation";
import { grantConsent, type GrantedGuardianConsent } from "./actions";

/** Evidence note and the grant button for one selected user. Asks before saving, because paid features open at once. */
export function GuardianConsentForm({ userUuid, userLabel }: { userUuid: string; userLabel: string }) {
  const [evidenceNote, setEvidenceNote] = useState("");
  const [result, setResult] = useState<GrantedGuardianConsent>({});
  const [pending, startTransition] = useTransition();
  const noteError = result.errors?.evidenceNote ?? result.errors?.userUuid;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const note = readEvidenceNote(evidenceNote);
    if ("error" in note) {
      setResult({ errors: { evidenceNote: note.error } });
      return;
    }
    if (!window.confirm(`${userLabel}의 보호자 동의를 완료로 기록할까요? 이 사용자는 바로 구매·광고 보상을 쓸 수 있고, 기록은 지울 수 없어요.`)) {
      return;
    }
    setResult({});
    startTransition(async () => setResult(await grantConsent({ userUuid, evidenceNote })));
  };

  if (result.granted) {
    return (
      <p role="status" className={ui.hint}>
        보호자 동의를 완료로 기록했어요. 아래 최근 기록에서 확인할 수 있어요.
      </p>
    );
  }

  return (
    <form onSubmit={submit} noValidate className={ui.field}>
      <Field
        label="증빙 메모"
        htmlFor="evidence-note"
        required
        error={noteError}
        hint={`어떤 확인 절차로 승인하는지 남겨요(예: 보호자 본인인증 완료, 접수 번호). ${evidenceNote.trim().length}/${EVIDENCE_NOTE_MAX_LENGTH}자`}
      >
        <textarea
          id="evidence-note"
          className={ui.input}
          rows={3}
          maxLength={EVIDENCE_NOTE_MAX_LENGTH}
          value={evidenceNote}
          disabled={pending}
          aria-invalid={noteError ? true : undefined}
          onChange={(event) => setEvidenceNote(event.target.value)}
        />
      </Field>
      <div className={ui.row}>
        <button type="submit" className={ui.button} disabled={pending}>
          {pending ? "기록 중…" : "보호자 동의 완료로 기록"}
        </button>
      </div>
      <p aria-live="polite" className={ui.error}>{result.message}</p>
    </form>
  );
}
