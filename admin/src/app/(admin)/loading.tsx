import { PeekaMascot } from "@/components/ui";
import ui from "@/components/ui.module.css";

// Shown inside the admin shell while a screen loads its data, so the sidebar stays usable.
export default function Loading() {
  return (
    <div className={ui.content} role="status" aria-live="polite">
      <div className={ui.withPeeka}>
        <PeekaMascot slot="loading" size={56} />
        <p className={ui.muted}>불러오는 중…</p>
      </div>
    </div>
  );
}
