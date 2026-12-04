# POST /auth/login

`loginId`와 비밀번호를 확인하고 사용자 요약과 Access/Refresh 토큰 쌍을 반환한다. 웹 쿠키 모드에서는 Refresh 원문을 JSON에 넣지 않고 HttpOnly 쿠키로 설정한다.

## 요청

`Content-Type: application/json`

```json
{
  "loginId": "admin",
  "password": "admin"
}
```

두 필드는 공백뿐인 값을 허용하지 않는다. `loginId`는 100자 이하여야 한다. 제공된 자격 증명 자체를 확인하며, 개발 시드 계정은 admin/admin이다.

## 비밀번호 저장

`users.password`에는 평문 대신 `scrypt$N$r$p$saltBase64$hashBase64` 문자열(약 90자)을 저장한다. 비밀번호마다 16바이트 무작위 salt를 쓰고 현재 값은 N=16384, r=8, p=1, 키 32바이트다. 입력은 NFC로 정규화한 뒤 계산하고 `crypto.timingSafeEqual`로 비교한다. 형식과 계산은 `back/src/identity/passwordHash.ts`가 기준이며 관리자 앱(`admin/src/lib/password.ts`)과 API 테스트 fixture(`back/test/api/fixtureContext.mjs`)가 같은 형식을 따른다.

