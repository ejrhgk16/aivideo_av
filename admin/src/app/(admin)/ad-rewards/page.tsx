import { Page, Panel, PeekaMascot } from "@/components/ui";
import ui from "@/components/ui.module.css";
import { listAdRewardOffers } from "@/lib/adRewards";
import { requireOperator } from "@/lib/auth";
import { AdRewardOfferForm } from "./AdRewardOfferForm";

export default async function AdRewardsPage() {
  await requireOperator();
  const offers = await listAdRewardOffers();

  return (
    <Page title="광고 보상" sampleNotice={false} narrow>
      <div className={`${ui.notice} ${ui.withPeeka}`} role="note">
        <PeekaMascot slot="loading-egg" size={52} />
        <div className={ui.noticeBody}>
          <span className={ui.badge}>AdMob 확인</span>
          <p className={ui.noticeCopy}>
            보상마다 AdMob 보상형 광고 단위(ca-app-pub-…/…)를 Android·iOS 따로 연결해요. AdMob 콘솔에서 그 광고 단위의
            보상 수량을 이 보상의 포인트와 같은 숫자로 맞춰야 해요. 다르거나 다른 보상의 광고 단위로 들어온 완료는
            지급되지 않아요. 광고 단위가 비어 있는 플랫폼의 앱에는 그 보상이 보이지 않아요.
            입력한 광고 단위가 백엔드 환경 변수 ADMOB_REWARDED_AD_UNIT_IDS에도 등록되어 있어야 지급돼요.
            저장하면 앱에 바로 반영되고, 바꾼 값은 운영자와 함께 변경 기록에 남아요.
          </p>
        </div>
      </div>
      {offers.length ? (
        offers.map((offer) => (
          <Panel key={offer.uuid} title={offer.code}>
            <AdRewardOfferForm offer={offer} />
          </Panel>
        ))
      ) : (
        <Panel>
          <p className={ui.muted}>광고 보상이 없어요. 백엔드 마이그레이션(SeedAdRewardOffers)을 먼저 실행해 주세요.</p>
        </Panel>
      )}
    </Page>
  );
}
