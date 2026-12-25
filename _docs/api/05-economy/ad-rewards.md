# 광고 보상 API

사용자가 보상형 광고를 끝까지 보면 포인트를 지급한다. 흐름은 다음과 같다.

1. 앱이 `GET /me/ad-rewards`로 받을 수 있는 보상과 오늘 남은 횟수를 확인한다.
2. `POST /me/ad-rewards/:offerUuid/claims`로 시도(claim)를 시작하고 응답의 플랫폼별 `adUnitIds`와 `ssv`를 사용해 광고를 불러온다.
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

활성(`is_active = 1`) 보상을 `id` 순으로 반환한다. `admob`에서는 Android와 iOS 중 적어도 한쪽에 공백이 아닌 광고 단위 ID가 설정된 보상만 조회·시작할 수 있다. `dev`에서는 두 값이 모두 없어도 된다. 응답은 `Cache-Control: no-store`다.

```json
{
  "offers": [
    {
      "uuid": "00000009-0000-4000-8000-000000000001",
      "rewardPoints": 20,
      "dailyLimit": 5,
      "remainingToday": 3,
      "adUnitIds": { "android": "ca-app-pub-1234567890123456/1234567890", "ios": null }
    }
  ]
}
```

| 필드 | 설명 |
| --- | --- |
| `uuid` | 시도 시작 경로에 쓰는 보상 UUID |
| `rewardPoints` | 완료 시 지급 포인트(서버 값. 앱은 이 값으로 "광고 보고 20P 받기"를 표시) |
| `dailyLimit` | 하루 최대 횟수 |
| `remainingToday` | `dailyLimit - 오늘(KST) 완료 건수`, 최소 0 |
| `adUnitIds.android`, `adUnitIds.ios` | 해당 보상의 플랫폼별 광고 단위 ID. 각 값은 문자열 또는 `null` |

내부 숫자 ID와 `code`는 노출하지 않는다. 보상 제목 열은 데이터 모델에 없어 반환하지 않는다.

## 시도 시작

### `POST /me/ad-rewards/:offerUuid/claims`

요청 body 없음. 성공은 **201**.

```json
{
  "claimUuid": "5c0d2ef3-fbb4-4b28-a34a-6fe781ac1d61",
  "offerUuid": "00000009-0000-4000-8000-000000000001",
  "rewardPoints": 20,
  "adUnitIds": { "android": "ca-app-pub-1234567890123456/1234567890", "ios": null },
  "expiresAt": "2026-12-03T03:30:00.000Z",
  "ssv": {
    "userId": "9f2c…(64자리 hex)",
    "customData": "5c0d2ef3-fbb4-4b28-a34a-6fe781ac1d61"
  }
}
```

- 오늘 완료 건수가 이미 `dailyLimit`이면 409 `AD_REWARD_DAILY_LIMIT_EXCEEDED`다. 시작만 하고 끝내지 않은 시도는 제한에 세지 않는다.
- 같은 사용자·보상·KST 날짜의 `STARTED` 중 앱이 완료를 보고하지 않았고(`clientReportedAt = null`) 만료까지 **5분 초과** 남은 가장 최근 시도를 재사용한다. 기존 `claimUuid`와 `expiresAt`을 그대로 반환하며, 조건을 충족하는 시도가 없으면 새로 만든다. 두 경우 모두 201이다.
- `rewardPoints`는 시작 시 기록한 지급액이다. 기록이 없는 과거 시도만 보상의 현재 금액을 사용한다. `adUnitIds`는 재사용 시에도 해당 보상의 현재 설정을 반환한다.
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
- 앱이 `STARTED` 시도의 완료를 처음 보고하면 SSV 대기 중에도 `clientReportedAt`을 기록해 다음 광고에서 재사용하지 않는다.
- 시도 시작과 아직 `COMPLETED`가 아닌 시도의 완료 시 [첫 이용 설정·보호자 동의](../01-identity/onboarding.md)를 확인한다. 조건을 충족하지 않으면 앱에는 403을 반환하고 지급하지 않는다. 이때 `STARTED` 상태는 유지되므로 만료 전에 조건을 충족하면 같은 시도로 다시 확인할 수 있다. 이미 지급된 시도의 결과 조회는 허용한다.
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
   - 신규 지급 시 `ad_unit`은 해당 보상에 현재 연결된 Android 또는 iOS 광고 단위의 `/` 뒤 숫자와 일치해야 한다. `reward_amount`는 시도에 기록된 지급액과 같아야 한다.
   - `transaction_id`는 `provider_event_id = "admob:{transaction_id}"`로 저장하며 다른 시도에 이미 쓰였으면 거절한다.
