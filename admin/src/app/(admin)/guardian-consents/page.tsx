import { Page, Panel } from "@/components/ui";
import ui from "@/components/ui.module.css";
import { requireOperator } from "@/lib/auth";
import { listGuardianConsentChanges, listPendingGuardianConsents } from "@/lib/guardianConsents";
import {
  GUARDIAN_CONSENT_AGE,
  guardianConsentStatusLabel,
  isUnderConsentAge,
  koreanAge,
} from "@/lib/guardianConsentValidation";
import { GuardianConsentForm } from "./GuardianConsentForm";

const kstFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  MEMBER: "회원",
  GUEST: "게스트",
  OPERATOR: "운영자",
  PARTNER: "파트너",
};

const birthLabel = (birthDate: string | null, now: Date) => {
  if (!birthDate) return "생년월일 없음(온보딩 미완료)";
  const age = koreanAge(birthDate, now);
  const under = isUnderConsentAge(birthDate, now) ? `만 ${age}세` : `만 ${age}세 · 이미 만 ${GUARDIAN_CONSENT_AGE}세 이상`;
  return `${birthDate} (${under})`;
};

export default async function GuardianConsentsPage() {
  await requireOperator();
  const [pending, changes] = await Promise.all([listPendingGuardianConsents(), listGuardianConsentChanges(20)]);
  const now = new Date();

  return (
    <Page title="보호자 동의" sampleNotice={false}>
      <div className={ui.notice} role="note">
        <span className={ui.badge}>만 {GUARDIAN_CONSENT_AGE}세 미만</span>
        <p className={ui.noticeCopy}>
          만 {GUARDIAN_CONSENT_AGE}세 미만 회원은 보호자 동의(GRANTED) 전까지 포인트 구매·광고 보상을 쓸 수 없어요.
          앱에서 보호자 확인을 요청한 회원(보호자 확인 대기)만 아래에 나오고, 실제로 보호자 확인을 마친 건만 증빙
          메모와 함께 동의 완료로 바꿔 주세요. 상태 변경과 기록(처리자·시각·이전 상태·증빙 메모)은 한 트랜잭션으로
          함께 저장되고, 화면에서는 되돌릴 수 없어요.
        </p>
      </div>

      {pending.length ? (
        pending.map((member) => (
          <Panel
            key={member.uuid}
            title={member.displayName ?? member.loginId ?? member.uuid}
            caption={`${ACCOUNT_TYPE_LABELS[member.accountType] ?? member.accountType} · ${member.uuid}`}
          >
            <div className={ui.row}>
              <p className={ui.small}>생년월일 {birthLabel(member.birthDate, now)}</p>
              <p className={ui.small}>
                확인 요청 {member.requestedAt ? `${kstFormat.format(new Date(member.requestedAt))} (KST)` : "시각 없음"}
              </p>
              <p className={ui.small}>현재 상태 {guardianConsentStatusLabel(member.guardianConsentStatus)}</p>
            </div>
            {!isUnderConsentAge(member.birthDate, now) ? (
              <p role="alert" className={ui.warning}>
                이미 만 {GUARDIAN_CONSENT_AGE}세 이상이에요. 동의 없이도 유료 기능을 쓸 수 있으니, 정말 필요한지 확인한
                뒤 처리해 주세요.
              </p>
            ) : null}
            <GuardianConsentForm member={member} />
          </Panel>
        ))
      ) : (
        <Panel>
          <p className={ui.muted}>보호자 확인을 기다리는 회원이 없어요. 앱에서 보호자 확인을 요청하면 여기에 나와요.</p>
        </Panel>
      )}

      <Panel title="최근 처리" caption="guardian_consent_changes에 남은 기록(최근 20건). 고치거나 지울 수 없어요.">
        {changes.length ? (
          <div className={ui.tableScroll}>
            <table className={ui.table}>
              <caption className={ui.tableCaption}>동의 처리 기록 {changes.length}건</caption>
              <thead>
                <tr>
                  <th scope="col">처리 시각 (KST)</th>
                  <th scope="col">회원</th>
                  <th scope="col">상태</th>
                  <th scope="col">증빙 메모</th>
                  <th scope="col">처리자</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((change) => (
                  <tr key={change.id}>
                    <td>{kstFormat.format(new Date(change.createdAt))}</td>
                    <td>{change.memberName}</td>
                    <td>
                      {guardianConsentStatusLabel(change.previousStatus)} → {guardianConsentStatusLabel(change.status)}
                    </td>
                    <td>{change.evidenceNote}</td>
                    <td>{change.operatorName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={ui.muted}>아직 동의 처리 기록이 없어요.</p>
        )}
      </Panel>
    </Page>
  );
}
