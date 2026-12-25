import Link from "next/link";

import { Page, Panel, PeekaMascot } from "@/components/ui";
import ui from "@/components/ui.module.css";
import { requireOperator } from "@/lib/auth";
import {
  consentRefusal,
  findConsentTarget,
  listConsentCandidates,
  listRecentConsentChanges,
  type ConsentTarget,
  type GuardianConsentStatus,
} from "@/lib/guardianConsents";
import { readUserUuid } from "@/lib/guardianConsentValidation";
import { GuardianConsentForm } from "./GuardianConsentForm";

const kstFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const statusText: Record<GuardianConsentStatus, string> = { NONE: "미동의", PENDING: "동의 요청", GRANTED: "동의 완료" };

const nameOf = (target: Pick<ConsentTarget, "displayName" | "loginId" | "uuid">) =>
  target.displayName ?? target.loginId ?? `${target.uuid.slice(0, 8)}…`;

export default async function GuardianConsentsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOperator();
  const raw = (await searchParams).userUuid;
  const query = typeof raw === "string" ? raw.trim() : "";
  const parsed = query ? readUserUuid(query) : null;
  const [target, candidates, changes] = await Promise.all([
    parsed && "value" in parsed ? findConsentTarget(parsed.value) : null,
    listConsentCandidates(),
    listRecentConsentChanges(),
  ]);
  const refused = target ? consentRefusal(target) : null;

  return (
    <Page title="보호자 동의" sampleNotice={false} narrow>
      <div className={ui.notice} role="note">
        <span className={ui.badge}>기록 필수</span>
        <p className={ui.noticeCopy}>
          만 14세 미만 사용자는 보호자 동의가 완료돼야 구매·광고 보상을 쓸 수 있어요. 실제 보호자 확인 절차를 거친
          사용자만 증빙 메모와 함께 완료로 기록하세요. 기록에는 운영자·이전 상태·시각이 남고 지울 수 없어요.
        </p>
      </div>

      <Panel title="사용자 찾기">
        <form method="get" className={ui.row}>
          <label htmlFor="user-uuid" className={ui.fieldLabel}>사용자 UUID</label>
          <input
            id="user-uuid"
            name="userUuid"
            className={ui.input}
            defaultValue={query}
            autoComplete="off"
            spellCheck={false}
            placeholder="00000000-0000-0000-0000-000000000000"
          />
          <button type="submit" className={`${ui.button} ${ui.buttonSecondary}`}>찾기</button>
        </form>
        {parsed && "error" in parsed ? <p role="alert" className={ui.error}>{parsed.error}</p> : null}
        {parsed && "value" in parsed && !target ? <p role="status" className={ui.muted}>이 UUID의 사용자를 찾지 못했어요.</p> : null}
      </Panel>

      {target ? (
        <Panel title={`선택한 사용자 · ${nameOf(target)}`} caption={target.uuid}>
          <p className={ui.muted}>
            {[
              `계정 ${target.accountType}`,
              `상태 ${target.status}`,
              `생년월일 ${target.birthDate ?? "미입력"}`,
              `보호자 동의 ${statusText[target.guardianConsentStatus] ?? target.guardianConsentStatus}`,
              target.guardianConsentUpdatedAt ? `변경 ${kstFormat.format(new Date(target.guardianConsentUpdatedAt))} (KST)` : null,
            ].filter(Boolean).join(" · ")}
          </p>
          {refused ? (
            <p role="status" className={ui.muted}>{refused}</p>
          ) : (
            <GuardianConsentForm key={target.uuid} userUuid={target.uuid} userLabel={nameOf(target)} />
          )}
        </Panel>
      ) : null}

      <Panel title="동의 대기 사용자" caption="만 14세 미만(KST) 활성 소비자 계정 중 동의 요청 먼저, 최근 가입 순 50명">
        {candidates.length ? (
          <div className={ui.tableScroll}>
            <table className={ui.table}>
              <caption className={ui.tableCaption}>보호자 동의가 완료되지 않은 사용자</caption>
              <thead>
                <tr>
                  <th scope="col">사용자</th>
                  <th scope="col">생년월일</th>
                  <th scope="col">동의 상태</th>
                  <th scope="col">가입</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((candidate) => (
                  <tr key={candidate.uuid}>
                    <td>
                      <Link href={`/guardian-consents?userUuid=${candidate.uuid}`} className={ui.crumbLink}>
                        {nameOf(candidate)}
                      </Link>
                    </td>
                    <td>{candidate.birthDate ?? "미입력"}</td>
                    <td>{statusText[candidate.guardianConsentStatus] ?? candidate.guardianConsentStatus}</td>
                    <td>{kstFormat.format(new Date(candidate.createdAt))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className={ui.withPeeka}>
            <PeekaMascot slot="strip" size={52} />
            <p className={ui.muted}>동의를 기다리는 만 14세 미만 사용자가 없어요.</p>
          </div>
        )}
      </Panel>

      <Panel title="최근 기록" caption="최근 20건">
        {changes.length ? (
          <div className={ui.tableScroll}>
            <table className={ui.table}>
              <caption className={ui.tableCaption}>보호자 동의 변경 기록</caption>
              <thead>
                <tr>
                  <th scope="col">시각(KST)</th>
                  <th scope="col">사용자</th>
                  <th scope="col">변경</th>
                  <th scope="col">운영자</th>
                  <th scope="col">증빙 메모</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((change) => (
                  <tr key={change.id}>
                    <td>{kstFormat.format(new Date(change.createdAt))}</td>
                    <td title={change.userUuid}>{change.userName ?? `${change.userUuid.slice(0, 8)}…`}</td>
                    <td>{`${statusText[change.previousStatus] ?? change.previousStatus} → ${statusText[change.status] ?? change.status}`}</td>
                    <td>{change.operatorName ?? "-"}</td>
                    <td>{change.evidenceNote}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={ui.muted}>아직 기록이 없어요.</p>
        )}
      </Panel>
    </Page>
  );
}
