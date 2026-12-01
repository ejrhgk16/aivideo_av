# 소셜 로그인 (Google · 카카오 · 네이버)

서버 측 인가 코드 방식이다. 앱은 서버가 만든 인가 URL로 제공자 로그인 창을 열고, 돌려받은 `code`를 서버에 보낸다. 서버는 client secret으로 코드를 교환해 제공자 사용자 ID만 받은 뒤 기존 로그인과 같은 Access/Refresh를 발급한다. 제공자 등록·환경 변수는 [백엔드 README의 소셜 로그인 설정](../../../back/README.md#소셜-로그인-설정)을 따른다.

- 경로의 `{provider}`는 `google`, `kakao`, `naver` 중 하나다. 그 외 값은 404 `HTTP_NOT_FOUND`다.
- 계정은 제공자별로 따로 만든다. 같은 사람이 Google과 카카오로 로그인하면 서로 다른 사용자다. 이메일로 합치지 않으며 이메일을 요청하지 않는다.
- 처음 로그인하면 `MEMBER`·`ACTIVE` 사용자와 0포인트 지갑을 만든다. 표시 이름은 제공자 닉네임(최대 50자, 없으면 `null`)이다.
- 제공자 키가 없을 때 `NODE_ENV=development`면 개발용 가짜 제공자(아래 `dev/authorize`)를 쓴다. 키가 하나라도 갖춰진 제공자는 실제 제공자만 쓴다. 운영에서 키가 없으면 503이다.

## POST /auth/social/{provider}/authorize

인증 없음. 로그인 창 주소와 서명된 `state`를 만든다.

```json
{ "redirectUri": "http://localhost:8081/auth/callback", "codeChallenge": "<base64url SHA-256, 43~128자>" }
```

| 필드 | 규칙 |
| --- | --- |
| `redirectUri` | `SOCIAL_REDIRECT_URIS`의 항목과 정확히 같아야 한다 |
| `codeChallenge` | 선택. PKCE S256 challenge. Google·카카오 인가 URL에만 넣고 네이버는 PKCE를 지원하지 않아 넣지 않는다 |

200, `Cache-Control: no-store`:

```json
{ "authorizeUrl": "https://kauth.kakao.com/oauth/authorize?...", "state": "<signed>" }
```

`state`는 `JWT_ACCESS_SECRET`으로 서명한 HS256 JWT이며 `tokenType: "social_state"`, `provider`, `redirectUri`, 임의 `nonce`를 담고 10분 뒤 만료된다. Access 토큰으로 쓸 수 없고 Access 토큰을 state로 쓸 수도 없다. Google은 scope `openid profile`, 카카오·네이버는 앱 설정의 동의 항목(닉네임 선택)을 쓴다.

## POST /auth/social/{provider}

인증 없음. 제공자가 돌려준 코드로 로그인한다. 웹은 [로그인](login.md)과 같이 `Origin`과 `X-Auth-Transport: cookie`를 함께 보낸다.

```json
{
  "code": "<provider code>",
  "state": "<authorize 응답의 state>",
  "redirectUri": "http://localhost:8081/auth/callback",
  "codeVerifier": "<PKCE verifier, 43~128자>"
}
```

`code`(최대 2048자)·`state`(최대 4096자)는 공백이 아닌 문자열이다. `redirectUri`는 허용 목록 항목이며 state에 묶인 값과 같아야 한다. `codeVerifier`는 선택이다. 네이버는 토큰 요청에 `state`를, Google·카카오는 `code_verifier`를 보낸다.

200 응답은 [로그인](login.md)의 사용자 요약·토큰에 `onboardingRequired`를 더한다. 네이티브는 `refreshToken`을 받고, 웹은 응답에서 빠지며 HttpOnly 쿠키로 받는다. 응답에는 `Cache-Control: no-store`가 붙는다.

```json
{
  "uuid": "6f1c...", "displayName": "홍길동", "accountType": "MEMBER", "availablePoints": 0,
  "accessToken": "<signed-jwt>", "refreshToken": "<signed-jwt>", "expiresIn": 900,
  "onboardingRequired": true
}
```

`onboardingRequired`는 [첫 이용 설정](onboarding.md)을 마치지 않았으면 `true`다. 제공자 토큰·이메일·제공자 사용자 ID는 응답하거나 저장하지 않는다(제공자 사용자 ID만 `user_social_accounts`에 저장).

### 오류

| HTTP | errorCode | 조건 |
| --- | --- | --- |
| 400 | `AUTH_INVALID_SOCIAL_LOGIN_INPUT` | body 형식, 허용되지 않은 `redirectUri`, 잘못된 `codeChallenge`·`codeVerifier` 형식 |
| 400 | `AUTH_INVALID_SOCIAL_STATE` | state 서명·만료·제공자·`redirectUri` 불일치 |
| 401 | `AUTH_SOCIAL_LOGIN_FAILED` | 제공자가 코드를 거절함(만료·재사용·verifier 불일치 등), 네이버 오류 응답, 가짜 제공자에 맞지 않는 코드 |
| 403 | `AUTH_ACCOUNT_UNAVAILABLE` | 연결된 사용자가 `SUSPENDED`·`WITHDRAWN` |
| 403 | `HTTP_FORBIDDEN` | 웹 전송 헤더·Origin이 잘못됨([로그인](login.md)과 같음) |
| 502 | `AUTH_SOCIAL_PROVIDER_ERROR` | 제공자 5xx·통신 실패(10초 제한)·응답 형식 오류 |
| 503 | `AUTH_SOCIAL_PROVIDER_UNAVAILABLE` | 개발 환경이 아닌데 제공자 키가 없음 (authorize도 같음) |

사용자가 제공자 화면에서 취소하면 제공자가 `error=access_denied`로 돌려보낸다. 앱은 이 경우 이 API를 부르지 않고 취소로 안내한다.

## GET /auth/social/callback

네이티브용 중계 주소다. 제공자는 http(s) redirect URI만 받으므로 앱은 `{API}/auth/social/callback`을 `redirectUri`로 쓴다. 이 경로는 받은 `code`, `state`, `error`, `error_description`만 붙여 `SOCIAL_NATIVE_RETURN_URI`(기본 `aivideo-av://auth/callback`)로 302 이동한다. 검증은 이후 `POST /auth/social/{provider}`에서 한다.

## GET /auth/social/dev/authorize

개발 전용 가짜 제공자 화면이다. 해당 제공자 키가 없고 `NODE_ENV=development`일 때만 열리며 그 외에는 404다. `provider`, `redirect_uri`(허용 목록), `state` 쿼리를 받아 테스트 사용자 ID 입력 폼을 보여 준다. 제출하면 `redirect_uri?code=mock.{ID}&state=...`, 취소하면 `redirect_uri?error=access_denied&state=...`로 302 이동한다. 같은 ID로 다시 로그인하면 같은 계정(`provider_user_id = mock:{ID}`)이다.