7. 위를 통과하면 [공통](#공통)의 잠금·제한 확인 후 지급한다.

#### 응답

| HTTP | body / errorCode | 의미 |
| --- | --- | --- |
| 200 | `{"result":"GRANTED"}` | 지급함 |
| 200 | `{"result":"ALREADY_GRANTED"}` | 같은 `transaction_id`의 재전송. 추가 지급 없음 |
| 200 | `{"result":"ACKNOWLEDGED"}` | `custom_data` 없는 콘솔 테스트 요청 |
| 400 | `AD_REWARD_SSV_INVALID_SIGNATURE` | query·`signature`·`key_id` 누락, 서명 뒤 추가 값, 형식 오류, 모르는 `key_id`, 서명 불일치 |
| 409 | `AD_REWARD_SSV_REJECTED` | 서명은 맞지만 지급할 수 없음. 허용 목록 밖의 광고 단위, 없는 시도, 사용자 불일치, 첫 이용 설정·보호자 동의 미충족, 보상별 광고 단위·수량 불일치(시도 `REJECTED`), 재사용된 `transaction_id`, 30분 경과(시도 `REJECTED`), 일일 제한(시도 `REJECTED`), 이미 다른 이벤트로 완료되었거나 닫힌 시도 |
| 503 | `HTTP_SERVICE_UNAVAILABLE` | Google 공개 키를 처음 받지 못함 |

거절 사유는 응답에 넣지 않고 서버 로그(`AdMob SSV callback rejected: <reason>`)에만 남긴다.

## 설정

| 환경 변수 | 설명 |
| --- | --- |
| `AD_REWARD_PROVIDER` | `admob` 또는 `dev`. 미설정이면 `NODE_ENV=development`에서 `dev`, 그 밖에서 `admob`. `dev`는 development에서만 허용(아니면 시작 실패) |
| `ADMOB_REWARDED_AD_UNIT_IDS` | SSV를 받을 보상형 광고 단위 ID 쉼표 목록. `ca-app-pub-…/1234567890` 전체 또는 `/` 뒤 숫자. 비어 있으면 모든 SSV 지급을 거절하고 시작 시 경고를 남긴다. 앱 ID(`ca-app-pub-…~…`, 물결)가 섞이면 서버가 시작하지 않는다 |

`SeedAdRewardOffers20261205000000`은 `AD_REWARD_DEFAULT`(20P, 하루 5번)와 `AD_REWARD_BONUS`(50P, 하루 2번)를 처음 삽입할 때 둘 다 활성화한다. UUID는 개발 seed와 같고, 같은 UUID·코드의 기존 행은 변경하지 않는다. 후속 마이그레이션 `DeactivateBonusAdReward20261206000001`은 50P 보너스를 비활성화한다. 개발 seed도 기본값은 **20P 활성, 50P 비활성**이다.

이후 보상 포인트·하루 횟수·활성 여부·광고 단위는 관리자 화면 `/ad-rewards`에서 바꾸며, 변경마다 `ad_reward_offer_changes`에 운영자·이전 값·새 값·시각이 남는다. 응답(`GET /me/ad-rewards`)에는 바로 반영된다.

각 보상에 플랫폼별 광고 단위를 연결하고 `ADMOB_REWARDED_AD_UNIT_IDS`에도 등록한다. 각 단위의 보상 수량은 연결된 보상의 `reward_points`와 맞춘다. 앱은 시도 시작 응답에서 현재 플랫폼의 ID를 사용한다.

## 오류

| HTTP | errorCode | errorName | 경로 | 의미 |
| --- | --- | --- | --- | --- |
| 401 | `AUTH_INVALID_TOKEN` | `InvalidToken` | `/me/*` | Access JWT 누락·오류 |
| 403 | `ONBOARDING_REQUIRED` | `OnboardingRequired` | 시작·완료 | 첫 이용 설정 미완료 |
| 403 | `GUARDIAN_CONSENT_REQUIRED` | `GuardianConsentRequired` | 시작·완료 | 만 14세 미만이고 보호자 동의 미승인 |
| 404 | `POINT_USER_NOT_FOUND` | `PointUserNotFound` | `/me/*` | JWT 사용자가 없음 |
| 404 | `AD_REWARD_OFFER_NOT_FOUND` | `AdRewardOfferNotFound` | 시작 | 없는 보상, 비활성 보상 또는 `admob`에서 광고 단위가 없는 보상 |
| 409 | `AD_REWARD_DAILY_LIMIT_EXCEEDED` | `AdRewardDailyLimitExceeded` | 시작·완료 | 오늘 횟수를 모두 씀 |
| 404 | `AD_REWARD_CLAIM_NOT_FOUND` | `AdRewardClaimNotFound` | 완료 | 없는 시도 또는 다른 사용자의 시도 |
| 404 | `POINT_WALLET_NOT_FOUND` | `PointWalletNotFound` | 완료·SSV | 지갑이 없음 |
| 409 | `AD_REWARD_NOT_VERIFIED` | `AdRewardNotVerified` | 완료 | `admob`에서 SSV가 아직 오지 않음(재시도 가능) |
| 409 | `AD_REWARD_CLAIM_EXPIRED` | `AdRewardClaimExpired` | 완료 | 시작 후 30분 경과 |
| 409 | `AD_REWARD_CLAIM_REJECTED` | `AdRewardClaimRejected` | 완료 | 거절·중단된 시도 |
| 400 | `AD_REWARD_SSV_INVALID_SIGNATURE` | `AdRewardSsvInvalidSignature` | SSV | 서명 확인 실패 |
| 409 | `AD_REWARD_SSV_REJECTED` | `AdRewardSsvRejected` | SSV | 서명은 맞지만 지급 불가 |
