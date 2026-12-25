"use client";

import { useState, useTransition } from "react";

import { Field } from "@/components/ui";
import ui from "@/components/ui.module.css";
import type { AdRewardOfferRow } from "@/lib/adRewards";
import {
  AD_REWARD_LIMITS,
  AD_UNIT_FIELDS,
  AD_UNIT_MAX_LENGTH,
  missingAdUnitPlatforms,
  type AdRewardOfferInput,
} from "@/lib/adRewardValidation";
import { saveAdRewardOffer, type SavedAdRewardOffer } from "./actions";

const kstFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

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
  const missingUnits = missingAdUnitPlatforms(input);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (
      input.rewardPoints.trim() !== String(offer.rewardPoints) &&
      !window.confirm(`AdMob 광고 단위의 보상 수량도 ${input.rewardPoints.trim()}(으)로 바꿨나요? 다르면 포인트가 지급되지 않아요.`)
    ) {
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
        {(["adUnitIdAndroid", "adUnitIdIos"] as const).map((field) => (
          <Field
            key={field}
            label={AD_UNIT_FIELDS[field].label}
            htmlFor={id(field)}
            error={result.errors?.[field]}
            hint="ca-app-pub-…/… · 비우면 이 플랫폼 앱에는 보이지 않아요"
          >
            <input
              id={id(field)}
              className={ui.input}
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={AD_UNIT_MAX_LENGTH}
              placeholder="ca-app-pub-0000000000000000/0000000000"
              value={input[field]}
              aria-invalid={result.errors?.[field] ? true : undefined}
              onChange={(event) => setInput({ ...input, [field]: event.target.value })}
            />
          </Field>
        ))}
      </div>
      <label className={ui.row}>
        <input
          type="checkbox"
          checked={input.isActive}
          onChange={(event) => setInput({ ...input, isActive: event.target.checked })}
        />
        앱에 노출(활성)
      </label>
      {missingUnits.length ? (
        <p role="note" className={ui.hint}>
          주의: 활성 상태지만 {missingUnits.join("·")} 광고 단위가 비어 있어요. 그 플랫폼 앱에는 이 보상이 보이지 않아요.
        </p>
      ) : null}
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
