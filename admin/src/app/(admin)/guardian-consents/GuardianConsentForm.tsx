"use client";

import { useState, useTransition } from "react";

import { Field } from "@/components/ui";
import ui from "@/components/ui.module.css";
import type { PendingGuardianConsentRow } from "@/lib/guardianConsents";
import { GUARDIAN_EVIDENCE_MAX_LENGTH, grantConsentConfirmMessage } from "@/lib/guardianConsentValidation";
import { confirmGuardianConsent, type GrantConsentResult } from "./actions";

/**
 * 증빙 메모와 함께 회원 한 명을 동의 완료로 바꾼다. 메모는 필수이고(무엇을 근거로 확인했는지), 확인창을 한 번
 * 거친다. 처리 규칙과 기록은 `grantGuardianConsent`가 한 트랜잭션으로 남긴다.
 */
export function GuardianConsentForm({ member }: { member: PendingGuardianConsentRow }) {
  const [evidenceNote, setEvidenceNote] = useState("");
  const [result, setResult] = useState<GrantConsentResult>({});
  const [pending, startTransition] = useTransition();
  const fieldId = `guardian-consent-${member.uuid}`;
  const memberName = member.displayName ?? member.loginId ?? member.uuid;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!window.confirm(grantConsentConfirmMessage(memberName))) return;
    setResult({});
    startTransition(async () => {
      setResult(
        await confirmGuardianConsent({
          userUuid: member.uuid,
          previousStatus: member.guardianConsentStatus,
          evidenceNote,
        }),
      );
    });
  };

  return (
    <form onSubmit={submit} noValidate className={ui.field}>
      <Field
        label="증빙 메모"
        htmlFor={fieldId}
        required
        error={result.errors?.evidenceNote}
        hint="누가(보호자 관계·이름), 어떻게(통화·문자·서면 등), 무엇을 확인했는지 적어 주세요. 처리 기록에 그대로 남아요."
      >
        <textarea
          id={fieldId}
          className={ui.input}
          value={evidenceNote}
          maxLength={GUARDIAN_EVIDENCE_MAX_LENGTH}
          aria-invalid={result.errors?.evidenceNote ? true : undefined}
          placeholder="예: 2026-12-05 14:10 보호자(모)와 등록된 번호로 통화, 미성년 자녀의 유료 기능 이용에 동의함을 확인"
          onChange={(event) => setEvidenceNote(event.target.value)}
        />
      </Field>
      <div className={ui.row}>
        <button type="submit" className={ui.button} disabled={pending}>
          {pending ? "처리 중…" : "동의 확인(GRANTED)"}
        </button>
        <p className={ui.small}>
          {evidenceNote.trim().length}/{GUARDIAN_EVIDENCE_MAX_LENGTH}자 · 되돌릴 수 없어요
        </p>
      </div>
      <p aria-live="polite" className={result.granted ? ui.hint : ui.error}>
        {result.granted ? "동의 완료로 기록했어요. 기록은 아래 최근 처리에 남아요." : result.message}
      </p>
    </form>
  );
}
