# 포인트 API

## 잔액 조회

### `GET /me/points`

현재 로그인 사용자의 지갑 잔액을 반환한다. Access JWT가 필요하며 사용자는 JWT payload로 정한다. 응답은 `Cache-Control: no-store`다.

```json
{ "availablePoints": 120 }
```

지갑 행이 없는 사용자는 `0`이다. 누락되거나 잘못된 Access JWT는 401 `AUTH_INVALID_TOKEN`, JWT의 사용자가 없으면 404 `POINT_USER_NOT_FOUND`다. 앱은 포인트 화면에 들어올 때 이 값으로 `UserProvider`의 포인트를 갱신한다. 광고 보상은 [광고 보상 API](./ad-rewards.md)를 따른다.

## 포인트 이용 내역

### `GET /me/points/transactions?page=1`

현재 로그인 사용자의 전체 포인트 거래 원장을 최신순으로 조회한다. 결제 충전, 광고 보상, 회차 구매, 관리자 조정, 환불을 모두 포함한다. 광고 보상(`AD_REWARD`)은 [광고 보상 API](./ad-rewards.md)로 생기며, 충전·환불 처리 API는 아직 없다.

#### 인증과 query

Access JWT가 필요하다. 사용자와 페이지 소유자는 검증된 JWT에서 결정하며 `userUuid` query는 받지 않는다. `page`는 선택 정수이고 생략하면 1이다. 페이지당 30개를 반환하며 `hasNext`가 다음 페이지 존재 여부를 나타낸다. 정렬은 `created_at DESC, id DESC`로 같은 시각의 거래도 순서가 고정된다. 빈 원장이나 범위를 벗어난 페이지는 200과 빈 `items`, `hasNext: false`를 반환한다.

#### 200 Response

```json
{
  "items": [
    {
      "uuid": "5c0d2ef3-fbb4-4b28-a34a-6fe781ac1d61",
      "transactionType": "EPISODE_UNLOCK",
      "amount": -30,
      "balanceAfter": 970,
      "createdAt": "2026-11-03T18:04:00.000Z",
      "episode": { "dramaTitle": "테스트 작품", "episodeNumber": 2 }
    }
  ],
  "page": 1,
  "hasNext": false
}
```

항목에는 `uuid`, `transactionType`, 부호가 있는 `amount`, 거래 직후의 `balanceAfter`, UTC ISO 8601 `createdAt`, `episode`가 포함된다. 거래 유형은 `PURCHASE`, `AD_REWARD`, `EPISODE_UNLOCK`, `ADMIN_ADJUSTMENT`, `REFUND`다. 같은 사용자 원장만 반환하고 내부 숫자 ID, 지갑 ID, idempotency key, memo는 노출하지 않는다. 회차 구매 거래는 같은 사용자 권한과 연결된 회차·작품이 모두 `PUBLISHED`이고 공개 시각이 지난 경우에만 `episode`에 작품명과 회차 번호를 표시한다. 숨김·공개 예정·삭제 또는 연결 정보가 없는 회차 구매도 원장 항목은 유지하고 `episode: null`로 반환한다.

잘못된 `page` 형식은 400 `HTTP_BAD_REQUEST`, 누락되거나 잘못된 Access JWT는 401 `AUTH_INVALID_TOKEN`이다. 이 조회 API는 읽기 전용이며 개발 환경 제한이 없다.

## 회차 구매 공통 동작

- 회차 구매 POST는 모든 실행 환경(`NODE_ENV`와 무관)에서 사용할 수 있다. 개발 환경 전용 제한은 없다.
- `Authorization: Bearer <accessToken>`이 필요하고, 검증된 JWT payload의 사용자 UUID로 처리한다. 요청 경로·본문·query에서 사용자 UUID를 받지 않는다.
- 포인트 지급 API `POST /me/points/increase`는 제거했으며 요청 시 404 `HTTP_NOT_FOUND`다. 사용자에게 포인트를 주는 경로는 검증된 [광고 보상](./ad-rewards.md)뿐이고, 그 밖의 지급·조정은 관리자 도구나 DB 작업으로 한다. 기존 `POST /users/:userUuid/points/increase`와 `POST /users/:userUuid/episodes/:episodeUuid/purchaseSingle` 경로도 제거되어 404다.
- 경로 값의 UUID 형식을 별도로 검사하지 않고 DB에서 조회한다. 조회되는 리소스가 없으면 404를 반환한다. 숫자 ID는 응답에 노출하지 않는다.
- 성공 요청은 envelope 없이 JSON 응답을 반환한다. 업무 오류는 아래 공통 필드의 포인트 커스텀 오류 형식으로 반환한다.

