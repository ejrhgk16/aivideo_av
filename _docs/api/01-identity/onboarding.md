# POST /me/onboarding

첫 이용 설정을 저장한다. 필수 약관 동의와 생년월일을 한 번에 기록하며 한 사용자당 한 번만 성공한다.

## 인증

필수. `Authorization: Bearer <Access JWT>`. 활성 사용자만 허용한다.

## 요청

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

만 14세 미만도 저장한다. 보호자 동의는 아직 구현되지 않았다.

## 성공 응답 — 200

```json
{ "birthDate": "2008-05-12", "onboardingCompletedAt": "2026-12-01T06:57:53.989Z" }
```

사용자 행을 잠근 뒤 `user_terms_agreements`에 문서별 행(같은 `agreed_at`)을 만들고 `users.birth_date`, `users.onboarding_completed_at`을 같은 시각으로 기록한다. 시각은 UTC ISO 8601이다.

## 오류

| HTTP | errorCode | 조건 |
| --- | --- | --- |
| 400 | `USER_INVALID_ONBOARDING_INPUT` | body 형식, 날짜 형식·범위, 필수 문서 누락·중복·버전 불일치·추가 항목 |
| 401 | `AUTH_INVALID_TOKEN` | Access 누락·만료·위조, 비활성 사용자 |
| 409 | `USER_ONBOARDING_ALREADY_COMPLETED` | 이미 첫 이용 설정을 마침 |

## 노출 규칙

생년월일은 본인 응답에만 담는다. 로그인·갱신 응답에는 생년월일을 넣지 않는다. 첫 이용 설정 완료 여부는 소셜 로그인 응답의 `onboardingRequired`로만 전달한다.
