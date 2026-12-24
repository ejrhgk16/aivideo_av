"use client";

import { Page, Panel, PeekaMascot } from "@/components/ui";
import ui from "@/components/ui.module.css";

// A screen that failed to load keeps the admin shell. The details stay in the server log, not on screen.
export default function AdminError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <Page title="화면을 불러오지 못했어요" sampleNotice={false} narrow>
      <Panel>
        <div className={ui.withPeeka}>
          <PeekaMascot slot="empty" size={68} />
          <p role="alert" className={ui.muted}>
            잠시 후 다시 시도해 주세요. 계속되면 데이터베이스와 저장소 연결 상태를 확인해 주세요.
          </p>
        </div>
        <div className={ui.row}>
          <button type="button" className={ui.button} onClick={retry}>다시 시도</button>
        </div>
      </Panel>
    </Page>
  );
}
