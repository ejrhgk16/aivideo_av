"use client";

import { useState, useTransition } from "react";

import { Field } from "@/components/ui";
import ui from "@/components/ui.module.css";
import type { AdRewardOfferRow } from "@/lib/adRewards";
import {
  AD_REWARD_LIMITS,
  AD_UNIT_PLATFORMS,
  adUnitWarning,
  rewardPointsConfirmMessage,
  type AdRewardOfferInput,
} from "@/lib/adRewardValidation";
import { saveAdRewardOffer, type SavedAdRewardOffer } from "./actions";

const kstFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

const UNIT_HINT = "AdMob 콘솔의 보상형 광고 단위 ID(ca-app-pub-…/…). 비우면 그 플랫폼에는 이 상품이 나오지 않아요.";

/** One offer's editable values. code is shown as the panel title and cannot change. */
export function AdRewardOfferForm({ offer }: { offer: AdRewardOfferRow }) {
  const [input, setInput] = useState<AdRewardOfferInput>({
    rewardPoints: String(offer.rewardPoints),
    dailyLimit: String(offer.dailyLimit),
    isActive: offer.isActive,
    adUnitIdAndroid: offer.adUnitIdAndroid ?? "",
    adUnitIdIos: offer.adUnitIdIos ?? "",
  });
  const [result, setResult] = useState<SavedAdRewardOffer>({});
  const [pending, startTransition] = useTransition();
  const id = (field: string) => `${offer.uuid}-${field}`;
  const warning = adUnitWarning(input.isActive, input);
  const nextPoints = input.rewardPoints.trim();

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (nextPoints !== String(offer.rewardPoints) && !window.confirm(rewardPointsConfirmMessage(nextPoints))) {
      return;
    }
    setResult({});
    startTransition(async () => setResult(await saveAdRewardOffer(offer.uuid, input)));
  };

  return (
    <form onSubmit={submit} noValidate className={ui.field}>
      <div className={ui.row}>
        {(["rewardPoints", "dailyLimit"] as const).map((field) => (
          <Field
            key={field}
            label={AD_REWARD_LIMITS[field].label}
            htmlFor={id(field)}
            required
            error={result.errors?.[field]}
            hint={`${AD_REWARD_LIMITS[field].min}~${AD_REWARD_LIMITS[field].max.toLocaleString("ko-KR")}`}
          >
            <input
              id={id(field)}
              className={ui.input}
              type="number"
              inputMode="numeric"
              min={AD_REWARD_LIMITS[field].min}
              max={AD_REWARD_LIMITS[field].max}
              step={1}
              value={input[field]}
              aria-invalid={result.errors?.[field] ? true : undefined}
              onChange={(event) => setInput({ ...input, [field]: event.target.value })}
            />
          </Field>
        ))}
      </div>
      <div className={ui.row}>
        {(Object.keys(AD_UNIT_PLATFORMS) as (keyof typeof AD_UNIT_PLATFORMS)[]).map((field) => (
          <Field
            key={field}
            label={AD_UNIT_PLATFORMS[field].label}
            htmlFor={id(field)}
            error={result.errors?.[field]}
            hint={UNIT_HINT}
          >
            <input
              id={id(field)}
              className={ui.input}
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="ca-app-pub-0000000000000000/0000000000"
              maxLength={100}
              value={input[field]}
              aria-invalid={result.errors?.[field] ? true : undefined}
              onChange={(event) => setInput({ ...input, [field]: event.target.value })}
            />
          </Field>
        ))}
      </div>
      {warning ? (
        <p role="alert" className={ui.warning}>
          {warning}
        </p>
      ) : null}
      <label className={ui.row}>
        <input
          type="checkbox"
          checked={input.isActive}
          onChange={(event) => setInput({ ...input, isActive: event.target.checked })}
        />
        앱에 노출(활성)
      </label>
      <div className={ui.row}>
        <button type="submit" className={ui.button} disabled={pending}>
          {pending ? "저장 중…" : "저장"}
        </button>
        <p className={ui.small}>마지막 변경 {kstFormat.format(new Date(offer.updatedAt))} (KST)</p>
      </div>
      <p aria-live="polite" className={result.saved ? ui.hint : ui.error}>
        {result.saved ? "저장했어요." : result.message}
      </p>
    </form>
  );
}