없는 `loginId`, 비활성 사용자, 해시가 아닌 값(평문 등)은 가짜 해시로 같은 scrypt 계산을 한 뒤 `AUTH_LOGIN_FAILED`를 반환한다. 응답 시간으로 계정 존재 여부를 알 수 없게 하기 위해서다. 기존 평문 행은 마이그레이션 `HashUserPasswords20261203000000` 또는 `npm --prefix back run db:hash-passwords`로 바꾼다([백엔드 안내](../../../back/README.md#비밀번호-해시-이관)).

네이티브 요청은 전송 헤더 없이 기존 JSON 계약을 사용한다. 웹 요청은 다음 헤더와 함께 기존 credentials JSON을 보낸다.

```http
Origin: http://localhost:8081
X-Auth-Transport: cookie
Content-Type: application/json
```

Origin은 `WEB_CORS_ORIGINS`의 정확한 항목이어야 한다. 쿠키 모드에서는 `auth.refreshToken`을 HttpOnly·SameSite=Lax·Path=/auth·14일로 설정한다. `Secure`는 production에서만 설정하며 Domain은 지정하지 않는다.

## 성공 응답 — 200

```json
{
  "uuid": "00000010-0000-4000-8000-000000000001",
  "displayName": "admin",
  "accountType": "OPERATOR",
  "availablePoints": 100,
  "accessToken": "<signed-jwt>",
  "refreshToken": "<signed-jwt>",
  "expiresIn": 900
}
```

사용자·지갑을 조회하며 지갑이 없으면 `availablePoints`는 `0`이다. 비밀번호, 내부 숫자 `id`, 사용자 상태는 응답하지 않는다. Access JWT는 HS256, `sub` 사용자 UUID, `tokenType: "access"`, 900초 만료다. Refresh JWT는 별도 HS256 키, `sub`, `tokenType: "refresh"`, 고유 `jti`, 1,209,600초(14일) 만료를 사용한다. `expiresIn`은 Access 만료 초다. DB에는 SHA-256 해시만 저장한다. 네이티브 JSON 모드는 두 토큰을 응답하며, 웹 쿠키 모드는 응답에서 `refreshToken`을 제외하고 쿠키로 전달한다. 두 모드 모두 `Cache-Control: no-store`를 반환한다.

## 오류

오류 응답은 `{ errorCode, errorName, statusCode, timestamp, path }` 형식이다.

| HTTP | errorCode | errorName | 조건 |
| --- | --- | --- | --- |
| 400 | `AUTH_INVALID_LOGIN_INPUT` | `InvalidLoginInput` | 필드 누락, 공백 값, 문자열이 아닌 값, 100자를 넘는 loginId |
| 401 | `AUTH_LOGIN_FAILED` | `LoginFailed` | 일치하는 활성 사용자가 없거나 비밀번호 해시가 맞지 않음 |
| 429 | `AUTH_TOO_MANY_LOGIN_ATTEMPTS` | `TooManyLoginAttempts` | 아래 [로그인 시도 제한](#로그인-시도-제한)을 넘음. `Retry-After`(초) 헤더를 함께 보낸다 |
| 403 | `HTTP_FORBIDDEN` | `FORBIDDEN` | 웹 전송 헤더 또는 allowlist Origin이 잘못됨 |

예시:

```json
{
  "errorCode": "AUTH_INVALID_LOGIN_INPUT",
  "errorName": "InvalidLoginInput",
  "statusCode": 400,
  "timestamp": "2026-10-27T00:00:00.000Z",
  "path": "/auth/login"
}
```

전송 모드 헤더 또는 Origin이 있는 요청은 웹 쿠키 모드로 검증한다. 둘 중 하나라도 누락되거나 Origin이 allowlist와 일치하지 않으면 서비스 호출 전에 공통 오류 형식 `{ errorCode, errorName, statusCode, timestamp, path }`의 403을 반환한다. 두 헤더가 모두 없으면 기존 네이티브 모드다.

## 로그인 시도 제한

비밀번호 대입을 막기 위해 서버가 실패 횟수를 센다. 한도를 넘으면 비밀번호를 확인하지 않고 429를 반환한다.

| 기준 | 기본 한도 | 환경 변수 |
| --- | --- | --- |
| 같은 IP + 같은 `loginId`(앞뒤 공백 제거·소문자) | 15분 안에 5회 실패 | `LOGIN_MAX_FAILURES` |
| 같은 IP 전체 | 15분 안에 20회 실패 | `LOGIN_IP_MAX_FAILURES` |
| 집계 창 | 첫 실패부터 900초 | `LOGIN_FAILURE_WINDOW_SECONDS` |

- 401 `AUTH_LOGIN_FAILED`만 실패로 센다. 400 입력 오류, 403 Origin 오류, 500은 세지 않는다. 비밀번호 확인 전에 시도를 먼저 세므로 동시에 보낸 요청으로 한도를 넘을 수 없다.
- 로그인에 성공하면 그 IP + `loginId` 실패 수를 0으로 되돌리고, 성공 요청은 IP 전체 횟수에도 넣지 않는다. 정상 사용과 반복 로그인 테스트는 막히지 않는다.
- 한도에 걸리면 집계 창이 끝날 때까지 맞는 비밀번호도 429다. 다른 IP나 다른 `loginId`는 IP 전체 한도에 걸리지 않는 한 영향이 없다.
- `REDIS_URL`이 있으면 카운터를 Redis에 두어 서버 여러 대가 같은 횟수를 본다. 확인과 증가를 Lua 스크립트 하나로 처리해 서버가 여러 대여도 동시에 보낸 요청으로 한도를 넘을 수 없다. 키(`ratelimit:login:…`)에는 IP와 `loginId`가 들어가며 집계 창이 끝나면 만료된다.
- `REDIS_URL`이 없으면 서버 프로세스 메모리에 둔다. 재시작하면 초기화되고, 서버를 여러 대 띄우면 인스턴스마다 따로 센다.
- Redis에 닿지 못하면(연결 끊김·1초 넘는 응답) 로그인을 막지 않고 그동안 서버별 메모리로 센다. 서버 로그에 오류와 복구를 한 번씩 남긴다. 장애 중에는 한도가 서버 대수만큼 느슨해진다.
- IP는 Express `request.ip`다. 운영(`development`·`test` 밖)은 `TRUST_PROXY`가 없으면 서버가 시작하지 않는다([백엔드 README](../../../back/README.md#환경실행)). 한도에 걸린 요청은 서버 로그에 `Login attempt limit reached for client IP …`로 그 IP를 남겨(아이디는 남기지 않음) 배포 뒤 `TRUST_PROXY` 값을 확인할 수 있다.
- 소셜 로그인은 이 제한 대상이 아니다. 관리자 앱 로그인은 같은 규칙을 관리자 서버 메모리에서 따로 센다([관리자 README](../../../admin/README.md#로그인)).

```json
{
  "errorCode": "AUTH_TOO_MANY_LOGIN_ATTEMPTS",
  "errorName": "TooManyLoginAttempts",
  "statusCode": 429,
  "timestamp": "2026-12-03T00:00:00.000Z",
  "path": "/auth/login"
}
```
