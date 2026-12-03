import { Page, Panel } from "@/components/ui";
import ui from "@/components/ui.module.css";
import { listAdRewardOffers } from "@/lib/adRewards";
import { requireOperator } from "@/lib/auth";
import { AdRewardOfferForm } from "./AdRewardOfferForm";

export default async function AdRewardsPage() {
  await requireOperator();
  const offers = await listAdRewardOffers();

  return (
    <Page title="광고 보상" sampleNotice={false} narrow>
      <div className={ui.notice} role="note">
        <span className={ui.badge}>AdMob 확인</span>
        <p className={ui.noticeCopy}>
          보상 포인트를 바꾸면 AdMob 콘솔에서 앱이 쓰는 보상형 광고 단위의 보상 수량도 같은 숫자로 바꿔야 해요. 다르면
          광고를 끝까지 봐도 포인트가 지급되지 않아요. 앱은 플랫폼마다 광고 단위 하나만 쓰므로, 그 광고 단위의 보상
          수량과 다른 보상은 꺼 두세요. 저장하면 앱에 바로 반영돼요.
        </p>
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
