# 첫 이용 설정과 보호자 동의

## 인증

세 경로 모두 `Authorization: Bearer <Access JWT>`가 필요하다. 활성 사용자만 허용하며 토큰 누락·오류 또는 비활성 사용자는 401 `AUTH_INVALID_TOKEN`이다.

## POST /me/onboarding

필수 약관 동의와 생년월일을 한 번에 기록하며 한 사용자당 한 번만 성공한다.

### 요청

```json
{
  "birthDate": "2008-05-12",
  "agreements": [
    { "type": "TERMS", "version": "2026-12-01" },
    { "type": "PRIVACY", "version": "2026-12-01" }
  ]
}
```

- `birthDate`: `YYYY-MM-DD`. 달력에 있는 날짜여야 하고, 한국 시각(KST) 오늘보다 뒤이거나 만 120세를 넘으면 안 된다.
- `agreements`: 필수 문서마다 정확히 한 항목. 버전은 서버의 현재 버전(`back/src/identity/onboardingService.ts`의 `REQUIRED_TERMS_VERSIONS`, 현재 `TERMS`·`PRIVACY` 모두 `2026-12-01`)과 같아야 한다. 화면에 보여 준 문서와 서버 기준이 다르면 거절해 오래된 문서 동의가 저장되지 않게 한다. 문서를 바꾸면 서버 상수와 앱의 `TERMS_VERSIONS`를 함께 올린다.

만 14세 미만도 첫 이용 설정을 완료할 수 있다. 보호자 동의는 별도로 요청한다.

### 성공 응답 — 200

```json
{
  "birthDate": "2008-05-12",
  "onboardingCompletedAt": "2026-12-01T06:57:53.989Z",
  "guardianConsent": { "underAge": false, "status": "NONE", "required": false }
}
```

사용자 행을 잠근 뒤 `user_terms_agreements`에 문서별 행(같은 `agreed_at`)을 만들고 `users.birth_date`, `users.onboarding_completed_at`을 같은 시각으로 기록한다. 시각은 UTC ISO 8601이다.

### 오류

| HTTP | errorCode | 조건 |
| --- | --- | --- |
| 400 | `USER_INVALID_ONBOARDING_INPUT` | body 형식, 날짜 형식·범위, 필수 문서 누락·중복·버전 불일치·추가 항목 |
| 401 | `AUTH_INVALID_TOKEN` | Access 누락·만료·위조, 비활성 사용자 |
| 409 | `USER_ONBOARDING_ALREADY_COMPLETED` | 이미 첫 이용 설정을 마침 |

## GET /me

요청 본문 없이 본인 정보를 조회한다. 성공 시 200과 다음 형식의 응답을 반환한다.

```json
{
  "uuid": "00000010-0000-4000-8000-000000000001",
  "displayName": null,
  "accountType": "MEMBER",
  "birthDate": "2016-05-12",
  "onboardingRequired": false,
  "guardianConsent": { "underAge": true, "status": "NONE", "required": true }
}
```

`displayName`과 `birthDate`는 `null`일 수 있다. `onboardingRequired`는 첫 이용 설정 완료 시각이 없으면 `true`다. `guardianConsent.underAge`는 생년월일을 기준으로 매번 KST 만 14세 미만인지 계산하며 생년월일이 없으면 `false`다. `required`는 만 14세 미만이고 `status`가 `GRANTED`가 아닐 때만 `true`다.

## POST /me/guardian-consent/request

요청 본문 없이 보호자 동의를 요청한다. 첫 이용 설정 전에는 403 `ONBOARDING_REQUIRED`다. 설정을 마친 만 14세 미만 사용자의 상태가 `NONE`이면 `PENDING`으로 바꾼다. 이미 `PENDING`·`GRANTED`이거나 만 14세 이상이면 현재 상태를 그대로 반환한다. 이 요청으로 동의가 승인되지는 않는다.

성공 시 200과 동의 상태 객체를 직접 반환한다.

```json
{ "underAge": true, "status": "PENDING", "required": true }
```

## 유료 기능 및 노출 규칙

유료 회차 신규 구매와 광고 보상 시작·미완료 시도 완료 요청에서 첫 이용 설정이 필요하면 403 `ONBOARDING_REQUIRED`, 보호자 동의가 필요하면 403 `GUARDIAN_CONSENT_REQUIRED`를 반환한다. `OPERATOR`와 `PARTNER`는 이 유료 기능 제한에서 제외한다.

생년월일은 본인 응답에만 담는다. 로그인·갱신 응답에는 생년월일을 넣지 않는다. 첫 이용 설정 완료 여부는 소셜 로그인과 `GET /me` 응답의 `onboardingRequired`로 확인한다.
