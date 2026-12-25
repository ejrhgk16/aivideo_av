import Link from "next/link";

import { Page, Panel, PeekaMascot } from "@/components/ui";
import ui from "@/components/ui.module.css";

export default function NotFound() {
  return (
    <main className={ui.main}>
      <Page title="페이지를 찾지 못했어요" sampleNotice={false} narrow>
        <Panel>
          <div className={ui.withPeeka}>
            <PeekaMascot slot="empty" size={68} />
            <p className={ui.muted}>주소가 바뀌었거나 삭제된 항목이에요.</p>
          </div>
          <div className={ui.row}>
            <Link href="/" className={ui.button}>프로젝트 목록으로</Link>
          </div>
        </Panel>
      </Page>
    </main>
  );
}