```json
{
  "errorCode": "POINT_INSUFFICIENT_BALANCE",
  "errorName": "InsufficientPoints",
  "statusCode": 409,
  "timestamp": "2026-10-27T07:00:00.000Z",
  "path": "/me/episodes/<episodeUuid>/purchaseSingle"
}
```

일반 HTTP 오류와 예상하지 못한 내부 오류도 공통 다섯 필드 형식을 사용한다. 예기치 않은 내부 오류는 `INTERNAL_SERVER_ERROR`(500)다. 내부 SQL 및 stack trace는 응답에 포함하지 않는다.

## 회차 단건 구매

### `POST /me/episodes/:episodeUuid/purchaseSingle`

공개된 회차 하나를 현재 서버 가격으로 구매한다. 요청 body는 없다. 금액과 원장 중복 방지 키를 클라이언트에서 받지 않는다.

#### Path parameters

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `episodeUuid` | 예 | 구매할 회차의 UUID |

구매 사용자는 Access JWT에서 결정한다. 요청에 사용자 UUID를 추가해도 대상 사용자가 바뀌지 않는다.

작품과 회차 모두 `PUBLISHED` 상태이고 `publishedAt`이 현재 시각 이하이어야 한다. 서버는 회차의 `pricePoints`를 사용한다. 없는 회차, 비공개 회차·작품, 공개 예정 회차·작품은 모두 `404 Episode not found`다.

#### 200 Response

```json
{
  "episodeUuid": "00000020-0000-4000-8000-000000000001",
  "entitlementUuid": "a1cf9b48-0c82-4b86-b680-d9c19a113db0",
  "chargedPoints": 10,
  "availablePoints": 90
}
```

`chargedPoints`는 이번 요청에서 실제 차감한 포인트이며 `availablePoints`는 처리 당시 잔액이다. 같은 사용자의 기존 회차 권한(관리자 지급 포함)이 있으면 기존 `entitlementUuid`를 반환하고 추가 차감하지 않는다. 무료 회차는 `chargedPoints: 0`으로 성공하며 원장이나 신규 권한을 만들지 않는다. 기존 권한이 없다면 `entitlementUuid`는 `null`이고, 권한이 이미 있으면 그 권한 UUID를 반환한다. 신규 유료 구매는 잔액에서 서버 가격을 차감하고 음수 `EPISODE_UNLOCK` 원장과 해당 원장을 참조하는 `POINT_PURCHASE` 권한을 저장한다. 원장·권한·잔액은 하나의 트랜잭션이다. 사용자 지갑 잠금과 `(user_id, episode_id)` 고유 제약으로 같은 회차의 중복 구매를 막는다. 같은 회차를 동시에 여러 번 요청(더블 클릭)해도 한 요청만 차감하고, 나머지는 같은 `entitlementUuid`와 `chargedPoints: 0`을 200으로 받는다.

#### Errors

| HTTP | errorCode | errorName | 의미 |
| --- | --- | --- | --- |
| 403 | `ONBOARDING_REQUIRED` | `OnboardingRequired` | 유료 회차 신규 구매에 필요한 온보딩 미완료 |
| 403 | `GUARDIAN_CONSENT_REQUIRED` | `GuardianConsentRequired` | 유료 회차 신규 구매에 필요한 보호자 동의 미완료 |
| 404 | `POINT_WALLET_NOT_FOUND` | `PointWalletNotFound` | 지갑이 없음 |
| 404 | `POINT_EPISODE_NOT_FOUND` | `PointEpisodeNotFound` | 회차 없음, 비공개, 공개 예정 또는 유료 회차 신규 구매 시 해당 회차의 `FULL` 본편 영상 행이 없음 |
| 409 | `POINT_INSUFFICIENT_BALANCE` | `InsufficientPoints` | 잔액 부족 |
| 401 | `AUTH_INVALID_TOKEN` | `InvalidToken` | Access JWT 누락·오류 |

회차 재생 URL API는 이 구매로 생긴 entitlement를 확인한다. 재생 권한 규칙은 [회차 재생 API](../04-playback/episodes.md)를 따른다.
