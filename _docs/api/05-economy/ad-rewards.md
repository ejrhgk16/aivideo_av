# 광고 보상 API

사용자가 보상형 광고를 끝까지 보면 포인트를 지급한다. 흐름은 다음과 같다.

1. 앱이 `GET /me/ad-rewards`로 받을 수 있는 보상과 오늘 남은 횟수를 확인한다.
2. `POST /me/ad-rewards/:offerUuid/claims`로 시도(claim)를 만들고 응답의 `ssv` 값을 광고 SDK에 넘긴다.
3. 광고가 끝나면 앱이 `POST /me/ad-rewards/claims/:claimUuid/complete`를 호출해 결과를 받는다.

포인트를 실제로 지급하는 주체는 서버 설정 `AD_REWARD_PROVIDER`가 정한다.

| 값 | 지급 시점 | 사용 환경 |
| --- | --- | --- |
| `admob` | Google이 서명한 AdMob SSV 콜백(`GET /ad-rewards/ssv/admob`)이 검증됐을 때만. 클라이언트 `complete`는 지급하지 않고 결과만 읽는다 | `NODE_ENV=development`가 아닌 모든 환경의 기본값 |
| `dev` | 클라이언트 `complete` 호출 즉시 | `NODE_ENV=development`에서만 허용(기본값). 그 밖의 환경에서 `dev`를 지정하면 서버가 시작하지 않는다 |

결제 충전(`point_products`, `point_purchase_orders`)은 아직 API가 없다.

## 공통

