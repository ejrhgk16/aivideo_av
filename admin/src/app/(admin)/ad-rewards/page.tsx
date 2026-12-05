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
          상품마다 AdMob 보상형 광고 단위를 Android·iOS에 따로 넣어요. AdMob은 광고 단위에 설정한 보상 금액을
          보내고, 서버는 그 금액이 보상 포인트와 같을 때만 지급해요. 그래서 보상 포인트를 바꾸면 AdMob 콘솔에서
          그 광고 단위의 보상 금액도 같은 숫자로 바꿔야 하고, 다르면 광고를 끝까지 봐도 포인트가 지급되지 않아요.
          광고 단위가 하나도 없는 상품은 앱에 노출되지 않아요. 저장하면 앱에 바로 반영돼요.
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
