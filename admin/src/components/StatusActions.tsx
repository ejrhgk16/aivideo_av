"use client";

import { useState, useTransition } from "react";

import { changeStatus, type StatusChange } from "@/app/(admin)/actions";
import ui from "./ui.module.css";

export type StatusAction = { change: StatusChange; label: string; confirm: string; secondary?: boolean };

/** Publish and cancel buttons. Each asks first, because the app shows or stops showing the content. */
export function StatusActions({ uuid, actions }: { uuid: string; actions: StatusAction[] }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  if (!actions.length) return null;

  const run = (action: StatusAction) => {
    if (!window.confirm(action.confirm)) return;
    setError(undefined);
    startTransition(async () => setError((await changeStatus(action.change, uuid)).error));
  };

  return (
    <div className={ui.row}>
      {actions.map((action) => (
        <button
          key={action.change}
          type="button"
          disabled={pending}
          onClick={() => run(action)}
          className={`${ui.button} ${action.secondary ? ui.buttonSecondary : ""}`}
        >
          {action.label}
        </button>
      ))}
      <p aria-live="polite" className={ui.error}>{error}</p>
    </div>
  );
}