- `/me/*` 경로는 Access JWT가 필요하고 사용자는 JWT payload로만 정한다. 누락·오류는 401 `AUTH_INVALID_TOKEN`이다.
- 성공 응답은 envelope 없는 JSON, 오류는 [공통 다섯 필드](../00-overview/conventions.md#경로와-응답)다.
- 일일 제한은 한국 날짜(KST) 기준이다. 시도를 시작한 날의 `reward_date_kst`로 세며, 같은 날짜에 `COMPLETED`가 된 시도 수가 `daily_limit`에 닿으면 더 받을 수 없다.
- 지급은 하나의 트랜잭션에서 사용자 지갑 행을 `SELECT ... FOR UPDATE`로 잠근 뒤(시도 행도 잠금) 당일 완료 건수를 다시 세고, `AD_REWARD` 원장(`idempotency_key = ad-reward:{claimUuid}`)·지갑 잔액·시도 `COMPLETED`를 함께 저장한다. 같은 시도에는 원장이 하나만 생긴다.
- 시도는 시작 후 30분(`expiresAt`)이 지나면 완료할 수 없다.

## 잔액

### `GET /me/points`

```json
{ "availablePoints": 120 }
```

지갑이 없는 사용자는 0이다. 응답은 `Cache-Control: no-store`다. 상세는 [포인트 API](./points.md#잔액-조회)를 따른다.

## 보상 목록

### `GET /me/ad-rewards`

활성(`is_active = 1`) 보상을 `id` 순으로 반환한다. `Cache-Control: no-store`.

```json
{
  "offers": [
    { "uuid": "00000009-0000-4000-8000-000000000001", "rewardPoints": 20, "dailyLimit": 5, "remainingToday": 3 }
  ]
}
```

| 필드 | 설명 |
| --- | --- |
| `uuid` | 시도 시작 경로에 쓰는 보상 UUID |
| `rewardPoints` | 완료 시 지급 포인트(서버 값. 앱은 이 값으로 "광고 보고 20P 받기"를 표시) |
| `dailyLimit` | 하루 최대 횟수 |
| `remainingToday` | `dailyLimit - 오늘(KST) 완료 건수`, 최소 0 |

내부 숫자 ID와 `code`는 노출하지 않는다. 보상 제목 열은 데이터 모델에 없어 반환하지 않는다.

## 시도 시작

### `POST /me/ad-rewards/:offerUuid/claims`

요청 body 없음. 성공은 **201**.

```json
{
  "claimUuid": "5c0d2ef3-fbb4-4b28-a34a-6fe781ac1d61",
  "offerUuid": "00000009-0000-4000-8000-000000000001",
  "rewardPoints": 20,
  "expiresAt": "2026-12-03T03:30:00.000Z",
  "ssv": {
    "userId": "9f2c…(64자리 hex)",
    "customData": "5c0d2ef3-fbb4-4b28-a34a-6fe781ac1d61"
  }
}
```

- `STARTED` 시도를 만든다. 오늘 완료 건수가 이미 `dailyLimit`이면 409 `AD_REWARD_DAILY_LIMIT_EXCEEDED`다. 시작만 하고 끝내지 않은 시도는 제한에 세지 않는다.
- 앱은 `ssv`를 광고 SDK의 `serverSideVerificationOptions`(`userId`, `customData`)로 그대로 넘긴다. `customData`는 시도 UUID, `userId`는 `sha256("ad-reward:" + 사용자 UUID)`의 hex다. 계정 UUID 원문은 광고 사업자에게 보내지 않는다.

## 시도 완료

### `POST /me/ad-rewards/claims/:claimUuid/complete`

요청 body 없음. 성공은 **200**.

```json
{ "claimUuid": "5c0d2ef3-…", "status": "COMPLETED", "rewardPoints": 20, "availablePoints": 140 }
```

| 시도 상태 | `dev` | `admob` |
| --- | --- | --- |
| `STARTED`, 30분 이내, 제한 이내 | 지급하고 200 | 409 `AD_REWARD_NOT_VERIFIED`(SSV 대기. 잠시 후 다시 호출) |
| `STARTED`, 지급 시점에 제한 도달 | 시도를 `REJECTED`로 바꾸고 409 `AD_REWARD_DAILY_LIMIT_EXCEEDED` | 409 `AD_REWARD_NOT_VERIFIED`(SSV가 제한을 판단) |
| `STARTED`, 30분 경과 | 409 `AD_REWARD_CLAIM_EXPIRED`(상태 변경 없음) | 같음 |
| `COMPLETED` | 다시 지급하지 않고 200(같은 응답, 현재 잔액) | 같음. SSV가 지급한 뒤 앱이 결과를 받는 경로 |
| `REJECTED`, `ABANDONED` | 409 `AD_REWARD_CLAIM_REJECTED` | 같음 |

- 중복 완료는 **멱등 200**으로 정했다. 몇 번을 호출해도 원장은 하나다.
- 다른 사용자의 시도와 없는 시도는 구분하지 않고 404 `AD_REWARD_CLAIM_NOT_FOUND`다(존재 여부를 노출하지 않음).
- 앱은 `AD_REWARD_NOT_VERIFIED`를 받으면 2초 간격으로 최대 6번 다시 호출한다. 그래도 확인되지 않으면 안내를 보여 주고, 늦게 도착한 SSV가 지급하면 다음 잔액 조회에 반영된다.

## AdMob SSV 콜백

### `GET /ad-rewards/ssv/admob`

AdMob 콘솔의 보상형 광고 단위에 등록하는 서버 측 확인 URL이다. **JWT 없이 공개**되며 Google 서명으로만 인증한다. 응답은 `Cache-Control: no-store`.

AdMob이 보내는 query(순서는 고정이고 `signature`, `key_id`가 마지막):

`ad_network`, `ad_unit`, `custom_data`, `key_id`, `reward_amount`, `reward_item`, `signature`, `timestamp`, `transaction_id`, `user_id`

#### 서명 확인 순서

1. 받은 URL의 query 문자열을 **디코딩하지 않은 원문 그대로** 쓴다(서버는 `request.originalUrl`의 `?` 뒤).
2. 서명 대상 메시지는 `&signature=` 앞까지의 문자열이다. 그 뒤에는 `signature`와 `key_id`만 허용한다. 다른 값이 붙어 있으면 거절한다(서명되지 않은 값 주입 방지).
3. `signature`는 web-safe base64(base64url)이고, 디코딩하면 DER 형식 ECDSA(P-256) 서명이다.
4. `key_id`로 공개 키를 찾는다. 키는 `https://www.gstatic.com/admob/reward/verifier-keys.json`(`{"keys":[{"keyId":…,"pem":"…","base64":"…"}]}`)에서 받아 24시간 캐시한다. 모르는 `key_id`가 오면(키 교체) 최대 1분에 한 번 다시 받는다. 처음 받기에 실패하면 503, 이미 캐시가 있으면 캐시로 계속 확인한다.
5. SHA-256 + ECDSA로 메시지를 확인한다(Node `crypto.verify('sha256', message, { key, dsaEncoding: 'der' }, signature)`).
6. 서명이 맞으면 query를 파싱한다.
   - `custom_data`가 없으면 AdMob 콘솔의 **URL 확인(테스트) 요청**으로 보고 지급 없이 200 `{"result":"ACKNOWLEDGED"}`.
   - `ad_unit`이 `ADMOB_REWARDED_AD_UNIT_IDS`에 없으면 거절.
   - `custom_data`로 시도를 찾고, `user_id`가 그 시도 소유자의 해시와 같아야 한다.
   - `reward_amount`가 보상의 `reward_points`와 같아야 한다(AdMob 광고 단위 보상 수량을 같은 값으로 설정).
   - `transaction_id`는 `provider_event_id = "admob:{transaction_id}"`로 저장하며 다른 시도에 이미 쓰였으면 거절한다.
7. 위를 통과하면 [공통](#공통)의 잠금·제한 확인 후 지급한다.

#### 응답

| HTTP | body / errorCode | 의미 |
| --- | --- | --- |
| 200 | `{"result":"GRANTED"}` | 지급함 |
| 200 | `{"result":"ALREADY_GRANTED"}` | 같은 `transaction_id`의 재전송. 추가 지급 없음 |
| 200 | `{"result":"ACKNOWLEDGED"}` | `custom_data` 없는 콘솔 테스트 요청 |
| 400 | `AD_REWARD_SSV_INVALID_SIGNATURE` | query·`signature`·`key_id` 누락, 서명 뒤 추가 값, 형식 오류, 모르는 `key_id`, 서명 불일치 |
| 409 | `AD_REWARD_SSV_REJECTED` | 서명은 맞지만 지급할 수 없음: 허용되지 않은 광고 단위, 없는 시도, 사용자 불일치, 보상 수량 불일치(시도 `REJECTED`), 재사용된 `transaction_id`, 30분 경과(시도 `REJECTED`), 일일 제한(시도 `REJECTED`), 이미 다른 이벤트로 완료되었거나 닫힌 시도 |
| 503 | `HTTP_SERVICE_UNAVAILABLE` | Google 공개 키를 처음 받지 못함 |

거절 사유는 응답에 넣지 않고 서버 로그(`AdMob SSV callback rejected: <reason>`)에만 남긴다.

## 설정

| 환경 변수 | 설명 |
| --- | --- |
| `AD_REWARD_PROVIDER` | `admob` 또는 `dev`. 미설정이면 `NODE_ENV=development`에서 `dev`, 그 밖에서 `admob`. `dev`는 development에서만 허용(아니면 시작 실패) |
| `ADMOB_REWARDED_AD_UNIT_IDS` | SSV를 받을 보상형 광고 단위 ID 쉼표 목록. `ca-app-pub-…/1234567890` 전체 또는 `/` 뒤 숫자. 비어 있으면 모든 SSV 지급을 거절하고 시작 시 경고를 남긴다. 앱 ID(`ca-app-pub-…~…`, 물결)가 섞이면 서버가 시작하지 않는다 |

보상 행은 마이그레이션 `SeedAdRewardOffers20261205000000`이 넣는다: `AD_REWARD_DEFAULT`(20P, 하루 5번), `AD_REWARD_BONUS`(50P, 하루 2번), 둘 다 활성. uuid는 개발 seed와 같고, 같은 uuid·code 행이 이미 있으면 아무 값도 바꾸지 않는다. 이후 보상 포인트·하루 횟수·활성 여부는 관리자 화면 `/ad-rewards`에서 바꾸며, 변경마다 `ad_reward_offer_changes`에 운영자·이전 값·새 값·시각이 남는다. 응답(`GET /me/ad-rewards`)에는 바로 반영된다.

SSV는 광고 단위에 설정된 보상 수량 하나만 보내므로, 활성 보상의 `reward_points`는 앱이 쓰는 광고 단위의 보상 수량과 같아야 한다. 앱은 플랫폼마다 광고 단위 하나(`EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_*`)로 모든 보상을 보여 주고, 남은 횟수가 있는 첫 보상(id 순)을 고른다. 그래서 광고 단위 보상 수량이 20이면 `AD_REWARD_BONUS`(50P)는 기본 보상 5번을 쓴 뒤 고르게 되고 SSV에서 보상 수량 불일치로 거절된다. 보상별 광고 단위를 앱에 연결하기 전까지 운영에서는 광고 단위 보상 수량과 다른 보상을 관리자 화면에서 꺼 둔다.

## 오류

| HTTP | errorCode | errorName | 경로 | 의미 |
| --- | --- | --- | --- | --- |
| 401 | `AUTH_INVALID_TOKEN` | `InvalidToken` | `/me/*` | Access JWT 누락·오류 |
| 404 | `POINT_USER_NOT_FOUND` | `PointUserNotFound` | `/me/*` | JWT 사용자가 없음 |
| 404 | `AD_REWARD_OFFER_NOT_FOUND` | `AdRewardOfferNotFound` | 시작 | 없는 보상 또는 비활성 보상 |
| 409 | `AD_REWARD_DAILY_LIMIT_EXCEEDED` | `AdRewardDailyLimitExceeded` | 시작·완료 | 오늘 횟수를 모두 씀 |
| 404 | `AD_REWARD_CLAIM_NOT_FOUND` | `AdRewardClaimNotFound` | 완료 | 없는 시도 또는 다른 사용자의 시도 |
| 404 | `POINT_WALLET_NOT_FOUND` | `PointWalletNotFound` | 완료·SSV | 지갑이 없음 |
| 409 | `AD_REWARD_NOT_VERIFIED` | `AdRewardNotVerified` | 완료 | `admob`에서 SSV가 아직 오지 않음(재시도 가능) |
| 409 | `AD_REWARD_CLAIM_EXPIRED` | `AdRewardClaimExpired` | 완료 | 시작 후 30분 경과 |
| 409 | `AD_REWARD_CLAIM_REJECTED` | `AdRewardClaimRejected` | 완료 | 거절·중단된 시도 |
| 400 | `AD_REWARD_SSV_INVALID_SIGNATURE` | `AdRewardSsvInvalidSignature` | SSV | 서명 확인 실패 |
| 409 | `AD_REWARD_SSV_REJECTED` | `AdRewardSsvRejected` | SSV | 서명은 맞지만 지급 불가 |
